"""Learning-link search: Tavily only, ranked and capped at five per node.

Python finds, deduplicates, filters and ranks candidates; the LLM may only
choose from the URLs Python returns. Requires link_search_api_key or
search_api_key (Tavily). Without a key no links are returned and the roadmap
shows "no verified resource" with a suggested search phrase instead of a
curated catalog.
"""

from __future__ import annotations

import hashlib
import json
import os
import re
from datetime import date, datetime, timezone
from typing import Any, Callable
from urllib.parse import parse_qs, urlparse, urlunparse

import httpx

from app.core.config import Settings, get_settings
from app.services import cost, telemetry
from app.services.search import is_search_result_page
from app.services.skills import canonical_skill

LINK_CACHE_DIR = get_settings().runtime_data_dir / "links"
_TAILIVY_SOURCE = "Tavily"
_STOP_WORDS = {
    "a", "an", "and", "for", "from", "in", "of", "on", "the", "to", "with",
    "beginner", "intermediate", "advanced", "tutorial", "tutorials", "learn",
    "learning", "course", "guide", "free",
}


def find_learning_links(
    skill: str,
    level: str | None = None,
    topic: str | None = None,
    limit: int = 5,
    free_only: bool = False,
    learning_styles: list[str] | None = None,
    allow_live: bool = True,
    on_cache: Callable[[bool], None] | None = None,
) -> list[dict[str, Any]]:
    """Return up to five relevant Tavily links for one roadmap node.

    Results are cached per query. The LLM never receives a URL that Python did
    not find and return. Without a Tavily key this returns an empty list.

    ``allow_live=False`` is used by save-time validation: it may reuse a cached
    result but must not open a new network call unless the caller retries with
    live access.
    """
    limit = max(1, min(int(limit or 5), 5))
    settings = get_settings()
    styles = [s for s in (learning_styles or []) if s in _STYLE_HINTS]
    query = build_link_query(skill, level=level, topic=topic, learning_styles=styles)
    key = _link_cache_key(settings, query, limit, free_only=free_only)

    with telemetry.span("links", "cache_read", cached_only=not allow_live):
        cached = _read_link_cache(key, settings.link_cache_ttl_minutes)
    if cached and cached.get("links"):
        links = [
            _public(link, checked_date=str(link.get("lastChecked") or ""))
            for link in cached["links"]
            if link.get("checked")
        ]
        if free_only:
            links = [link for link in links if not _is_paid(link)]
        if on_cache is not None:
            on_cache(True)
        return links[:limit]

    if not allow_live:
        if on_cache is not None:
            on_cache(False)
        return []

    if on_cache is not None:
        on_cache(False)
    with telemetry.span("links", "tavily_search"):
        live = _live_links(settings, query, limit)
    if free_only and live:
        live = [link for link in live if not _is_paid(link)]
    ranked = _rank_links(live, skill, topic=topic, level=level) if live else []
    selected = ranked[:limit]
    # Never hand the Coach a URL that is not a valid http(s) URL.
    selected = [link for link in selected if link.get("checked")]
    if selected and live:
        _write_link_cache(key, query, selected, settings)
    return selected


def links_for(skill: str, variant: int = 0, limit: int = 3) -> list[dict[str, object]]:
    """Backwards-compatible helper: Tavily results for one skill."""
    del variant  # Tavily has no primary/alternate catalogue variants.
    return find_learning_links(skill, limit=limit)


def suggested_search(skill: str) -> str:
    return f"{skill} beginner tutorial free official documentation"


def build_link_query(
    skill: str,
    level: str | None = None,
    topic: str | None = None,
    learning_styles: list[str] | None = None,
) -> str:
    """A single search phrase for Tavily."""
    parts: list[str] = []
    topic_text = str(topic or "").strip()
    skill_text = str(skill or "").strip()
    if topic_text:
        parts.append(topic_text)
    if skill_text and (
        not topic_text or canonical_skill(topic_text).lower() != canonical_skill(skill_text).lower()
    ):
        if all(skill_text.lower() != part.lower() for part in parts):
            parts.append(skill_text)
    if level and str(level).strip().lower() not in {"none", "unknown"}:
        parts.append(str(level).strip())
    for style in learning_styles or []:
        hint = _STYLE_HINTS.get(style)
        if hint:
            parts.append(hint)
    parts.append("tutorial")
    return " ".join(parts)


