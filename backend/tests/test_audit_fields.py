"""PRD v5.4 audit fields: location, gap ids, version history, time fit, cost."""

from __future__ import annotations

from sqlalchemy import select

from app.db.base import SessionLocal
from app.db.models import Roadmap

LOCATION = "Berlin, Germany"


def _user(client, name: str, location: str | None = None) -> dict:
    payload = {
        "name": name,
        "studyStatus": "studying",
        "currentYear": "Year 3",
        "targetRole": "Junior AI Engineer",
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
    }
    if location:
        payload["locationPreference"] = location
    user = client.post("/api/users", json=payload).json()
    client.post(
        f"/api/users/{user['id']}/confirm", json={"profile": True, "curriculum": False}
    )
    return user


def _drain(client, run_id: str) -> None:
    with client.stream("GET", f"/api/runs/{run_id}/events") as response:
        "".join(response.iter_text())


def _run_user(client, name: str, location: str | None = None) -> tuple[dict, str]:
    user = _user(client, name, location)
    run = client.post(
        "/api/runs", json={"userId": user["id"], "locationPreference": location}
    )
    assert run.status_code == 201, run.text
    run_id = run.json()["id"]
    _drain(client, run_id)
    return user, run_id


def test_target_role_endpoint_saves_and_starts_assessment(client):
    user = _user(client, "Target Role Student")

    response = client.post(
        f"/api/users/{user['id']}/target-role",
        json={"targetRole": "Data Analyst", "locationPreference": LOCATION},
    )
    assert response.status_code in {200, 201}, response.text
    run = response.json()
    assert run["kind"] == "full_assessment"

    stored = client.get(f"/api/users/{user['id']}").json()
    assert stored["targetRole"] == "Data Analyst"
    assert stored["locationPreference"] == LOCATION


def test_target_role_can_skip_assessment(client):
    user = _user(client, "Skip Assessment Student")
    response = client.post(
        f"/api/users/{user['id']}/target-role",
        json={
            "targetRole": "Data Analyst",
            "locationPreference": LOCATION,
            "startAssessment": False,
        },
    )
    assert response.status_code == 200
    assert response.json() is None


def test_reassess_endpoint_queues_reassess_run(client):
    user = _user(client, "Reassess Student", LOCATION)
    response = client.post(f"/api/users/{user['id']}/reassess", json={})
    assert response.status_code in {200, 201}, response.text
    assert response.json()["kind"] == "reassess"


def test_location_and_cost_are_recorded_per_listing_and_run(client):
    user, run_id = _run_user(client, "Location Student", LOCATION)

    jobs = client.get(f"/api/runs/{run_id}/jobs").json()
    assert jobs["result"]["locationPreference"] == LOCATION
    assert jobs["result"]["cost"]["currency"] == "USD"
    assert jobs["result"]["cost"]["searchCalls"] == 0  # offline fallback
    assert jobs["result"]["cost"]["searchCostUsd"] == 0
    assert jobs["jobs"]
    assert all(job["searchLocation"] == LOCATION for job in jobs["jobs"])


def test_gap_ids_are_stable_and_flow_into_drafts(client, fake_roadmap_llm):
    _user_row, run_id = _run_user(client, "Gap Id Student", LOCATION)
    job = client.get(f"/api/runs/{run_id}/jobs").json()["jobs"][0]

    first = client.get(f"/api/jobs/{job['id']}/gaps").json()["gaps"]
    second = client.get(f"/api/jobs/{job['id']}/gaps").json()["gaps"]
    first_ids = {gap["skill"]: gap["gapId"] for gap in first if gap.get("gapId")}
    second_ids = {gap["skill"]: gap["gapId"] for gap in second if gap.get("gapId")}
    assert first_ids == second_ids
    assert all(first_ids.values())

    selected = next(gap for gap in second if gap["gapType"] != "scheduled")
    draft = client.post(
        f"/api/jobs/{job['id']}/roadmap", json={"skillName": selected["skill"]}
    ).json()
    assert draft["gapId"] == selected["gapId"]
    assert all(
        step["gapId"] == selected["gapId"]
        for step in draft["steps"]
    )


def test_replace_keeps_previous_version_as_history(client, fake_roadmap_llm):
    user, run_id = _run_user(client, "Version History Student", LOCATION)
    job = client.get(f"/api/runs/{run_id}/jobs").json()["jobs"][0]
    gap = next(
        item
        for item in client.get(f"/api/jobs/{job['id']}/gaps").json()["gaps"]
        if item["gapType"] != "scheduled"
    )
    draft = client.post(
        f"/api/jobs/{job['id']}/roadmap", json={"skillName": gap["skill"]}
    ).json()

    first = client.post(
        f"/api/jobs/{job['id']}/roadmap/save",
        json={"skillName": gap["skill"], "draft": draft},
    )
    assert first.status_code == 201, first.text
    second = client.post(
        f"/api/jobs/{job['id']}/roadmap/save",
        json={"skillName": gap["skill"], "draft": draft, "replace": True},
    )
    assert second.status_code == 201, second.text

    with SessionLocal() as db:
        rows = db.scalars(
            select(Roadmap).where(
                Roadmap.user_id == user["id"],
                Roadmap.job_id == job["id"],
                Roadmap.skill_name == gap["skill"],
            )
        ).all()
        assert len(rows) == 2
        assert sum(1 for row in rows if row.saved) == 1
        assert all(row.gap_id == gap["gapId"] for row in rows)


def test_time_fit_note_is_returned_when_capacity_is_supplied(client, fake_roadmap_llm):
    _user_row, run_id = _run_user(client, "Time Fit Student", LOCATION)
    job = client.get(f"/api/runs/{run_id}/jobs").json()["jobs"][0]
    gap = next(
        item
        for item in client.get(f"/api/jobs/{job['id']}/gaps").json()["gaps"]
        if item["gapType"] != "scheduled"
    )
    draft = client.post(
        f"/api/jobs/{job['id']}/roadmap",
        json={
            "skillName": gap["skill"],
            "hoursPerWeek": 2,
            "targetDate": "2027-01-01",
        },
    ).json()
    assert draft["fitNote"]


def test_ranked_jobs_and_gaps_include_7_3_and_7_5_audit_fields(client):
    _user_row, run_id = _run_user(client, "Audit Fields Student", LOCATION)
    jobs_payload = client.get(f"/api/runs/{run_id}/jobs").json()
    demand = jobs_payload["result"]["demand"]
    assert demand
    assert all(row["requirementType"] in {"required", "preferred"} for row in demand)
    assert all(row["note"] == "based on the postings found in this search" for row in demand)

    job = jobs_payload["jobs"][0]
    assert "description" in job
    assert "postingDate" in job

    gaps_payload = client.get(f"/api/jobs/{job['id']}/gaps").json()
    assert gaps_payload["gaps"]
    for gap in gaps_payload["gaps"]:
        assert gap["gapSize"] >= 1
        if gap["demandPct"] is not None:
            assert LOCATION in gap["demandCitation"]
