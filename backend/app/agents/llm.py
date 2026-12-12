"""LangChain chat-model wiring and a small bounded tool loop.

The agents are optional: with no provider/key the graph falls back to the
deterministic services. When a model is configured, every agent still receives
Python-computed facts and returns a Pydantic schema.
"""

from __future__ import annotations

import json
import logging
import threading
from typing import Any, Callable, Sequence, TypeVar

from langchain_core.language_models import BaseChatModel
from langchain_core.messages import (
    HumanMessage,
    SystemMessage,
    ToolMessage,
)
from langchain_core.tools import BaseTool
from pydantic import BaseModel, ValidationError

from app.core.config import get_settings
from app.services import cost

T = TypeVar("T", bound=BaseModel)
logger = logging.getLogger(__name__)
DEEPSEEK_DEFAULT_BASE_URL = "https://api.deepseek.com"

# Diagnostics for the most recent structured call in this thread. Extraction
# runs in worker threads, so a thread-local keeps each chunk's metadata apart.
_CALL_META = threading.local()


def pop_call_meta() -> dict[str, Any]:
    """Return and clear the last call's diagnostics (counts and status only)."""
    meta = dict(getattr(_CALL_META, "value", {}) or {})
    _CALL_META.value = {}
    return meta


def _set_call_meta(meta: dict[str, Any]) -> None:
    _CALL_META.value = dict(meta)


def update_call_meta(**meta: Any) -> None:
    """Merge extra diagnostics into the current call without losing earlier keys."""
    current = dict(getattr(_CALL_META, "value", {}) or {})
    current.update(meta)
    _CALL_META.value = current


def _validation_error_path(exc: ValidationError) -> str:
    """First failing field path and rule, with no input or response text."""
    try:
        errors = exc.errors()
    except Exception:  # noqa: BLE001 - diagnostics must never mask the error
        return ""
    if not errors:
        return ""
    first = errors[0] if isinstance(errors[0], dict) else {}
    location = ".".join(str(part) for part in (first.get("loc") or ()))
    rule = str(first.get("type") or "")
    return f"{location}:{rule}" if location else rule



def is_deepseek_provider(provider: str) -> bool:
    return provider.strip().lower() in {"deepseek", "deep-seek"}


def is_openai_compat_provider(provider: str) -> bool:
    return provider.strip().lower() in {"deepseek", "deep-seek", "openai", "open-ai"}


def is_google_provider(provider: str) -> bool:
    return provider.strip().lower() in {"google", "gemini", "google_genai", "google-genai"}


def _deepseek_extra_body(*, task: str) -> dict[str, Any]:
    """Keep thinking disabled for extraction (and by default) to minimize token cost."""
    settings = get_settings()
    enable_thinking = bool(settings.llm_thinking_enabled) and task != "extraction"
    return {"thinking": {"type": "enabled" if enable_thinking else "disabled"}}


def llm_available() -> bool:
    settings = get_settings()
    if settings.llm_provider.lower() in {"", "none", "off", "disabled"}:
        return False
    return not cost.budget_exceeded()


def get_chat_model(*, task: str = "coaching") -> BaseChatModel | None:
    """Build the configured chat model, or ``None`` for the offline fallback.

    Routine extraction uses ``settings.extraction_model`` (fast/cheap);
    coaching and synthesis use ``settings.llm_model``.
    """
    settings = get_settings()
    provider = settings.llm_provider.strip().lower()
    if provider in {"", "none", "off", "disabled"} or cost.budget_exceeded():
        return None

    chosen_model = (
        settings.extraction_model
        if task == "extraction" and settings.extraction_model
        else settings.llm_model
    )

    if is_google_provider(provider):
        from langchain_google_genai import ChatGoogleGenerativeAI

        api_key = settings.llm_api_key
        kwargs: dict[str, Any] = {
            "model": chosen_model,
            "temperature": settings.llm_temperature,
            "timeout": settings.llm_timeout_seconds,
            "max_retries": settings.llm_max_retries,
        }
        if api_key:
            kwargs["google_api_key"] = api_key
        return ChatGoogleGenerativeAI(**kwargs)

    if is_openai_compat_provider(provider):
        try:
            from langchain_openai import ChatOpenAI
        except ImportError as exc:  # pragma: no cover - optional dependency
            raise RuntimeError(
                "Install langchain-openai to use the deepseek/openai provider."
            ) from exc
        kwargs = {
            "model": chosen_model,
            "temperature": settings.llm_temperature,
            "timeout": settings.llm_timeout_seconds,
            "max_retries": settings.llm_max_retries,
            "api_key": settings.llm_api_key,
        }
        if is_deepseek_provider(provider):
            kwargs["base_url"] = settings.llm_base_url or DEEPSEEK_DEFAULT_BASE_URL
            kwargs["extra_body"] = _deepseek_extra_body(task=task)
        elif settings.llm_base_url:
            kwargs["base_url"] = settings.llm_base_url
        return ChatOpenAI(**kwargs)

    raise RuntimeError(f"Unsupported LLM provider: {settings.llm_provider}")