def _link_cache_key(
    settings: Settings, query: str, limit: int, *, free_only: bool = False
) -> str:
    if settings.link_search_api_key or settings.search_api_key:
        web = "tavily"
    else:
        web = "none"
    payload = "|".join(
        [
            "learning-links",
            query.lower(),
            str(limit),
            web,
            "free" if free_only else "any",
        ]
    )
    return hashlib.sha256(payload.encode("utf-8")).hexdigest()[:24]


def _is_paid(link: dict[str, Any]) -> bool:
    """Best-effort paid detection for the freeOnly filter (PRD v7.1 §7.6.8).

    Tavily marks live results as free; we only drop links that explicitly carry
    a paid tier/cost flag so freeOnly never removes genuinely free resources.
    """
    if link.get("tier"):
        return True
    cost = str(link.get("cost") or "").strip().lower()
    return cost in {"paid", "paid only", "premium", "premium only", "subscription required"}


_STYLE_HINTS = {
    "video": "video tutorial",
    "docs": "official documentation",
    "hands_on": "hands-on project",
    "interactive": "interactive course",
}


def _read_link_cache(key: str, ttl_minutes: int) -> dict[str, Any] | None:
    if ttl_minutes <= 0:
        return None
    path = LINK_CACHE_DIR / f"{key}.json"
    if not path.exists():
        return None
    try:
        payload = json.loads(path.read_text(encoding="utf-8"))
        fetched = datetime.fromisoformat(str(payload["fetchedAt"]))
    except (OSError, ValueError, KeyError, TypeError):
        return None
    if fetched.tzinfo is None:
        fetched = fetched.replace(tzinfo=timezone.utc)
    age_minutes = (datetime.now(timezone.utc) - fetched).total_seconds() / 60
    if age_minutes > ttl_minutes:
        return None
    return payload


def _write_link_cache(
    key: str, query: str, links: list[dict[str, Any]], settings: Settings
) -> None:
    try:
        LINK_CACHE_DIR.mkdir(parents=True, exist_ok=True)
        payload = {
            "key": key,
            "query": query,
            "fetchedAt": datetime.now(timezone.utc).isoformat(),
            "webProvider": "tavily" if (settings.link_search_api_key or settings.search_api_key) else "none",
            "links": links,
        }
        path = LINK_CACHE_DIR / f"{key}.json"
        tmp = path.with_suffix(path.suffix + ".tmp")
        tmp.write_text(json.dumps(payload, indent=2, ensure_ascii=False), encoding="utf-8")
        os.replace(tmp, path)
    except OSError:
        pass  # a cache failure must never break roadmap generation


def _live_links(settings: Settings, query: str, limit: int) -> list[dict[str, Any]]:
    if cost.budget_exceeded():
        return []
    api_key = settings.link_search_api_key or settings.search_api_key
    if not api_key:
        return []
    results: list[dict[str, Any]] = []
    try:
        results = _tavily_search(settings, api_key, query, limit)
        cost.record_web_search()
    except (httpx.HTTPError, ValueError, KeyError, TypeError):
        return []  # no links is better than invented links
    return results


def _tavily_search(
    settings: Settings, api_key: str, query: str, limit: int
) -> list[dict[str, Any]]:
    with httpx.Client(timeout=settings.link_search_timeout) as client:
        response = client.post(
            "https://api.tavily.com/search",
            json={
                "api_key": api_key,
                "query": query,
                "max_results": max(1, min(settings.link_search_max_results, 10)),
                "search_depth": "advanced",
                "include_answer": False,
            },
        )
        response.raise_for_status()
        items = response.json().get("results", [])
    output: list[dict[str, Any]] = []
    for item in items:
        if not isinstance(item, dict):
            continue
        url = str(item.get("url") or "")
        if not _is_http_url(url):
            continue
        provider = str(item.get("displayLink") or urlparse(url).netloc)
        title = str(item.get("title") or provider)
        output.append(
            {
                "title": title,
                "url": url,
                "provider": provider,
                "level": "",
                "cost": "free",
                "kind": _kind_for(url, title),
                "source": _TAILIVY_SOURCE,
                "duration": "",
            }
        )
    return output


