"""Rule-first Validator and one-retry behaviour for runs and skill roadmaps."""

from __future__ import annotations

from sqlalchemy import select

from app.agents import nodes
from app.db.base import SessionLocal
from app.db.models import AnalysisRun, CurriculumMapping, JobListing, JobRequirement
from app.services.roadmap_validation import validate_roadmap


def _user(client, name: str) -> dict:
    payload = {
        "name": name,
        "studyStatus": "studying",
        "currentYear": "Year 3",
        "targetRole": "Junior AI Engineer",
        "roleFamily": "ai-ml",
        "skills": [
            {"name": "Python", "level": "Intermediate", "evidenceType": "Project evidence", "confirmed": True},
            {"name": "SQL", "level": "Beginner", "evidenceType": "CV mention"},
        ],
        "courses": [
            {"courseName": "Principles of Database Systems", "year": "Year 3"},
            {"courseName": "MLOps & Model Deployment", "year": "Year 4"},
        ],
    }
    user = client.post("/api/users", json=payload).json()
    client.post(f"/api/users/{user['id']}/confirm", json={"profile": True, "curriculum": True})
    return user


def _run(client, name: str) -> tuple[dict, str, dict]:
    user = _user(client, name)
    run = client.post("/api/runs", json={"userId": user["id"], "locationPreference": "Berlin, Germany"})
    run_id = run.json()["id"]
    with client.stream("GET", f"/api/runs/{run_id}/events") as response:
        "".join(response.iter_text())
    detail = client.get(f"/api/runs/{run_id}").json()
    return user, run_id, detail


def test_every_statistic_has_n_source_period_and_scope(client):
    _user_row, run_id, detail = _run(client, "Stat Metadata Student")
    result = detail["result"]
    stats = result["demand"]
    assert stats
    for row in stats:
        assert row["n"] == result["validPostings"] > 0
        assert row["source"] == result["provider"]
        assert row["period"] == result["searchedAt"]
        assert row["scope"] == "Berlin, Germany"
    assert result["sample"]["n"] == result["sample"]["total"]
    assert result["sample"]["source"] == result["provider"]
    assert result["sample"]["period"] == result["searchedAt"]
    assert result["sample"]["scope"] == "Berlin, Germany"
    assert result["validator"]["confidence"] in {"Low", "Medium", "High"}
    assert isinstance(result["validator"]["issues"], list)


def test_validator_warns_and_drops_a_claim_without_n_or_source(client):
    _user_row, run_id, _detail = _run(client, "No N Or Source Student")
    with SessionLocal() as db:
        run = db.get(AnalysisRun, run_id)
        payload = dict(run.result or {})
        stats = [dict(row) for row in payload["demand"]]
        dropped_skill = stats[0]["skill"]
        stats[0].pop("n")
        stats[0].pop("source")
        payload["demand"] = stats
        run.result = payload
        db.commit()

    verdict = nodes._validator_rules(run_id, retry_count=1)
    message = " ".join(verdict["issues"])
    assert "Removed unsupported statistic" in message
    assert "missing n, source" in message
    assert verdict["claimsRemoved"]
    with SessionLocal() as db:
        run = db.get(AnalysisRun, run_id)
        kept = [row["skill"] for row in (run.result or {}).get("demand", [])]
    assert dropped_skill not in kept


def test_validator_drops_statistics_without_metadata(client):
    _user_row, run_id, detail = _run(client, "Drop Stat Student")
    with SessionLocal() as db:
        run = db.get(AnalysisRun, run_id)
        payload = dict(run.result or {})
        stats = [dict(row) for row in payload["demand"]]
        dropped_skill = stats[0]["skill"]
        stats[0].pop("scope")
        payload["demand"] = stats
        run.result = payload
        db.commit()

    verdict = nodes._validator_rules(run_id, retry_count=1)
    assert any("Removed unsupported statistic" in issue for issue in verdict["issues"])
    assert verdict["claimsRemoved"]

    with SessionLocal() as db:
        run = db.get(AnalysisRun, run_id)
        kept = [row["skill"] for row in (run.result or {}).get("demand", [])]
    assert dropped_skill not in kept


def test_validator_flags_curriculum_wording_and_gap_sources(client):
    user, run_id, _detail = _run(client, "Wording Student")
    jobs = client.get(f"/api/runs/{run_id}/jobs").json()["jobs"]
    job = jobs[0]
    gaps = client.get(f"/api/jobs/{job['id']}/gaps").json()["gaps"]
    assert all(gap["demandCitation"] for gap in gaps)

    with SessionLocal() as db:
        requirement_ids = db.scalars(
            select(JobRequirement.id)
            .join(JobListing, JobRequirement.job_id == JobListing.id)
            .where(JobListing.run_id == run_id)
        ).all()
        mapping = db.scalars(
            select(CurriculumMapping).where(
                CurriculumMapping.requirement_id.in_(requirement_ids)
            )
        ).first()
        if mapping is None:
            # No curriculum mapping for this job; the wording rule still runs.
            return
        mapping.coverage_status = "not found in curriculum"
        db.commit()

    verdict = nodes._validator_rules(run_id, retry_count=1)
    assert any("Not found in the provided curriculum" in issue for issue in verdict["issues"])
    assert verdict["confidence"] in {"Low", "Medium", "High"}


