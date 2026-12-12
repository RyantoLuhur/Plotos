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
import time
import uuid
from typing import Any
from urllib.parse import urlparse

from fastapi import APIRouter, WebSocket, WebSocketDisconnect

from app.core.config import get_settings

router = APIRouter(tags=["realtime"])
logger = logging.getLogger(__name__)

_COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")
_CONTROL_RE = re.compile(r"[\x00-\x1f\x7f]")
_MAX_TEXT = 200
_MAX_NAME = 24
_MAX_PLAYERS = 32
_POSE_LIMIT = 500.0
_SEND_TIMEOUT = 2.0
_MAX_MESSAGE = 2400
_MOTIONS = {"idle", "walk", "run", "jump"}


class RateLimiter:
    """Small token bucket so one browser cannot flood the whole room."""

    def __init__(self, rate: float, burst: float) -> None:
        self.rate = rate
        self.burst = burst
        self._tokens = burst
        self._updated = time.monotonic()

    def allow(self) -> bool:
        now = time.monotonic()
        self._tokens = min(self.burst, self._tokens + (now - self._updated) * self.rate)
        self._updated = now
        if self._tokens < 1.0:
            return False
        self._tokens -= 1.0
        return True


class WorldRoom:
    def __init__(self) -> None:
        self.players: dict[str, dict[str, Any]] = {}
        self._lock = asyncio.Lock()

    def is_full(self) -> bool:
        return len(self.players) >= _MAX_PLAYERS

    async def join(self, ws: WebSocket, name: str, color: str) -> dict[str, Any] | None:
        pid = uuid.uuid4().hex[:10]
        async with self._lock:
            if len(self.players) >= _MAX_PLAYERS:
                return None
            peers = [self._public(p) for p in self.players.values()]
            self.players[pid] = {
                "id": pid,
                "ws": ws,
                "send_lock": asyncio.Lock(),
                "name": name,
                "color": color,
                # Position stays unknown until the visitor sends a real pose,
                # so new avatars do not pop in at the pavilion centre.
                "x": None,
                "y": None,
                "z": None,
                "ry": None,
                "motion": "idle",
            }
        return {"id": pid, "peers": peers}

    @staticmethod
    def _public(player: dict[str, Any]) -> dict[str, Any]:
        return {
            k: player[k]
            for k in ("id", "name", "color", "x", "y", "z", "ry", "motion")
        }

    async def update_pose(
        self,
        pid: str,
        x: float,
        y: float,
        z: float,
        ry: float,
        motion: str = "idle",
    ) -> None:
        async with self._lock:
            player = self.players.get(pid)
            if player is not None:
                player.update(x=x, y=y, z=z, ry=ry, motion=motion)

    async def update_name(self, pid: str, name: str) -> None:
        async with self._lock:
            player = self.players.get(pid)
            if player is not None:
                player["name"] = name

    async def leave(self, pid: str) -> None:
        async with self._lock:
            self.players.pop(pid, None)

    async def targets(
        self, exclude: str | None = None
    ) -> list[tuple[str, WebSocket, asyncio.Lock]]:
        async with self._lock:
            return [
                (pid, p["ws"], p["send_lock"])
                for pid, p in self.players.items()
                if pid != exclude
            ]


ROOM = WorldRoom()


async def _send(
    ws: WebSocket, send_lock: asyncio.Lock, payload: str
) -> None:
    async with send_lock:
        await asyncio.wait_for(ws.send_text(payload), timeout=_SEND_TIMEOUT)


async def broadcast(message: dict[str, Any], exclude: str | None = None) -> None:
    """Fan out in parallel so one slow socket cannot stall the whole room."""
    payload = json.dumps(message)
    targets = await ROOM.targets(exclude)
    if not targets:
        return
    results = await asyncio.gather(
        *(_send(ws, send_lock, payload) for _, ws, send_lock in targets),
        return_exceptions=True,
    )
    dead = [
        pid
        for (pid, _, _), result in zip(targets, results)
        if isinstance(result, Exception)
    ]
    if not dead:
        return
    for pid in dead:
        await ROOM.leave(pid)
    # Tell the survivors those avatars are gone instead of leaving them frozen.
    for pid in dead:
        await broadcast({"t": "leave", "id": pid})