def _strip_json_fences(raw: str) -> str:
    text = raw.strip()
    if text.startswith("```"):
        lines = text.splitlines()
        if len(lines) >= 2 and lines[-1].strip().startswith("```"):
            return "\n".join(lines[1:-1]).strip()
    return text


def call_openai_compat_json(
    schema: type[T],
    system_prompt: str,
    user_content: str,
    *,
    task: str = "extraction",
    temperature: float = 0.0,
    timeout_seconds: float | None = None,
    max_output_tokens: int | None = None,
    parse: Callable[[str], T] | None = None,
) -> T:
    """Invoke DeepSeek or OpenAI Chat Completions in JSON mode and validate with Pydantic.

    ``parse`` lets a caller replace whole-response validation with its own parser
    (used by requirement extraction to validate each item independently).

    Keeping the system prompt + JSON schema stable at the front of the message
    maximizes DeepSeek's automatic KV-cache hit savings ($0.003/1M off-peak).
    """
    from openai import OpenAI

    settings = get_settings()
    provider = settings.llm_provider.strip().lower()
    base_url = (
        (settings.llm_base_url or DEEPSEEK_DEFAULT_BASE_URL).strip()
        if is_deepseek_provider(provider)
        else (settings.llm_base_url or "").strip() or None
    )
    chosen_model = (
        settings.extraction_model
        if task == "extraction" and settings.extraction_model
        else settings.llm_model
    ).strip()

    client_kwargs: dict[str, Any] = {
        "api_key": (settings.llm_api_key or "").strip(),
        "timeout": timeout_seconds or settings.llm_timeout_seconds,
        "max_retries": settings.llm_max_retries,
    }
    if base_url:
        client_kwargs["base_url"] = base_url
    client = OpenAI(**client_kwargs)

    schema_json = json.dumps(schema.model_json_schema(), separators=(",", ":"))
    full_system = (
        f"{system_prompt.strip()}\n\n"
        "Respond with a single valid JSON object matching this exact JSON Schema "
        "(no markdown fences, no commentary):\n"
        f"{schema_json}"
    )

    req_kwargs: dict[str, Any] = {
        "model": chosen_model,
        "messages": [
            {"role": "system", "content": full_system},
            {"role": "user", "content": user_content},
        ],
        "temperature": temperature,
        "response_format": {"type": "json_object"},
    }
    if max_output_tokens:
        req_kwargs["max_tokens"] = int(max_output_tokens)
    if is_deepseek_provider(provider):
        req_kwargs["extra_body"] = _deepseek_extra_body(task=task)

    meta: dict[str, Any] = {
        "finish_reason": "",
        "output_tokens": 0,
        "max_tokens": int(max_output_tokens or 0),
        "input_chars": len(user_content),
        "model": chosen_model,
        "provider": provider,
    }
    _set_call_meta(meta)
    try:
        response = client.chat.completions.create(**req_kwargs)
    except Exception:
        update_call_meta(finish_reason="request_error", structural_failure=True)
        raise
    usage = getattr(response, "usage", None)
    cost.record_model(
        input_tokens=int(getattr(usage, "prompt_tokens", 0) or 0),
        output_tokens=int(getattr(usage, "completion_tokens", 0) or 0),
    )
    content = ""
    choice = response.choices[0] if getattr(response, "choices", None) else None
    if choice is not None:
        content = str(getattr(choice.message, "content", "") or "")
    update_call_meta(
        finish_reason=str(getattr(choice, "finish_reason", "") or ""),
        output_tokens=int(getattr(usage, "completion_tokens", 0) or 0),
    )
    cleaned = _strip_json_fences(content)
    if not cleaned:
        update_call_meta(error_type="EmptyResponse", error_path="", structural_failure=True)
        raise ValueError("Model returned an empty JSON response.")
    try:
        return (parse or schema.model_validate_json)(cleaned)
    except ValidationError as exc:
        update_call_meta(
            error_type=type(exc).__name__,
            error_path=_validation_error_path(exc),
            error_count=len(exc.errors()),
            structural_failure=True,
        )
        raise
    except Exception as exc:  # noqa: BLE001 - schema/parse errors vary
        update_call_meta(error_type=type(exc).__name__, error_path="")
        raise


