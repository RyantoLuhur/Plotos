"""Career agent endpoint: deterministic answers, allowlisted actions, ownership."""

from __future__ import annotations

from app.db.base import SessionLocal
from app.db.models import (
    AnalysisRun,
    JobListing,
    JobMatch,
    JobRequirement,
    Roadmap,
    RoadmapTask,
    SkillGap,
    User,
    UserSkill,
)


def _seed(*, with_job: bool = True) -> dict[str, str]:
    with SessionLocal() as db:
        user = User(name="Aisyah Rahman", target_role="Data Analyst", role_family="data-analyst")
        db.add(user)
        db.flush()

        db.add(
            UserSkill(
                user_id=user.id,
                skill_name="Python",
                level="Intermediate",
                evidence_type="Project evidence",
                confidence="High",
                confirmed=True,
                evidence_note="Churn model built with scikit-learn.",
            )
        )

        run = AnalysisRun(
            user_id=user.id,
            kind="full_assessment",
            status="completed",
            result={
                "roleLabel": "Data Analyst",
                "validPostings": 5,
                "coaching": {
                    "headline": "Close SQL first.",
                    "advice": [
                        {
                            "focus": "SQL",
                            "action": "Finish one query project.",
                            "why": "Four of five postings require SQL.",
                            "evidence": "Gap priority High.",
                        }
                    ],
                    "nextProject": "Publish a SQL analysis.",
                    "focusSkills": ["SQL"],
                    "llm": False,
                },
            },
        )
        db.add(run)
        db.flush()

        ids = {"user": user.id, "run": run.id, "job": "", "roadmap": ""}
        if not with_job:
            db.commit()
            return ids

        job = JobListing(
            company="Northwind",
            title="Junior Data Analyst",
            role_family="data-analyst",
            run_id=run.id,
            original_url="https://example.com/jobs/1",
            requirements=[
                JobRequirement(skill_name="Python", requirement_type="required"),
                JobRequirement(skill_name="SQL", requirement_type="required"),
                JobRequirement(skill_name="Docker", requirement_type="preferred"),
            ],
        )
        db.add(job)
        db.flush()

        db.add(
            JobMatch(
                user_id=user.id,
                job_id=job.id,
                match_score=50,
                matched=["Python"],
                unconfirmed=[],
                missing=["SQL", "Docker"],
            )
        )
        db.add(
            SkillGap(
                user_id=user.id,
                job_id=job.id,
                skill_name="SQL",
                current_level="None",
                target_level="Intermediate",
                priority="High",
                reason="4 of 5 postings require SQL.",
                gap_type="learn",
            )
        )
        roadmap = Roadmap(
            user_id=user.id,
            job_id=job.id,
            skill_name="SQL",
            summary="A focused SQL plan.",
            saved=True,
            version=1,
        )
        db.add(roadmap)
        db.flush()
        db.add(
            RoadmapTask(
                roadmap_id=roadmap.id,
                phase="Learn",
                order_index=1,
                title="Write 10 SELECT queries",
                objective="Practise filtering and aggregation.",
                status="done",
            )
        )
        db.add(
            RoadmapTask(
                roadmap_id=roadmap.id,
                phase="Build",
                order_index=2,
                title="Analyse a sales dataset",
                objective="Publish one SQL analysis.",
                status="not_started",
            )
        )
        ids["job"] = job.id
        ids["roadmap"] = roadmap.id
        db.commit()
        return ids


def _ask(client, ids: dict[str, str], message: str, **context):
    return client.post(
        "/api/agent/ask",
        json={
            "message": message,
            "context": {"runId": ids["run"], "jobId": ids["job"], **context},
        },
    )


def test_agent_answers_with_gaps_and_roadmap_actions(client):
    ids = _seed()
    response = _ask(client, ids, "What gap should I close first?")
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["usedLlm"] is False
    assert body["mode"] == "deterministic"
    assert "SQL" in body["reply"]
    assert "50%" in body["reply"]
    kinds = [action["kind"] for action in body["actions"]]
    assert kinds == ["open_gaps", "open_roadmap"]
    assert body["actions"][1]["skill"] == "SQL"
    assert body["actions"][0]["jobId"] == ids["job"]
    assert body["actions"][0]["label"] == "Open skill gaps"
    sources = {item["source"] for item in body["evidence"]}
    assert {"job", "gaps", "roadmap"} <= sources


