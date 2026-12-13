"""Redact secrets (API keys, tokens) from exception text before logging/storing."""

from __future__ import annotations

import re

_SECRET_QUERY_RE = re.compile(
    r"(?i)((?:api_key|apikey|token|access_token|key|secret)=)[^&\s'\"]+"
)
_SECRET_HEADER_RE = re.compile(
    r"(?i)(authorization['\"]?\s*[:=]\s*['\"]?(?:bearer\s+)?)[^'\",\s]+"
)


def redact_text(value: object) -> str:
    """Return ``value`` as text with query-string/header secrets masked."""
    text = str(value)
    text = _SECRET_QUERY_RE.sub(r"\1***", text)
    text = _SECRET_HEADER_RE.sub(r"\1***", text)
    return text


def sanitized_error(exc: BaseException) -> str:
    """Human-readable, secret-free error description for logs and warnings."""
    message = str(exc).strip()
    # httpx error strings are often empty; fall back to the exception type.
    return redact_text(message or type(exc).__name__)