def _to_json(value: Any) -> str:
    try:
        return json.dumps(value, default=str)[:6000]
    except Exception:  # noqa: BLE001
        return str(value)[:6000]


def _execute_tool(tools: dict[str, BaseTool], name: str, args: dict[str, Any]) -> Any:
    tool = tools.get(name)
    if tool is None:
        return {"error": f"Unknown tool: {name}"}
    try:
        return tool.invoke(args)
    except Exception as exc:  # noqa: BLE001 - report back to the model
        return {"error": f"{type(exc).__name__}: {exc}"}


def _record_usage(response: Any) -> None:
    meta = getattr(response, "usage_metadata", None) or {}
    if isinstance(meta, dict):
        in_tok = int(meta.get("input_tokens") or 0)
        out_tok = int(meta.get("output_tokens") or 0)
    else:
        in_tok = int(getattr(meta, "input_tokens", 0) or 0)
        out_tok = int(getattr(meta, "output_tokens", 0) or 0)
    cost.record_model(input_tokens=in_tok, output_tokens=out_tok)


def _invoke_structured(
    model: BaseChatModel,
    *,
    schema: type[T],
    system_prompt: str,
    user_prompt: str,
    tools: Sequence[BaseTool],
    rounds: int,
    task: str = "coaching",
) -> T:
    settings = get_settings()
    provider = settings.llm_provider.strip().lower()

    # Fast path for DeepSeek/OpenAI without tool calls: native JSON mode avoids
    # OpenAI-only strict json_schema incompatibilities, records real tokens,
    # and keeps a stable system prefix for DeepSeek KV-cache hits.
    if is_deepseek_provider(provider) and (not tools or rounds <= 0):
        return call_openai_compat_json(
            schema,
            system_prompt,
            user_prompt,
            task=task,
            temperature=0.0 if task == "extraction" else settings.llm_temperature,
        )

    messages: list[Any] = [SystemMessage(content=system_prompt), HumanMessage(content=user_prompt)]
    if tools and rounds > 0:
        tool_map = {tool.name: tool for tool in tools}
        bound = model.bind_tools(tools)
        for _ in range(rounds):
            response = bound.invoke(messages)
            _record_usage(response)
            messages.append(response)
            tool_calls = getattr(response, "tool_calls", []) or []
            if not tool_calls:
                break
            for call in tool_calls:
                result = _execute_tool(tool_map, call.get("name", ""), call.get("args", {}))
                messages.append(
                    ToolMessage(
                        content=_to_json(result),
                        tool_call_id=call.get("id", ""),
                    )
                )
        messages.append(
            HumanMessage(
                content=(
                    "Return the final answer as the required JSON schema. "
                    "Use only the facts above; never invent numbers."
                )
            )
        )
    if is_deepseek_provider(provider):
        structured = model.with_structured_output(schema, method="function_calling")
    else:
        structured = model.with_structured_output(schema)
    out = structured.invoke(messages)
    cost.record_model()
    return out


def run_structured_agent(
    *,
    schema: type[T],
    system_prompt: str,
    user_prompt: str,
    tools: Sequence[BaseTool] = (),
    max_tool_rounds: int | None = None,
    task: str = "coaching",
) -> T | None:
    """Invoke the model, optionally use tools, then parse a Pydantic output.

    Returns ``None`` on any failure so callers can keep their deterministic
    result instead of surfacing an LLM error.
    """
    model = get_chat_model(task=task)
    if model is None:
        return None

    settings = get_settings()
    rounds = max_tool_rounds if max_tool_rounds is not None else settings.llm_max_tool_rounds
    try:
        return _invoke_structured(
            model,
            schema=schema,
            system_prompt=system_prompt,
            user_prompt=user_prompt,
            tools=tools,
            rounds=rounds,
            task=task,
        )
    except Exception as exc:  # noqa: BLE001 - the deterministic path is the safety net
        logger.warning("Structured agent call failed (%s): %s", type(exc).__name__, exc)
        return None
