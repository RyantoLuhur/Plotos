"""Per-skill roadmap tests: one skill per draft, sequential steps, LLM only."""

from __future__ import annotations

from app.agents.schemas import (
    SkillRoadmapLinkCandidate,
    SkillRoadmapOutput,
    SkillRoadmapStepOutput,
)
from app.services import skill_roadmap


def _user_and_job(client, name="Roadmap Student", role_family="ai-ml"):
    payload = {
        "name": name,
        "studyStatus": "studying",
        "currentYear": "Year 3",
        "targetRole": "Junior AI Engineer",
        "roleFamily": role_family,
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
    user = client.post("/api/users", json=payload).json()
    client.post(
        f"/api/users/{user['id']}/confirm", json={"profile": True, "curriculum": False}
    )
    run_id = client.post("/api/runs", json={"userId": user["id"]}).json()["id"]
    with client.stream("GET", f"/api/runs/{run_id}/events") as response:
        "".join(response.iter_text())
    jobs = client.get(f"/api/runs/{run_id}/jobs").json()["jobs"]
    job = jobs[0]
    gaps = client.get(f"/api/jobs/{job['id']}/gaps").json()["gaps"]
    return user, job, gaps


def _actionable(gaps):
    return [gap for gap in gaps if gap["gapType"] != "scheduled"]


def _generate(client, job, skill):
    return client.post(
        f"/api/jobs/{job['id']}/roadmap", json={"skillName": skill}
    )


def test_generation_is_one_skill_and_does_not_write(client, fake_roadmap_llm):
    _user, job, gaps = _user_and_job(client, "Draft Student")
    selected = _actionable(gaps)
    assert len(selected) >= 2

    first = _generate(client, job, selected[0]["skill"])
    assert first.status_code == 200, first.text
    draft = first.json()
    assert draft["skill"].lower() == selected[0]["skill"].lower()
    assert 1 <= len(draft["steps"])
    assert all(step["estHours"] > 0 for step in draft["steps"])
    expected_total = round(sum(step["estHours"] for step in draft["steps"]), 1)
    assert draft["totalHours"] == expected_total
    assert draft["confidence"] in {"Low", "Medium", "High"}
    assert isinstance(draft["warnings"], list)
    assert all(
        step["estimateSource"] == "llm_estimate" for step in draft["steps"]
    )
    assert draft["source"] == "llm"
    assert draft["saved"] is False

    missing = client.get(f"/api/jobs/{job['id']}/roadmap", params={"skill": draft["skill"]})
    # "Nothing saved yet" is a normal 200/null state, not an error.
    assert missing.status_code == 200 and missing.json() is None

    second = _generate(client, job, selected[1]["skill"])
    assert second.status_code == 200, second.text
    assert second.json()["skill"].lower() == selected[1]["skill"].lower()
    assert second.json()["skill"].lower() != draft["skill"].lower()


def test_roadmap_run_result_uses_camel_case(client, fake_roadmap_llm):
    """The run result is an opaque dict, so it must be serialized explicitly.

    The roadmap page reads ``result.draft`` directly; snake_case keys there
    silently fall back to Beginner/0 hours.
    """
    import time

    _user, job, gaps = _user_and_job(client, "Run Result Student")
    skill = _actionable(gaps)[0]["skill"]
    started = client.post(
        f"/api/jobs/{job['id']}/roadmap/start", json={"skillName": skill}
    )
    assert started.status_code == 202, started.text
    run_id = started.json()["id"]
    detail = {}
    for _ in range(100):
        detail = client.get(f"/api/runs/{run_id}").json()
        if detail["status"] in {"completed", "failed"}:
            break
        time.sleep(0.1)
    assert detail["status"] == "completed", detail
    draft = detail["result"]["draft"]
    assert draft["targetLevel"] == next(
        gap["targetLevel"] for gap in gaps if gap["skill"] == draft["skill"]
    )
    assert "target_level" not in draft and "total_hours" not in draft
    assert all("estHours" in step and "isCapstone" in step for step in draft["steps"])


def test_save_is_per_user_job_skill_and_replace_needs_confirmation(client, fake_roadmap_llm):
    _user, job, gaps = _user_and_job(client, "Save Student")
    selected = _actionable(gaps)
    first_skill = selected[0]["skill"]
    second_skill = selected[1]["skill"]

    draft_a = _generate(client, job, first_skill).json()
    saved_a = client.post(
        f"/api/jobs/{job['id']}/roadmap/save",
        json={"skillName": first_skill, "draft": draft_a},
    )
    assert saved_a.status_code == 201, saved_a.text

    draft_b = _generate(client, job, second_skill).json()
    saved_b = client.post(
        f"/api/jobs/{job['id']}/roadmap/save",
        json={"skillName": second_skill, "draft": draft_b},
    )
    assert saved_b.status_code == 201, saved_b.text
    assert saved_a.json()["roadmapId"] != saved_b.json()["roadmapId"]

    stored_a = client.get(
        f"/api/jobs/{job['id']}/roadmap", params={"skill": first_skill}
    )
    assert stored_a.status_code == 200
    assert stored_a.json()["skillName"].lower() == first_skill.lower()
    assert stored_a.json()["estimateSource"] == "llm_estimate"

    conflict = client.post(
        f"/api/jobs/{job['id']}/roadmap/save",
        json={"skillName": first_skill, "draft": draft_a},
    )
    assert conflict.status_code == 409

    replaced = client.post(
        f"/api/jobs/{job['id']}/roadmap/save",
        json={"skillName": first_skill, "draft": draft_a, "replace": True},
    )
    assert replaced.status_code == 201
    stored_again = client.get(
        f"/api/jobs/{job['id']}/roadmap", params={"skill": first_skill}
    )
    assert stored_again.json()["id"] == replaced.json()["roadmapId"]


def test_unknown_skill_is_rejected(client):
    _user, job, _gaps = _user_and_job(client, "Unknown Skill Student")
    response = _generate(client, job, "Underwater Basket Weaving")
    assert response.status_code == 404


def test_generic_skill_is_rejected(client):
    _user, job, gaps = _user_and_job(client, "Generic Skill Student")
    for generic in ["Research", "Communication", "Analysis", "Management"]:
        response = _generate(client, job, generic)
        assert response.status_code == 422, f"{generic}: {response.text}"


def test_save_rejects_a_draft_for_another_skill(client, fake_roadmap_llm):
    _user, job, gaps = _user_and_job(client, "Foreign Skill Student")
    selected = _actionable(gaps)
    draft = _generate(client, job, selected[0]["skill"]).json()
    draft["skill"] = selected[1]["skill"]
    response = client.post(
        f"/api/jobs/{job['id']}/roadmap/save",
        json={"skillName": selected[0]["skill"], "draft": draft},
    )
    assert response.status_code == 422


def _mock_output(skill: str, hours=(2.0, 2.0, 2.0, 3.0, 3.0, 3.0)) -> SkillRoadmapOutput:
    steps = []
    for index, step_hours in enumerate(hours, start=1):
        capstone = index == len(hours)
        steps.append(
            SkillRoadmapStepOutput(
                title=f"Step {index}",
                tag="Prove" if capstone else "Learn",
                topic=f"Topic {index}",
                exercise="Exercise",
                milestone=(
                    f"Publish proof of {skill}" if capstone else f"Milestone {index}"
                ),
                advice=f"Grounded advice for step {index}.",
                est_hours=step_hours,
                is_capstone=capstone,
            )
        )
    return SkillRoadmapOutput(skill=skill, overview="Overview.", steps=steps)


def _agent_returning(output):
    def _fake(**kwargs):
        return output if kwargs.get("schema") is SkillRoadmapOutput else None

    return _fake


def test_llm_hours_are_used_and_labelled(client, monkeypatch):
    _user, job, gaps = _user_and_job(client, "LLM Hours Student")
    skill = _actionable(gaps)[0]["skill"]
    output = _mock_output(skill)

    monkeypatch.setattr(skill_roadmap, "llm_available", lambda: True)
    monkeypatch.setattr(
        skill_roadmap, "run_structured_agent", _agent_returning(output)
    )
    response = _generate(client, job, skill)
    assert response.status_code == 200, response.text
    draft = response.json()
    assert draft["estimateSource"] == "llm_estimate"
    assert draft["source"] == "llm"
    assert draft["model"]
    assert draft["totalHours"] == 15.0  # 4 + 5 + 6, summed by Python
    assert all(
        "estimated" in step["estDuration"].lower() for step in draft["steps"]
    )


def test_invalid_llm_output_is_rejected_no_template(client, monkeypatch):
    _user, job, gaps = _user_and_job(client, "Invalid LLM Student")
    skill = _actionable(gaps)[0]["skill"]
    invalid = SkillRoadmapOutput(
        skill=skill,
        overview="Too few steps.",
        steps=[
            SkillRoadmapStepOutput(
                title="Step 1",
                topic="Topic",
                exercise="Exercise",
                milestone="Milestone",
                advice="Advice.",
                est_hours=1,
            ),
        ],
    )

    monkeypatch.setattr(skill_roadmap, "llm_available", lambda: True)
    monkeypatch.setattr(
        skill_roadmap, "run_structured_agent", _agent_returning(invalid)
    )
    response = _generate(client, job, skill)
    assert response.status_code == 422, response.text


def test_wrong_skill_is_rejected_after_retry(client, monkeypatch):
    _user, job, gaps = _user_and_job(client, "Wrong Skill Student")
    skill = _actionable(gaps)[0]["skill"]
    bad = SkillRoadmapOutput(
        skill="Underwater Basket Weaving",
        overview="A different skill entirely.",
        steps=[
            SkillRoadmapStepOutput(
                title=f"Step {index}",
                topic="Topic",
                exercise="Exercise",
                milestone="Milestone",
                advice="Advice.",
                est_hours=1,
                is_capstone=(index == 3),
            )
            for index in range(1, 4)
        ],
    )
    calls: list[int] = []

    def fake_agent(**kwargs):
        calls.append(1)
        return bad if kwargs.get("schema") is SkillRoadmapOutput else None

    monkeypatch.setattr(skill_roadmap, "llm_available", lambda: True)
    monkeypatch.setattr(skill_roadmap, "run_structured_agent", fake_agent)

    response = _generate(client, job, skill)
    assert response.status_code == 422, response.text
    assert len(calls) == 2  # rejected, one retry, then error


def _fake_links():
    return [
        {
            "title": f"Python resource {index}",
            "url": f"https://example.com/python/{index}",
            "provider": "Example",
            "level": "Beginner",
            "cost": "free",
            "kind": "video" if index == 1 else "article",
            "source": "Tavily",
            "duration": "10 min" if index == 1 else "",
            "lastChecked": "2026-12-03",
            "checked": True,
        }
        for index in range(1, 31)
    ]


def test_roadmap_step_keeps_at_most_five_links_and_no_tier(client, fake_roadmap_llm, monkeypatch):
    _user, job, gaps = _user_and_job(client, "Link Policy Student")
    skill = _actionable(gaps)[0]["skill"]
    monkeypatch.setattr(skill_roadmap, "find_learning_links", lambda *args, **kwargs: _fake_links())

    draft = _generate(client, job, skill).json()
    assert draft["steps"]
    for step in draft["steps"]:
        assert 1 <= len(step["links"]) <= 5
        assert all("tier" not in link for link in step["links"])
        assert all(link["source"] and link["lastChecked"] for link in step["links"])

    saved = client.post(
        f"/api/jobs/{job['id']}/roadmap/save",
        json={"skillName": skill, "draft": draft},
    )
    assert saved.status_code == 201, saved.text

    stored = client.get(f"/api/jobs/{job['id']}/roadmap", params={"skill": skill})
    assert stored.status_code == 200
    stored_steps = stored.json()["steps"]
    for step in stored_steps:
        assert len(step["links"]) <= 5
        assert all("tier" not in link for link in step["links"])
        assert all(link["source"] and link["lastChecked"] for link in step["links"])


def test_llm_cannot_add_a_url_outside_search_results(client, monkeypatch):
    _user, job, gaps = _user_and_job(client, "Invented URL Student")
    skill = _actionable(gaps)[0]["skill"]
    output = _mock_output(skill)
    fake_url = "https://invented.example/not-real"
    for step in output.steps:
        step.links = [SkillRoadmapLinkCandidate(title="Fake", url=fake_url)]

    monkeypatch.setattr(skill_roadmap, "llm_available", lambda: True)
    monkeypatch.setattr(skill_roadmap, "run_structured_agent", _agent_returning(output))
    monkeypatch.setattr(skill_roadmap, "find_learning_links", lambda *args, **kwargs: _fake_links())

    draft = _generate(client, job, skill).json()
    urls = [link["url"] for step in draft["steps"] for link in step["links"]]
    assert fake_url not in urls
    assert urls
    assert set(urls) <= {link["url"] for link in _fake_links()}


def test_advice_is_unique_across_steps(client, monkeypatch):
    _user, job, gaps = _user_and_job(client, "Duplicate Advice Student")
    skill = _actionable(gaps)[0]["skill"]
    output = _mock_output(skill)
    for step in output.steps:
        step.advice = "This exact same advice is copied to every step."

    monkeypatch.setattr(skill_roadmap, "llm_available", lambda: True)
    monkeypatch.setattr(
        skill_roadmap, "run_structured_agent", _agent_returning(output)
    )
    monkeypatch.setattr(skill_roadmap, "find_learning_links", lambda *args, **kwargs: _fake_links())

    response = _generate(client, job, skill)
    assert response.status_code == 422, response.text


def test_no_verified_resource_shows_note_and_search_phrase(client, fake_roadmap_llm, monkeypatch):
    _user, job, gaps = _user_and_job(client, "No Resource Student")
    skill = _actionable(gaps)[0]["skill"]
    monkeypatch.setattr(skill_roadmap, "_learning_links", lambda *args, **kwargs: [])

    draft = _generate(client, job, skill).json()
    assert draft["steps"]
    for step in draft["steps"]:
        assert step["links"] == []
        assert step["resourceNote"] == "No verified resource found"
        assert step["suggestedSearch"]


def test_invented_demand_percentage_is_rejected(client, monkeypatch):
    _user, job, gaps = _user_and_job(client, "Invented Stats Student")
    skill = _actionable(gaps)[0]["skill"]
    output = _mock_output(skill)
    for step in output.steps:
        step.advice = "This skill appears in 97% of postings."

    monkeypatch.setattr(skill_roadmap, "llm_available", lambda: True)
    monkeypatch.setattr(
        skill_roadmap, "run_structured_agent", _agent_returning(output)
    )
    response = _generate(client, job, skill)
    assert response.status_code == 422, response.text


def test_capstone_must_be_last_step(client, monkeypatch):
    _user, job, gaps = _user_and_job(client, "Capstone Student")
    skill = _actionable(gaps)[0]["skill"]
    output = _mock_output(skill, hours=(3.0, 4.0))
    # Capstone on the first step instead of the last.
    output.steps[0].is_capstone = True
    output.steps[1].is_capstone = False

    monkeypatch.setattr(skill_roadmap, "llm_available", lambda: True)
    monkeypatch.setattr(
        skill_roadmap, "run_structured_agent", _agent_returning(output)
    )
    response = _generate(client, job, skill)
    assert response.status_code == 422, response.text


def _verified_links(count: int) -> list[dict]:
    return [
        {
            "title": f"Verified {index}",
            "url": f"https://verified.test/{index}",
            "provider": "Example",
            "level": "Beginner",
            "cost": "free",
            "kind": "article",
            "source": "Tavily",
            "duration": "",
            "lastChecked": "2026-12-12",
            "checked": True,
        }
        for index in range(1, count + 1)
    ]


def _draft_step(title, topic, *, hours=2.0, urls=(), capstone=False):
    return SkillRoadmapStepOutput(
        title=title,
        tag="Prove" if capstone else "Learn",
        topic=topic,
        exercise="Exercise",
        milestone="Milestone",
        advice="Advice.",
        est_hours=hours,
        links=[SkillRoadmapLinkCandidate(url=url) for url in urls],
        is_capstone=capstone,
    )


def _draft(output, allowed_links, monkeypatch, *, hours_per_week=None, target_date=None):
    from app.db.models import JobListing

    job = JobListing(id="job-1", title="AI Engineer", company="Acme")
    return skill_roadmap._draft_from_output(
        output,
        gap={"skill": "Python", "target_level": "Beginner"},
        job=job,
        analysis={"gaps": []},
        allowed_links=allowed_links,
        model=None,
        existing_roadmap_id=None,
        hours_per_week=hours_per_week,
        target_date=target_date,
    )


def test_topic_lookup_is_skipped_when_a_step_already_has_three_links(monkeypatch):
    allowed = _verified_links(3)
    output = SkillRoadmapOutput(
        skill="Python",
        overview="Overview.",
        steps=[
            _draft_step("Step 1", "Topic 1", urls=[link["url"] for link in allowed]),
            _draft_step("Step 2", "Topic 2", capstone=True),
        ],
    )
    calls: list[str | None] = []
    monkeypatch.setattr(skill_roadmap, "llm_available", lambda: False)

    def fake_links(skill, **kwargs):
        calls.append(kwargs.get("topic"))
        return _verified_links(5)

    monkeypatch.setattr(skill_roadmap, "find_learning_links", fake_links)
    draft, used_urls = _draft(output, allowed, monkeypatch)

    assert calls == ["Topic 2"]  # step 1 already has 3 verified links
    assert len(draft["steps"][0]["links"]) == 3
    assert used_urls <= {link["url"] for link in allowed} | {
        link["url"] for link in _verified_links(5)
    }


def test_rationale_runs_concurrently_and_failure_keeps_python_fit_note(monkeypatch):
    monkeypatch.setattr(skill_roadmap, "llm_available", lambda: True)
    monkeypatch.setattr(skill_roadmap, "find_learning_links", lambda *a, **k: [])
    monkeypatch.setattr(
        skill_roadmap,
        "_coach_rationale",
        lambda **kwargs: (_ for _ in ()).throw(RuntimeError("coach down")),
    )
    output = SkillRoadmapOutput(
        skill="Python",
        overview="Overview.",
        steps=[
            _draft_step("Step 1", "Topic 1", hours=3.0),
            _draft_step("Step 2", "Topic 2", hours=4.0, capstone=True),
        ],
    )
    draft, _used = _draft(
        output, [], monkeypatch, hours_per_week=10.0, target_date="2030-01-01"
    )

    assert len(draft["steps"]) == 2
    assert draft["total_hours"] == 7.0
    assert draft["fit_note"].startswith("Fits the target date")  # Python fallback


def test_topic_links_never_add_unverified_urls(monkeypatch):
    monkeypatch.setattr(skill_roadmap, "llm_available", lambda: False)
    monkeypatch.setattr(skill_roadmap, "find_learning_links", lambda *a, **k: [])
    output = SkillRoadmapOutput(
        skill="Python",
        overview="Overview.",
        steps=[
            _draft_step("Step 1", "Topic 1", urls=["https://invented.test/1"]),
            _draft_step("Step 2", "Topic 2", capstone=True),
        ],
    )
    draft, used_urls = _draft(output, [], monkeypatch)

    assert all(not step["links"] for step in draft["steps"])
    assert used_urls == set()