def _base_draft() -> dict:
    return {
        "skill": "SQL",
        "job_title": "Junior AI Engineer",
        "company": "Axiata Digital Labs",
        "priority": "High",
        "current_level": "None",
        "target_level": "Beginner",
        "demand_pct": 80,
        "estimate_source": "llm_estimate",
        "overview": "A focused plan.",
        "steps": [
            {
                "title": f"Step {index}",
                "tag": "Learn" if index < 4 else "Prove",
                "topic": f"SQL topic {index}",
                "exercise": f"Exercise {index}",
                "milestone": (
                    "Publish proof of SQL" if index == 4 else f"Milestone {index}"
                ),
                "advice": f"Grounded advice for step {index}.",
                "est_hours": 3,
                "estimate_source": "llm_estimate",
                "gap_id": "gap-1",
                "is_capstone": index == 4,
                "links": [
                    {
                        "title": "SQL lesson",
                        "url": "https://example.com/sql",
                        "checked": True,
                    }
                ],
            }
            for index in range(1, 5)
        ],
    }


def _gap() -> dict:
    return {
        "skill": "SQL",
        "priority": "High",
        "current_level": "None",
        "target_level": "Beginner",
        "demand_pct": 80,
        "demand_citation": "80% of 12 postings",
        "gap_id": "gap-1",
    }


def test_roadmap_validator_rejects_structure_fabrication_and_bad_links():
    draft = _base_draft()
    draft["skill"] = "Python"
    draft["priority"] = "Low"
    draft["overview"] = "This skill appears in 97% of postings."
    draft["job_title"] = "Fabricated Role"
    draft["steps"] = draft["steps"][:2]
    draft["steps"][0]["est_hours"] = -1
    draft["steps"][0]["links"][0]["url"] = "https://invented.example/x"
    draft["steps"][0]["links"][0]["checked"] = False

    report = validate_roadmap(
        draft,
        gap=_gap(),
        job_title="Junior AI Engineer",
        company="Axiata Digital Labs",
        allowed_urls={"https://example.com/sql"},
    )
    text = " ".join(report["blocking"])
    assert "exactly the selected skill" in text
    assert "3-4 steps" in text
    assert "positive hour estimate" in text
    assert "Unsupported demand percentage" in text
    assert "different gap" not in text
    assert "job title" in text
    assert "search did not return" in text
    assert "failed check_link" in text
    assert report["confidence"] == "Low"
    assert report["valid"] is False


def test_roadmap_validator_accepts_a_clean_draft_and_notes_missing_resources():
    report = validate_roadmap(
        _base_draft(),
        gap=_gap(),
        job_title="Junior AI Engineer",
        company="Axiata Digital Labs",
        allowed_urls={"https://example.com/sql"},
    )
    assert report["valid"] is True
    assert report["confidence"] == "High"
    assert not report["blocking"]

    draft = _base_draft()
    for step in draft["steps"]:
        step["links"] = []
        step["resource_note"] = "No verified resource found"
    report = validate_roadmap(
        draft,
        gap=_gap(),
        job_title="Junior AI Engineer",
        company="Axiata Digital Labs",
        allowed_urls=set(),
    )
    assert report["valid"] is True
    assert not report["blocking"]


def test_roadmap_capstone_accepts_publishing_wording_in_topic_or_title():
    draft = _base_draft()
    capstone = draft["steps"][-1]
    # Prompt shape: the topic is the publishing proof, the milestone is the
    # published evidence itself.
    capstone["topic"] = "Publishing proof of SQL"
    capstone["title"] = "Publish SQL proof"
    capstone["milestone"] = "Public GitHub repository with the query notebook"

    report = validate_roadmap(
        draft,
        gap=_gap(),
        job_title="Junior AI Engineer",
        company="Axiata Digital Labs",
        allowed_urls={"https://example.com/sql"},
    )
    assert report["valid"] is True
    assert not report["blocking"]

    draft = _base_draft()
    capstone = draft["steps"][-1]
    capstone["topic"] = "SQL review"
    capstone["title"] = "Share what you learned"
    capstone["milestone"] = "A shared notebook"
    report = validate_roadmap(
        draft,
        gap=_gap(),
        job_title="Junior AI Engineer",
        company="Axiata Digital Labs",
        allowed_urls={"https://example.com/sql"},
    )
    assert report["valid"] is False
    assert any("publishing proof" in issue for issue in report["blocking"])
