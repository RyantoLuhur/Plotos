"""Shared, process-wide HTTP/LLM clients (OPT-022).

Creating a new ``httpx.Client`` or ``OpenAI()`` per request repeats TCP + TLS
handshakes for every external call. These helpers cache one client per
configuration so callers reuse connections and sockets.
"""

from __future__ import annotations

import threading
from typing import Any

import httpx

_lock = threading.Lock()
_httpx_clients: dict[float, httpx.Client] = {}
_openai_clients: dict[tuple[Any, ...], Any] = {}


def get_httpx_client(timeout: float = 30.0) -> httpx.Client:
    """Return a cached ``httpx.Client`` for the given timeout."""
    with _lock:
        client = _httpx_clients.get(timeout)
        if client is None or client.is_closed:
            client = httpx.Client(timeout=timeout)
            _httpx_clients[timeout] = client
        return client


def get_openai_client(
    *,
    api_key: str,
    base_url: str | None,
    timeout: float,
    max_retries: int,
):
    """Return a cached ``openai.OpenAI`` client for the given configuration."""
    from openai import OpenAI

    key = (api_key, base_url or "", float(timeout), int(max_retries))
    with _lock:
        client = _openai_clients.get(key)
        if client is None:
            kwargs: dict[str, Any] = {
                "api_key": api_key,
                "timeout": timeout,
                "max_retries": max_retries,
            }
            if base_url:
                kwargs["base_url"] = base_url
            client = OpenAI(**kwargs)
            _openai_clients[key] = client
        return client


def close_all() -> None:
    """Close cached clients (test/shutdown cleanup)."""
    with _lock:
        for client in _httpx_clients.values():
            try:
                client.close()
            except Exception:  # noqa: BLE001
                pass
        _httpx_clients.clear()
        _openai_clients.clear()
