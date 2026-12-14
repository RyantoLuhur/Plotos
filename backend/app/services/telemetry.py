"""Lightweight in-process telemetry for latency and outcome measurements.

Only durations, counts and status labels are recorded. No CV text, names or
other personal data may be passed as span attributes.

The collector is intentionally dependency-free and safe to call from worker
threads. A ``ContextVar`` lets nested service calls record spans without
threading a collector argument through every signature.
"""

from __future__ import annotations

import json
import logging
import threading
import time
from contextlib import contextmanager
from contextvars import ContextVar
from typing import Any, Iterator

logger = logging.getLogger("plotos.telemetry")

_current: ContextVar["Telemetry | None"] = ContextVar("plotos_telemetry", default=None)


class Telemetry:
    """Collect timestamped spans for one request or job."""

    def __init__(self, name: str) -> None:
        self.name = name
        self.started = time.perf_counter()
        self.spans: list[dict[str, Any]] = []
        self.partial = False
        self.partial_reason = ""
        self._lock = threading.Lock()

    @contextmanager
    def span(self, phase: str, name: str, **attrs: Any) -> Iterator[None]:
        start = time.perf_counter()
        status = "ok"
        try:
            yield
        except Exception as exc:  # noqa: BLE001 - record and re-raise
            status = "error"
            attrs = {**attrs, "error": type(exc).__name__}
            raise
        finally:
            self.record(
                phase,
                name,
                (time.perf_counter() - start) * 1000.0,
                status=status,
                **attrs,
            )

    def record(self, phase: str, name: str, ms: float, **attrs: Any) -> None:
        safe = {
            key: value
            for key, value in attrs.items()
            if isinstance(value, (str, int, float, bool)) or value is None
        }
        with self._lock:
            self.spans.append(
                {
                    "phase": phase,
                    "name": name,
                    "ms": round(float(ms), 1),
                    **safe,
                }
            )

    def mark_partial(self, reason: str) -> None:
        self.partial = True
        self.partial_reason = reason

    def to_dict(self) -> dict[str, Any]:
        with self._lock:
            spans = list(self.spans)
        total_ms = round((time.perf_counter() - self.started) * 1000.0, 1)
        by_phase: dict[str, float] = {}
        for span in spans:
            by_phase[span["phase"]] = round(
                by_phase.get(span["phase"], 0.0) + float(span["ms"]), 1
            )
        return {
            "name": self.name,
            "totalMs": total_ms,
            "byPhaseMs": by_phase,
            "partial": self.partial,
            "partialReason": self.partial_reason,
            "spans": spans,
        }

    def log(self, **extra: Any) -> None:
        try:
            logger.info(
                "telemetry %s",
                json.dumps({"telemetry": self.to_dict(), **extra}, default=str),
            )
        except Exception:  # noqa: BLE001 - telemetry must never break a request
            logger.debug("telemetry serialisation failed", exc_info=True)


def current() -> Telemetry | None:
    return _current.get()


@contextmanager
def collect(name: str) -> Iterator[Telemetry]:
    """Activate a collector for the current context and log it on exit."""
    collector = Telemetry(name)
    token = _current.set(collector)
    try:
        yield collector
    finally:
        _current.reset(token)
        collector.log()


def record(phase: str, name: str, ms: float, **attrs: Any) -> None:
    collector = current()
    if collector is not None:
        collector.record(phase, name, ms, **attrs)


@contextmanager
def span(phase: str, name: str, **attrs: Any) -> Iterator[None]:
    collector = current()
    if collector is None:
        yield
        return
    with collector.span(phase, name, **attrs):
        yield


def mark_partial(reason: str) -> None:
    collector = current()
    if collector is not None:
        collector.mark_partial(reason)
