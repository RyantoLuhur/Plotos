"""Minimal timing instrumentation for Plotos.

Usage::

    from app.timing import timed

    with timed("search.serpapi_total", mode="standard") as timer:
        ...
        timer.meta["items"] = 12

The context manager writes exactly one INFO line on exit::

    TIMING <label> <seconds, 2 decimals> {"items": 12, ...}

Only labels, durations, counts and status values may be passed as metadata.
Never pass CV text, posting text, names, emails or API keys.
"""

from __future__ import annotations

import json
import logging
import time
from contextlib import contextmanager
from typing import Any, Iterator

logger = logging.getLogger("plotos.timing")
# The application configures the root logger at INFO; keep this explicit so a
# host that lowers the root level still shows the timing lines.
logger.setLevel(logging.INFO)


class Timing:
    """Mutable handle returned by :func:`timed` so callers can add counts."""

    def __init__(self, label: str, meta: dict[str, Any]) -> None:
        self.label = label
        self.meta = meta
        self.duration = 0.0


@contextmanager
def timed(label: str, **meta: Any) -> Iterator[Timing]:
    """Time a block and log ``TIMING <label> <seconds> <meta>`` at INFO."""
    timer = Timing(label, dict(meta))
    start = time.perf_counter()
    try:
        yield timer
    finally:
        timer.duration = time.perf_counter() - start
        safe = {
            key: value
            for key, value in timer.meta.items()
            if isinstance(value, (str, int, float, bool)) or value is None
        }
        try:
            logger.info(
                "TIMING %s %.2f %s",
                timer.label,
                timer.duration,
                json.dumps(safe, separators=(",", ":"), default=str),
            )
        except Exception:  # noqa: BLE001 - timing must never break a request
            logger.info("TIMING %s %.2f", timer.label, timer.duration)
