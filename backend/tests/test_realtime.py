import json

import pytest
from starlette.websockets import WebSocketDisconnect

from app.api.routes.realtime import ROOM, RateLimiter

ORIGIN = {"origin": "http://localhost:5173"}
URL = "/api/realtime/world"


@pytest.fixture(autouse=True)
def clean_room():
    ROOM.players.clear()
    yield
    ROOM.players.clear()


def test_pose_and_chat_fan_out_and_leave(client):
    with client.websocket_connect(f"{URL}?name=Alice", headers=ORIGIN) as alice:
        welcome_a = alice.receive_json()
        assert welcome_a["t"] == "welcome"
        assert welcome_a["peers"] == []

        with client.websocket_connect(
            f"{URL}?name=Bob&color=%23ff0000", headers=ORIGIN
        ) as bob:
            welcome_b = bob.receive_json()
            assert welcome_b["t"] == "welcome"
            assert [p["name"] for p in welcome_b["peers"]] == ["Alice"]
            # No pose yet, so no position to pop in at the pavilion centre.
            assert welcome_b["peers"][0]["x"] is None
            assert welcome_b["peers"][0]["motion"] == "idle"

            join = alice.receive_json()
            assert join["t"] == "join"
            assert join["peer"]["name"] == "Bob"
            assert join["peer"]["color"] == "#ff0000"

            bob.send_json(
                {"t": "pose", "x": 1.5, "y": 0, "z": -2, "ry": 1.2, "motion": "walk"}
            )
            pose = alice.receive_json()
            assert pose == {
                "t": "pose",
                "id": welcome_b["id"],
                "x": 1.5,
                "y": 0.0,
                "z": -2.0,
                "ry": 1.2,
                "motion": "walk",
            }

            # Alice does not receive her own pose echo, but Bob does.
            alice.send_json({"t": "pose", "x": 0, "y": 0, "z": 0, "ry": 0})
            alice.send_json({"t": "chat", "text": "hello Bob"})
            echo = bob.receive_json()
            assert echo["t"] == "pose"
            assert echo["id"] == welcome_a["id"]

            chat = bob.receive_json()
            assert chat["t"] == "chat"
            assert chat["id"] == welcome_a["id"]
            assert chat["text"] == "hello Bob"

        leave = alice.receive_json()
        assert leave == {"t": "leave", "id": welcome_b["id"]}


def test_invalid_payloads_are_ignored(client):
    with client.websocket_connect(f"{URL}?name=Alice", headers=ORIGIN) as alice:
        alice.receive_json()
        with client.websocket_connect(f"{URL}?name=Bob", headers=ORIGIN) as bob:
            bob.receive_json()
            alice.receive_json()  # join

            bob.send_text("not json")
            bob.send_text(json.dumps([1, 2, 3]))
            bob.send_json({"t": "pose", "x": "nope", "y": 0, "z": 0})
            bob.send_json({"t": "pose", "x": 2, "y": 0, "z": 3, "ry": 0})

            pose = alice.receive_json()
            assert pose["t"] == "pose"
            assert pose["x"] == 2.0
            assert pose["z"] == 3.0


def test_names_and_chat_are_sanitized(client):
    with client.websocket_connect(f"{URL}?name=Alice", headers=ORIGIN) as alice:
        alice.receive_json()
        with client.websocket_connect(
            f"{URL}?name=Bo%0Ab%00by", headers=ORIGIN
        ) as bob:
            bob.receive_json()
            join = alice.receive_json()
            assert join["peer"]["name"] == "Bobby"

            bob.send_json({"t": "chat", "text": "line\nbreak"})
            chat = alice.receive_json()
            assert chat["text"] == "line break"


def test_foreign_origin_is_rejected(client):
    with pytest.raises(WebSocketDisconnect):
        with client.websocket_connect(
            f"{URL}?name=Eve", headers={"origin": "https://evil.example"}
        ) as ws:
            ws.receive_json()


def test_rate_limiter_burst():
    limiter = RateLimiter(rate=1.0, burst=2.0)
    assert limiter.allow()
    assert limiter.allow()
    assert not limiter.allow()