def test_agent_why_intent_returns_job_explanation(client):
    ids = _seed()
    response = _ask(client, ids, "Why does this job match me?")
    assert response.status_code == 200
    body = response.json()
    assert [action["kind"] for action in body["actions"]][0] == "explain_job"
    assert "Docker" in body["reply"]


def test_agent_falls_back_to_top_job_when_no_job_id(client):
    ids = _seed()
    response = client.post(
        "/api/agent/ask",
        json={"message": "What next?", "context": {"runId": ids["run"]}},
    )
    assert response.status_code == 200
    body = response.json()
    assert body["actions"][0]["jobId"] == ids["job"]


def test_agent_rejects_another_users_run(client):
    ids = _seed()
    with SessionLocal() as db:
        other = User(name="Other", role_family="data-analyst")
        db.add(other)
        db.commit()
        other_id = other.id

    # Auth is disabled in tests, so the route resolves the owner from the run.
    # Simulate a mismatched authenticated identity by pointing at a run we do not
    # own through the service layer.
    from app.schemas.agent import AgentAskRequest
    from app.services.agent_chat import answer_agent

    payload = AgentAskRequest(
        message="What gap first?",
        context={"runId": ids["run"], "jobId": ids["job"]},
    )
    assert answer_agent(other_id, payload) is None


def test_agent_rejects_job_not_ranked_for_user(client):
    ids = _seed()
    response = _ask(client, ids, "Why this job?", jobId="does-not-exist")
    assert response.status_code == 404


def test_agent_without_job_returns_plain_answer(client):
    ids = _seed(with_job=False)
    response = _ask(client, ids, "What gap first?")
    assert response.status_code == 200
    body = response.json()
    assert body["actions"] == []
    assert "couldn't find a ranked job" in body["reply"]


def test_blank_message_is_rejected(client):
    ids = _seed()
    response = _ask(client, ids, "   ")
    assert response.status_code == 422


def test_llm_turn_is_validated_and_labelled(client, monkeypatch):
    ids = _seed()

    from app.schemas.agent import AgentActionOut, AgentEvidenceOut, AgentTurnOut
    from app.services import agent_chat

    def fake_llm(snapshot, payload):
        return AgentTurnOut(
            reply="Focus on SQL because four of five postings ask for it.",
            actions=[
                AgentActionOut(kind="open_roadmap"),
                AgentActionOut(kind="open_sharewall"),
            ],
            evidence=[AgentEvidenceOut(claim="SQL is a High priority gap.", source="gaps")],
        )

    monkeypatch.setattr(agent_chat, "_llm_turn", fake_llm)
    response = _ask(client, ids, "What should I do next?")
    assert response.status_code == 200
    body = response.json()
    assert body["usedLlm"] is True
    assert body["mode"] == "llm"
    assert [action["kind"] for action in body["actions"]] == [
        "open_roadmap",
        "open_sharewall",
    ]
    # Missing skill on open_roadmap is filled from the top gap.
    assert body["actions"][0]["skill"] == "SQL"
    assert body["actions"][1]["jobId"] is None
    assert body["actions"][1]["label"] == "Share proof on the Wall"


def test_run_jobs_payload_keeps_coaching_for_the_ui(client):
    ids = _seed()
    response = client.get(f"/api/runs/{ids['run']}/jobs")
    assert response.status_code == 200, response.text
    coaching = response.json()["result"]["coaching"]
    assert coaching["headline"] == "Close SQL first."
    assert coaching["focusSkills"] == ["SQL"]
    assert coaching["llm"] is False


def test_job_detail_exposes_requirement_evidence(client):
    ids = _seed()
    response = client.get(f"/api/jobs/{ids['job']}")
    assert response.status_code == 200, response.text
    body = response.json()
    rows = {row["skill"]: row for row in body["requirementEvidence"]}
    assert rows["Python"]["status"] == "matched"
    assert rows["Python"]["evidenceNote"] == "Churn model built with scikit-learn."
    assert rows["Python"]["evidenceType"] == "Project evidence"
    assert rows["SQL"]["status"] == "missing"
    assert rows["SQL"]["evidenceNote"] is None
    assert rows["Docker"]["status"] == "missing"