def _clamp(value: float, bound: float = _POSE_LIMIT) -> float:
    return max(-bound, min(bound, value))


def _clean_name(raw: str | None) -> str:
    cleaned = _CONTROL_RE.sub("", raw or "").strip()[:_MAX_NAME]
    return cleaned or "Builder"


def _clean_text(raw: Any) -> str:
    if not isinstance(raw, str):
        return ""
    return _CONTROL_RE.sub(" ", raw).strip()[:_MAX_TEXT]


def _origin_allowed(ws: WebSocket) -> bool:
    """Validate the browser Origin header.

    WebSocket upgrades bypass CORS middleware. Allow configured origins (plus
    the deployment's Vercel regex), same-host pages, and non-browser clients
    that send no Origin at all.
    """
    origin = ws.headers.get("origin")
    if not origin:
        return True

    settings = get_settings()
    if origin in settings.cors_origin_list:
        return True
    if settings.cors_origin_regex and re.match(settings.cors_origin_regex, origin):
        return True

    try:
        parsed = urlparse(origin)
    except ValueError:
        return False

    host = ws.headers.get("host")
    if host and parsed.netloc == host:
        return True
    # Standalone TES3D on a local port talking to a local backend.
    if parsed.hostname in {"localhost", "127.0.0.1", "::1"}:
        return True
    return False


@router.websocket("/realtime/world")
async def world_socket(ws: WebSocket) -> None:
    if not _origin_allowed(ws):
        await ws.close(code=1008)
        return

    await ws.accept()

    name = _clean_name(ws.query_params.get("name"))
    color = ws.query_params.get("color") or "#70dcff"
    if not _COLOR_RE.match(color):
        color = "#70dcff"

    joined = await ROOM.join(ws, name, color)
    if joined is None:
        await ws.send_text(json.dumps({"t": "full"}))
        await ws.close(code=1013)
        return
    pid = joined["id"]
    await ws.send_text(
        json.dumps({"t": "welcome", "id": pid, "peers": joined["peers"]})
    )
    await broadcast(
        {
            "t": "join",
            "peer": {
                "id": pid,
                "name": name,
                "color": color,
                "x": None,
                "y": None,
                "z": None,
                "ry": None,
                "motion": "idle",
            },
        },
        exclude=pid,
    )

    pose_limit = RateLimiter(rate=20.0, burst=30.0)
    chat_limit = RateLimiter(rate=2.0, burst=4.0)

    try:
        while True:
            raw = await ws.receive_text()
            if len(raw) > _MAX_MESSAGE:
                continue
            try:
                msg = json.loads(raw)
            except ValueError:
                continue
            if not isinstance(msg, dict):
                continue

            kind = msg.get("t")
            if kind == "pose":
                if not pose_limit.allow():
                    continue
                try:
                    x = float(msg["x"])
                    y = float(msg["y"])
                    z = float(msg["z"])
                    ry = float(msg.get("ry", 0.0))
                except (KeyError, TypeError, ValueError):
                    continue
                if not all(math.isfinite(v) for v in (x, y, z, ry)):
                    continue
                motion = msg.get("motion")
                if motion not in _MOTIONS:
                    motion = "idle"
                x, y, z = _clamp(x), _clamp(y, 200.0), _clamp(z)
                await ROOM.update_pose(pid, x, y, z, ry, motion)
                await broadcast(
                    {
                        "t": "pose",
                        "id": pid,
                        "x": x,
                        "y": y,
                        "z": z,
                        "ry": ry,
                        "motion": motion,
                    },
                    exclude=pid,
                )
            elif kind == "rename":
                next_name = str(msg.get("name") or "").strip()[:24]
                if next_name:
                    name = next_name
                    await ROOM.update_name(pid, next_name)
                    await broadcast({"t": "rename", "id": pid, "name": next_name}, exclude=pid)
            elif kind == "chat":
                if not chat_limit.allow():
                    continue
                text = _clean_text(msg.get("text"))
                if text:
                    await broadcast(
                        {
                            "t": "chat",
                            "id": pid,
                            "name": name,
                            "text": text,
                            "color": color,
                        },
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