def _rank_links(
    links: list[dict[str, Any]], skill: str, *, topic: str | None, level: str | None
) -> list[dict[str, Any]]:
    tokens = _tokens(skill, topic, level)
    scored: list[tuple[float, int, dict[str, Any]]] = []
    seen: set[str] = set()
    for index, raw in enumerate(links):
        url = str(raw.get("url") or "").strip()
        if not _is_http_url(url):
            continue
        canonical = _canonical_url(url)
        if not canonical or canonical in seen:
            continue
        seen.add(canonical)
        title = str(raw.get("title") or "").strip()
        provider = str(raw.get("provider") or "")
        text = f"{title} {provider} {url}".lower()
        matches = sum(1 for token in tokens if token in text)
        if tokens and matches == 0:
            continue  # irrelevant hit from a broad search
        score = float(matches * 3)
        if raw.get("kind") == "video":
            score += 1.0
        if provider and provider.lower() in _REPUTABLE_PROVIDERS:
            score += 2.0
        if any(word in text for word in _CLICKBAIT_WORDS):
            score -= 4.0
        if any(word in text for word in _PAYWALL_WORDS):
            score -= 2.0
        scored.append((score, index, raw))
    scored.sort(key=lambda item: (-item[0], item[1]))
    return [_public(raw, checked_date=date.today().isoformat()) for _score, _index, raw in scored]


def _public(link: dict[str, Any], checked_date: str = "") -> dict[str, Any]:
    """Public shape: source and duration travel with the link."""
    return {
        "title": str(link.get("title") or ""),
        "url": str(link.get("url") or ""),
        "provider": str(link.get("provider") or ""),
        "level": str(link.get("level") or ""),
        "cost": str(link.get("cost") or ""),
        "kind": str(link.get("kind") or ""),
        "source": str(link.get("source") or _source_for(str(link.get("url") or ""))),
        "duration": str(link.get("duration") or ""),
        "lastChecked": str(link.get("lastChecked") or checked_date or date.today().isoformat()),
        "checked": bool(link.get("checked", True)),
    }


def _tokens(skill: str, topic: str | None, level: str | None) -> set[str]:
    text = " ".join(value for value in (skill, topic, level) if value)
    return {
        token
        for token in re.findall(r"[a-z0-9+#.]+", text.lower())
        if len(token) > 2 and token not in _STOP_WORDS
    }


def _is_http_url(url: str) -> bool:
    if is_search_result_page(url):
        return False
    try:
        parsed = urlparse(url)
    except ValueError:
        return False
    return parsed.scheme in {"http", "https"} and bool(parsed.netloc) and "." in parsed.netloc


def _canonical_url(url: str) -> str:
    try:
        parsed = urlparse(url)
    except ValueError:
        return ""
    host = parsed.netloc.lower().removeprefix("www.")
    path = parsed.path.rstrip("/")
    if host in {"youtube.com", "m.youtube.com", "youtu.be"}:
        video_id = parse_qs(parsed.query).get("v", [""])[0]
        if host == "youtu.be":
            video_id = path.lstrip("/")
        if video_id:
            return f"youtube:{video_id}"
    return urlunparse((parsed.scheme.lower(), host, path, "", parsed.query, ""))


def _source_for(url: str) -> str:
    return _TAILIVY_SOURCE


def _kind_for(url: str, title: str) -> str:
    host = urlparse(url).netloc.lower().removeprefix("www.")
    text = f"{host} {title}".lower()
    if "youtube.com" in host or "youtu.be" in host or "video" in text:
        return "video"
    if any(word in text for word in ("docs", "documentation", "reference", "manual")):
        return "documentation"
    if any(word in text for word in ("exercise", "practice", "interactive", "challenge", "lab")):
        return "practice"
    return "article"


_REPUTABLE_PROVIDERS = {
    "python docs", "postgresql", "scikit-learn", "fastapi", "docker", "kubernetes",
    "microsoft learn", "google cloud", "aws", "mlflow", "git", "github", "ubuntu",
    "openstax", "khan academy", "freecodecamp.org", "realpython.com", "pytorch",
    "matplotlib", "seaborn", "tableau", "mode", "sqlbolt", "py4e",
}
_CLICKBAIT_WORDS = {
    "clickbait", "get rich", "secret trick", "life hack", "hack your", "crack",
    "torrent", "nulled", "guaranteed job",
}
_PAYWALL_WORDS = {"paid only", "subscription required", "premium only"}
