"""LangGraph orchestration tests: node order, retry-once, memory, schemas."""

from __future__ import annotations

import json

from app.agents import memory, nodes
from app.agents.schemas import (
    CareerCoachOutput,
    EvidenceValidationOutput,
    MarketIntelligenceOutput,
    ProfileAnalysisOutput,
)
from app.agents.graph import build_graph, compiled_graph, graph_config
from app.db.base import SessionLocal
from app.db.models import AgentMemory


def _create_user(client, name: str, *, with_courses: bool = False) -> dict:
    payload = {
        "name": name,
        "studyStatus": "studying",
        "currentYear": "Year 3",
        "targetRole": "AI/ML Engineer",
        "roleFamily": "ai-ml",
        "skills": [
            {
                "name": "Python",
                "level": "Intermediate",
                "evidenceType": "Project evidence",
                "confidence": "High",
                "confirmed": True,
            }
        ],
        "projects": [{"name": "Churn model", "technologies": ["Python"]}],
    }
    if with_courses:
        payload["courses"] = [
            {"courseName": "Principles of Database Systems", "year": "Year 3"}
        ]
    user = client.post("/api/users", json=payload).json()
    client.post(
        f"/api/users/{user['id']}/confirm",
        json={"profile": True, "curriculum": True},
    )
    return user


def _run(client, user_id: str, kind: str = "full_assessment") -> tuple[str, list[dict], dict]:
    created = client.post("/api/runs", json={"userId": user_id, "kind": kind})
    assert created.status_code == 201, created.text
    run_id = created.json()["id"]

    with client.stream("GET", f"/api/runs/{run_id}/events") as response:
        body = "".join(response.iter_text())

    events = [
        json.loads(line[len("data: ") :])
        for line in body.splitlines()
        if line.startswith("data: ") and line[len("data: ") :].strip() not in {"", "{}"}
    ]
    detail = client.get(f"/api/runs/{run_id}").json()
    return run_id, events, detail


def _agents(events: list[dict]) -> list[str]:
    return [event["agent"] for event in events]


def test_graph_compiles_with_fixed_flow_nodes():
    graph = build_graph()
    names = set(graph.get_graph().nodes)
    assert {
        "plan",
        "profile",
        "market",
        "curriculum",
        "validator",
        "retry",
        "coach",
        "finalize",
    } <= names


def test_full_assessment_streams_each_node_and_writes_memory(client):
    user = _create_user(client, "Graph Order Student")
    run_id, events, detail = _run(client, user["id"])

    assert detail["status"] == "completed"
    agents = _agents(events)
    # Fixed §8.5 order, with each node represented in the stream.
    order = ["orchestrator", "profile_analyst", "market_intelligence",
             "evidence_validator", "career_coach", "orchestrator"]
    positions = [agents.index(agent) for agent in order[:4]]
    assert positions == sorted(positions)
    assert "tool.calculate_job_match" in agents
    assert events[-1]["stage"] == "result"

    result = detail["result"]
    assert result["graph"]["engine"] == "langgraph"
    assert result["graph"]["llm"] is False  # deterministic fallback
    assert result["graph"]["retryCount"] == 0

    with SessionLocal() as db:
        rows = (
            db.query(AgentMemory)
            .filter(AgentMemory.user_id == user["id"])
            .all()
        )
    kinds = {(row.memory_type, row.key) for row in rows}
    assert ("episodic", run_id) in kinds
    assert ("long_term", "latest_focus") in kinds

    # Episodic memory is readable after the run, and the LangGraph
    # completed checkpoints are removed to keep short-term memory bounded.
    episodes = memory.load_episodes(user["id"])
    assert any(episode["runId"] == run_id for episode in episodes)
    snapshot = compiled_graph().get_state(graph_config(run_id))
    assert snapshot.values == {}


def test_curriculum_branch_only_runs_with_courses(client):
    user = _create_user(client, "Curriculum Branch Student", with_courses=True)
    _run_id, events, detail = _run(client, user["id"])

    assert detail["status"] == "completed"
    curriculum_events = [
        event for event in events if event["stage"] == "curriculum"
    ]
    assert curriculum_events, events
    assert detail["result"]["curriculumMapping"]["mode"] == "cv_curriculum"


def test_validator_retries_exactly_once(client, monkeypatch):
    calls: list[int] = []

    def fake_rules(run_id: str, retry_count: int) -> dict:
        calls.append(retry_count)
        return {
            "decision": "retry" if retry_count == 0 else "warn",
            "responsibleStage": "market",
            "repairAction": "rerun_market_assessment",
            "confidence": "Low",
            "issues": ["forced validator issue"],
            "ruleBlocking": True,
            "ambiguous": False,
            "validPostings": 0,
            "unverifiable": 0,
            "jobCount": 0,
            "retryCount": retry_count,
            "llmNotes": "",
            "claimsRemoved": [],
        }

    monkeypatch.setattr(nodes, "_validator_rules", fake_rules)

    user = _create_user(client, "Retry Once Student")
    _run_id, events, detail = _run(client, user["id"])

    assert calls == [0, 1], calls
    assert detail["status"] == "completed"
    assert detail["result"]["graph"]["retryCount"] == 1
    retry_events = [event for event in events if event["stage"] == "retry"]
    assert len(retry_events) == 1
    search_events = [
        event
        for event in events
        if event["agent"] == "market_intelligence" and event["stage"] == "search"
        and event["status"] == "done"
    ]
    assert len(search_events) == 2  # original run + one retry
    assert any("warning" == event["status"] for event in events)


def test_route_after_validator_stops_retrying():
    assert nodes.route_after_validator(
        {"validator": {"decision": "retry"}, "retry_count": 0}
    ) == "retry"
    assert nodes.route_after_validator(
        {"validator": {"decision": "retry"}, "retry_count": 1}
    ) == "finalize"
    assert nodes.route_after_validator({"validator": {"decision": "warn"}}) == "finalize"
    assert nodes.route_after_retry({"retry_stage": "curriculum"}) == "curriculum"
    assert nodes.route_after_retry({"retry_stage": "market"}) == "market"


def test_agent_schemas_have_no_numeric_authority():
    numeric_markers = ("score", "percent", "duration", "hours", "priority")
    for schema in (
        ProfileAnalysisOutput,
        MarketIntelligenceOutput,
        CareerCoachOutput,
        EvidenceValidationOutput,
    ):
        for field in schema.model_fields:
            assert not any(marker in field.lower() for marker in numeric_markers), (
                schema.__name__,
                field,
            )
