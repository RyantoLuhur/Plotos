from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from app.core.auth import create_access_token, owns_explore, resolve_user_id, token_digest
from app.core.rate_limit import enforce_rate_limit, reset_rate_limits
from app.db.base import SessionLocal, init_db
from app.db.models import ExploreRun, User


def test_capability_token_is_hashed_and_resolves_to_its_owner():
    init_db()
    token, digest = create_access_token()
    assert token_digest(token) == digest
    assert token != digest

    with SessionLocal() as db:
        user = User(name="Auth test", role_family="open-role")
        db.add(user)
        db.flush()
        user_id = user.id
        user.auth_token_hash = digest
        db.commit()

    assert resolve_user_id(token) == user_id
    assert resolve_user_id("invalid-token") is None


def test_explore_ownership_checks_capability_token_and_user():
    init_db()
    run_token, run_digest = create_access_token()
    _, user_digest = create_access_token()

    with SessionLocal() as db:
        user = User(name="Explore owner", role_family="open-role", auth_token_hash=user_digest)
        db.add(user)
        db.flush()
        owner_id = user.id

        run = ExploreRun(
            owner_token_hash=run_digest,
            user_id=owner_id,
            query="Data Analyst",
            normalized_role="Data Analyst",
            location="Singapore",
            mode="quick",
            status="queued",
        )
        db.add(run)
        db.commit()
        explore_id = run.id

    assert owns_explore(explore_id, token=run_token) is True
    assert owns_explore(explore_id, user_id=owner_id) is True
    assert owns_explore(explore_id, token="wrong-token") is False
    assert owns_explore(explore_id, user_id="other-user") is False
    assert owns_explore(explore_id) is False


def test_public_rate_limiter_enforces_minute_window():
    reset_rate_limits()
    fake_req = SimpleNamespace(
        headers={"x-forwarded-for": "203.0.113.10"},
        client=SimpleNamespace(host="127.0.0.1"),
    )
    enforce_rate_limit(fake_req, bucket="uploads-test", limit_per_minute=2)
    enforce_rate_limit(fake_req, bucket="uploads-test", limit_per_minute=2)
    with pytest.raises(HTTPException) as exc_info:
        enforce_rate_limit(fake_req, bucket="uploads-test", limit_per_minute=2)
    assert exc_info.value.status_code == 429
    reset_rate_limits()


def test_rate_limiter_blocks_spoofed_testclient_and_leftmost_forwarded_ip(monkeypatch):
    from app.core import rate_limit
    from app.core.config import get_settings

    reset_rate_limits()
    settings = get_settings()
    monkeypatch.setattr(settings, "environment", "development")

    spoofed_testclient = SimpleNamespace(
        headers={"x-forwarded-for": "testclient"},
        client=SimpleNamespace(host="198.51.100.5"),
    )
    enforce_rate_limit(spoofed_testclient, bucket="spoof-test", limit_per_minute=1)
    with pytest.raises(HTTPException) as exc_info:
        enforce_rate_limit(spoofed_testclient, bucket="spoof-test", limit_per_minute=1)
    assert exc_info.value.status_code == 429

    # Rightmost hop in X-Forwarded-For is the trusted proxy-appended IP, so varying
    # leftmost attacker values must share the same bucket.
    req_a = SimpleNamespace(
        headers={"x-forwarded-for": "1.1.1.1, 198.51.100.7"},
        client=SimpleNamespace(host="10.0.0.1"),
    )
    req_b = SimpleNamespace(
        headers={"x-forwarded-for": "2.2.2.2, 198.51.100.7"},
        client=SimpleNamespace(host="10.0.0.1"),
    )
    enforce_rate_limit(req_a, bucket="xff-test", limit_per_minute=1)
    with pytest.raises(HTTPException):
        enforce_rate_limit(req_b, bucket="xff-test", limit_per_minute=1)

    # Genuine ASGI testclient is exempt outside production, but enforced in production.
    genuine_tc = SimpleNamespace(headers={}, client=SimpleNamespace(host="testclient"))
    enforce_rate_limit(genuine_tc, bucket="prod-tc", limit_per_minute=1)
    enforce_rate_limit(genuine_tc, bucket="prod-tc", limit_per_minute=1)
    monkeypatch.setattr(settings, "environment", "production")
    enforce_rate_limit(genuine_tc, bucket="prod-tc", limit_per_minute=1)
    with pytest.raises(HTTPException):
        enforce_rate_limit(genuine_tc, bucket="prod-tc", limit_per_minute=1)
    assert rate_limit.client_identifier(req_b) == "198.51.100.7"
    reset_rate_limits()


def test_create_user_endpoint_is_rate_limited(client, monkeypatch):
    from app.core.config import get_settings

    reset_rate_limits()
    monkeypatch.setattr(get_settings(), "public_rate_limit_per_minute", 1)
    first = client.post(
        "/api/users",
        json={"name": "RL1"},
        headers={"x-forwarded-for": "198.51.100.88"},
    )
    assert first.status_code == 201
    second = client.post(
        "/api/users",
        json={"name": "RL2"},
        headers={"x-forwarded-for": "198.51.100.88"},
    )
    assert second.status_code == 429
    reset_rate_limits()


def test_rate_limiter_isolates_distinct_bearer_tokens_on_same_ip():
    reset_rate_limits()
    req_user_a = SimpleNamespace(
        headers={"x-forwarded-for": "203.0.113.55", "authorization": "Bearer token-user-a"},
        client=SimpleNamespace(host="127.0.0.1"),
    )
    req_user_b = SimpleNamespace(
        headers={"x-forwarded-for": "203.0.113.55", "authorization": "Bearer token-user-b"},
        client=SimpleNamespace(host="127.0.0.1"),
    )

    enforce_rate_limit(req_user_a, bucket="shared-ip-test", limit_per_minute=1)
    # Different Bearer token from the exact same IP must get its own bucket.
    enforce_rate_limit(req_user_b, bucket="shared-ip-test", limit_per_minute=1)

    with pytest.raises(HTTPException) as exc_info:
        enforce_rate_limit(req_user_a, bucket="shared-ip-test", limit_per_minute=1)
    assert exc_info.value.status_code == 429
    reset_rate_limits()
