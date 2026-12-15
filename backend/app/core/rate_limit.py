"""Lightweight in-process per-IP sliding-window rate limiter for public endpoints.

OPT-025 (single-worker design): buckets live in this process only. The app is
deployed as a single Uvicorn worker, so this is the whole view of traffic. If
the deployment scales to multiple workers/instances, move these counters to a
shared store (Redis ``INCR``/sorted sets) so limits stay global. Until then a
Redis dependency would add ops cost without changing behavior.
"""


from __future__ import annotations

from collections import deque
import hashlib
import threading
import time

from fastapi import HTTPException, Request, status

from app.core.config import get_settings

_LOCK = threading.Lock()
_BUCKETS: dict[tuple[str, str], deque[float]] = {}
_WINDOW_SECONDS = 60.0
_MAX_BUCKETS = 10_000


def client_identifier(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for", "").strip()
    if forwarded:
        # Reverse proxies append the connecting client IP to the rightmost hop.
        # Taking the rightmost non-empty IP avoids trivial leftmost-header spoofing.
        parts = [part.strip() for part in forwarded.split(",") if part.strip()]
        if parts:
            return parts[-1]
    if request.client and request.client.host:
        return str(request.client.host)
    return "unknown"


def rate_limit_subject(request: Request) -> str:
    """Scope rate limits per authenticated Bearer token, falling back to client IP."""
    auth = request.headers.get("authorization", "").strip()
    if auth.lower().startswith("bearer "):
        token = auth[7:].strip()
        if token:
            digest = hashlib.sha256(token.encode("utf-8")).hexdigest()[:16]
            return f"bearer:{digest}"
    return client_identifier(request)


def enforce_rate_limit(
    request: Request,
    *,
    bucket: str,
    limit_per_minute: int,
) -> None:
    """Raise HTTP 429 if client exceeds ``limit_per_minute`` requests in 60s."""
    if limit_per_minute <= 0:
        return

    forwarded = request.headers.get("x-forwarded-for", "").strip()
    raw_host = str(request.client.host) if request.client and request.client.host else ""
    if (
        not forwarded
        and raw_host == "testclient"
        and get_settings().environment.strip().lower() != "production"
    ):
        return

    client = rate_limit_subject(request)
    now = time.monotonic()
    cutoff = now - _WINDOW_SECONDS
    key = (bucket, client)

    with _LOCK:
        if len(_BUCKETS) >= _MAX_BUCKETS:
            stale_keys = [
                bucket_key
                for bucket_key, queue in _BUCKETS.items()
                if not queue or queue[-1] <= cutoff
            ]
            for stale_key in stale_keys:
                del _BUCKETS[stale_key]

        timestamps = _BUCKETS.setdefault(key, deque())
        while timestamps and timestamps[0] <= cutoff:
            timestamps.popleft()
        if len(timestamps) >= limit_per_minute:
            raise HTTPException(
                status_code=status.HTTP_429_TOO_MANY_REQUESTS,
                detail="Too many requests. Please wait a minute before trying again.",
            )
        timestamps.append(now)


def reset_rate_limits() -> None:
    """Clear all rate-limit windows (useful in tests)."""
    with _LOCK:
        _BUCKETS.clear()
