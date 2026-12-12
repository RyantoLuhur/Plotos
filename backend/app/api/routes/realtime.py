"""Realtime presence for the 3D campus.

Visitors see each other walk around the shared world and can chat. One
in-process room: each browser sends a throttled pose update and the server
fans it out to the other players. Chat rides the same socket.

No database and no extra dependency — ``uvicorn[standard]`` already ships the
``websockets`` implementation FastAPI uses here. Single-process only (matches
the deployment's one-worker setup); a multi-instance room would need a shared
pub/sub.
"""

from __future__ import annotations

import asyncio
import json
import logging
import math
import re
import uuid
from typing import Any

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

router = APIRouter(tags=["realtime"])
logger = logging.getLogger(__name__)

_COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")
_MAX_TEXT = 200
_POSE_LIMIT = 500.0


class WorldRoom:
    def __init__(self) -> None:
        self.players: dict[str, dict[str, Any]] = {}
        self._lock = asyncio.Lock()

    async def join(self, ws: WebSocket, name: str, color: str) -> dict[str, Any]:
        pid = uuid.uuid4().hex[:10]
        async with self._lock:
            peers = [self._public(p) for p in self.players.values()]
            self.players[pid] = {
                "id": pid,
                "ws": ws,
                "send_lock": asyncio.Lock(),
                "name": name,
                "color": color,
                "x": 0.0,
                "y": 0.0,
                "z": 0.0,
                "ry": 0.0,
            }
        return {"id": pid, "peers": peers}

    @staticmethod
    def _public(player: dict[str, Any]) -> dict[str, Any]:
        return {k: player[k] for k in ("id", "name", "color", "x", "y", "z", "ry")}

    async def update_pose(self, pid: str, x: float, y: float, z: float, ry: float) -> None:
        async with self._lock:
            player = self.players.get(pid)
            if player is not None:
                player.update(x=x, y=y, z=z, ry=ry)

    async def leave(self, pid: str) -> None:
        async with self._lock:
            self.players.pop(pid, None)

    async def targets(self, exclude: str | None = None) -> list[tuple[str, WebSocket, asyncio.Lock]]:
        async with self._lock:
            return [
                (pid, p["ws"], p["send_lock"])
                for pid, p in self.players.items()
                if pid != exclude
            ]


ROOM = WorldRoom()


async def broadcast(message: dict[str, Any], exclude: str | None = None) -> None:
    payload = json.dumps(message)
    for pid, ws, send_lock in await ROOM.targets(exclude):
        try:
            async with send_lock:
                await ws.send_text(payload)
        except Exception:  # noqa: BLE001 - a dead socket must not break the fan-out
            await ROOM.leave(pid)


def _clamp(value: float, bound: float = _POSE_LIMIT) -> float:
    return max(-bound, min(bound, value))


@router.websocket("/realtime/world")
async def world_socket(ws: WebSocket) -> None:
    await ws.accept()

    name = (ws.query_params.get("name") or "Builder").strip()[:24] or "Builder"
    color = ws.query_params.get("color") or "#70dcff"
    if not _COLOR_RE.match(color):
        color = "#70dcff"

    joined = await ROOM.join(ws, name, color)
    pid = joined["id"]
    await ws.send_text(json.dumps({"t": "welcome", "id": pid, "peers": joined["peers"]}))
    await broadcast(
        {
            "t": "join",
            "peer": {"id": pid, "name": name, "color": color, "x": 0.0, "y": 0.0, "z": 0.0, "ry": 0.0},
        },
        exclude=pid,
    )

    try:
        while True:
            raw = await ws.receive_text()
            if len(raw) > 2048:
                continue
            try:
                msg = json.loads(raw)
            except ValueError:
                continue

            kind = msg.get("t")
            if kind == "pose":
                try:
                    x = float(msg["x"])
                    y = float(msg["y"])
                    z = float(msg["z"])
                    ry = float(msg.get("ry", 0.0))
                except (KeyError, TypeError, ValueError):
                    continue
                if not all(math.isfinite(v) for v in (x, y, z, ry)):
                    continue
                x, y, z = _clamp(x), _clamp(y, 200.0), _clamp(z)
                await ROOM.update_pose(pid, x, y, z, ry)
                await broadcast(
                    {"t": "pose", "id": pid, "x": x, "y": y, "z": z, "ry": ry},
                    exclude=pid,
                )
            elif kind == "chat":
                text = str(msg.get("text") or "").strip()[:_MAX_TEXT]
                if text:
                    await broadcast(
                        {"t": "chat", "id": pid, "name": name, "text": text, "color": color},
                        exclude=pid,
                    )
            elif kind == "ping":
                await ws.send_text(json.dumps({"t": "pong"}))
    except WebSocketDisconnect:
        pass
    except Exception:  # noqa: BLE001 - never let one socket crash the server
        logger.warning("realtime socket error", exc_info=True)
    finally:
        await ROOM.leave(pid)
        await broadcast({"t": "leave", "id": pid})
