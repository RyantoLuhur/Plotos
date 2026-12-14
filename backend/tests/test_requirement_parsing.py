"""Item-level requirement parsing: one bad item must not reject a whole chunk."""

from __future__ import annotations

import json

from app.agents.llm import pop_call_meta
from app.services import llm_requirements


def _raw(*requirements: dict) -> str:
    return json.dumps(
        {"postings": [{"url": "https://example.test/job", "requirements": list(requirements)}]}
    )


def _item(canonical: str, text: str = "Python experience") -> dict:
    return {
        "text_original": text,
        "canonical_name": canonical,
        "kind": "skill",
        "importance": "required",
    }


def _names(batch) -> list[str]:
    return [item.canonical_name for item in batch.postings[0].requirements]


def test_one_bad_item_does_not_discard_the_chunk():
    raw = _raw(
        _item("Python"),
        _item("", "empty canonical name"),
        _item("SQL"),
    )
    batch = llm_requirements._parse_requirement_batch(raw)
    assert _names(batch) == ["Python", "SQL"]
    assert len(batch.postings) == 1


def test_single_letter_languages_are_kept():
    batch = llm_requirements._parse_requirement_batch(
        _raw(_item("R"), _item("C"), _item("X"), _item("Go"))
    )
    assert _names(batch) == ["R", "C", "Go"]


def test_empty_item_is_dropped_and_counted():
    batch = llm_requirements._parse_requirement_batch(
        _raw(_item("Python"), _item("   ", "whitespace only"))
    )
    assert _names(batch) == ["Python"]
    meta = pop_call_meta()
    assert meta["dropped_items"] == 1
    assert meta["kept_items"] == 1


def test_structural_failure_splits_only_once(monkeypatch):
    calls: list[int] = []

    def fail(schema, prompt, content):
        calls.append(1)
        from app.agents.llm import update_call_meta

        update_call_meta(structural_failure=True, error_type="RequirementParseError")
        raise llm_requirements.RequirementParseError("bad json")

    monkeypatch.setattr(llm_requirements, "_generate", fail)
    stats: dict[str, int] = {}
    batch = llm_requirements._run_requirement_chunk(
        [{"url": "u", "title": "t", "text": "x"}] * 4,
        stats=stats,
    )
    # parent once, then exactly two halves; failed halves are not split again.
    assert len(calls) == 3
    assert stats["split_retries"] == 1
    assert stats["failed_chunks"] == 3
    assert batch.postings == []


def test_item_error_does_not_split(monkeypatch):
    calls: list[int] = []

    def fail(schema, prompt, content):
        calls.append(1)
        raise ValueError("not structural")

    monkeypatch.setattr(llm_requirements, "_generate", fail)
    stats: dict[str, int] = {}
    llm_requirements._run_requirement_chunk(
        [{"url": "u", "title": "t", "text": "x"}] * 4,
        stats=stats,
    )
    assert len(calls) == 1
    assert stats.get("split_retries", 0) == 0
