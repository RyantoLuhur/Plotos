import json

import pytest


def make_pdf(lines: list[str]) -> bytes:
    """Build a minimal text PDF so upload endpoints can be tested offline."""
    escaped = []
    for line in lines:
        safe = line.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
        escaped.append(safe)

    text_ops = ["BT", "/F1 11 Tf", "50 760 Td", "14 TL"]
    for index, line in enumerate(escaped):
        if index:
            text_ops.append("T*")
        text_ops.append(f"({line}) Tj")
    text_ops.append("ET")
    stream = "\n".join(text_ops).encode("latin-1")

    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
        b"/Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        b"<< /Length " + str(len(stream)).encode() + b" >>\nstream\n" + stream + b"\nendstream",
    ]

    buffer = bytearray(b"%PDF-1.4\n")
    offsets = [0]
    for number, body in enumerate(objects, start=1):
        offsets.append(len(buffer))
        buffer += f"{number} 0 obj\n".encode() + body + b"\nendobj\n"

    xref_offset = len(buffer)
    buffer += f"xref\n0 {len(objects) + 1}\n".encode()
    buffer += b"0000000000 65535 f \n"
    for offset in offsets[1:]:
        buffer += f"{offset:010d} 00000 n \n".encode()
    buffer += (
        f"trailer\n<< /Size {len(objects) + 1} /Root 1 0 R >>\nstartxref\n{xref_offset}\n%%EOF\n"
    ).encode()
    return bytes(buffer)


def test_health(client):
    response = client.get("/api/health")
    assert response.status_code == 200
    body = response.json()
    assert body["status"] == "ok"
    assert body["database"] == "up"


def test_upload_cv_extracts_skills_and_education(client, monkeypatch):
    from app.api.routes import uploads as uploads_route
    from app.schemas.uploads import ExtractedEntry, ExtractedSkill
    from app.services.gemini_pdf import GeminiCvExtraction
    from app.tools import parse_cv

    monkeypatch.setattr(
        uploads_route,
        "parse_cv_with_gemini",
        lambda data: (
            parsed := parse_cv(data),
            GeminiCvExtraction(
                name=parsed.name,
                skills=[ExtractedSkill.model_validate(s) for s in parsed.skills],
                education=[ExtractedEntry.model_validate(e) for e in parsed.education],
                projects=[ExtractedEntry.model_validate(p) for p in parsed.projects],
                experience=[ExtractedEntry.model_validate(x) for x in parsed.experience],
                warnings=parsed.warnings,
            ),
        )[1],
    )

    pdf = make_pdf(
        [
            "Aisyah Rahman",
            "Software Engineering Student",
            "Skills",
            "Python, SQL, Docker, FastAPI",
            "Education",
            "Bachelor of Engineering in Computer Science, XMUM",
            "Projects",
            "Churn Prediction Model",
            "Built a scikit-learn classifier on customer data.",
        ]
    )
    response = client.post(
        "/api/uploads/cv", files={"file": ("cv.pdf", pdf, "application/pdf")}
    )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["name"] == "Aisyah Rahman"
    skill_names = {skill["name"] for skill in body["skills"]}
    assert {"Python", "SQL", "Docker", "FastAPI"} <= skill_names
    assert any("Bachelor" in entry["title"] for entry in body["education"])


def test_upload_cv_normalises_skill_enums_for_confirmation(client, monkeypatch):
    from app.api.routes import uploads as uploads_route
    from app.schemas.uploads import ExtractedSkill
    from app.services.gemini_pdf import GeminiCvExtraction

    pdf = make_pdf(["Aisyah Rahman", "Skills", "Python"])

    monkeypatch.setattr(
        uploads_route,
        "parse_cv_with_gemini",
        lambda _data: GeminiCvExtraction(
            name="Aisyah Rahman",
            skills=[
                ExtractedSkill(
                    name="Python",
                    level="Expert",
                    evidence_type="Work experience",
                    confidence="very high",
                ),
                ExtractedSkill(
                    name="SQL",
                    level="familiar",
                    evidence_type="portfolio",
                    confidence="unclear",
                ),
            ],
        ),
    )

    response = client.post(
        "/api/uploads/cv", files={"file": ("cv.pdf", pdf, "application/pdf")}
    )
    assert response.status_code == 200, response.text
    skills = {skill["name"]: skill for skill in response.json()["skills"]}
    assert skills["Python"]["level"] == "Advanced"
    assert skills["Python"]["evidenceType"] == "CV mention"
    assert skills["Python"]["confidence"] == "High"
    assert skills["SQL"]["level"] == "Intermediate"
    assert skills["SQL"]["evidenceType"] == "Project evidence"
    assert skills["SQL"]["confidence"] == "Low"


def test_upload_curriculum_extracts_titles_and_years(client, monkeypatch):
    from app.api.routes import uploads as uploads_route
    from app.schemas.uploads import ExtractedCourse
    from app.services.gemini_pdf import GeminiCurriculumExtraction
    from app.tools import parse_curriculum

    monkeypatch.setattr(
        uploads_route,
        "parse_curriculum_with_gemini",
        lambda data: (
            parsed := parse_curriculum(data),
            GeminiCurriculumExtraction(
                courses=[ExtractedCourse.model_validate(c) for c in parsed.courses],
                warnings=parsed.warnings,
            ),
        )[1],
    )

    pdf = make_pdf(
        [
            "Bachelor of Engineering in Computer Science",
            "Year 1",
            "Programming Practice",
            "Data Structures",
            "Year 2",
            "Algorithms",
            "Year 3",
            "Principles of Database Systems",
            "Introduction to Cloud Computing",
            "Year 4",
            "MLOps & Model Deployment",
        ]
    )
    response = client.post(
        "/api/uploads/curriculum", files={"file": ("curriculum.pdf", pdf, "application/pdf")}
    )
    assert response.status_code == 200, response.text
    courses = response.json()["courses"]
    assert len(courses) >= 5
    by_name = {course["courseName"]: course["year"] for course in courses}
    assert by_name["Principles of Database Systems"] == "Year 3"
    assert by_name["MLOps & Model Deployment"] == "Year 4"


def test_upload_curriculum_fills_years_missed_by_the_model(client, monkeypatch):
    from app.api.routes import uploads as uploads_route
    from app.schemas.uploads import ExtractedCourse
    from app.services.gemini_pdf import GeminiCurriculumExtraction

    pdf = make_pdf(
        [
            "Bachelor of Engineering in Computer Science",
            "Year 1",
            "Calculus",
            "Year 3",
            "Principles of Database Systems",
        ]
    )

    monkeypatch.setattr(
        uploads_route,
        "parse_curriculum_with_gemini",
        lambda _data: GeminiCurriculumExtraction(
            courses=[
                ExtractedCourse(course_name="Calculus"),
                ExtractedCourse(course_name="Principles of Database Systems"),
            ]
        ),
    )

    response = client.post(
        "/api/uploads/curriculum", files={"file": ("curriculum.pdf", pdf, "application/pdf")}
    )
    assert response.status_code == 200, response.text
    by_name = {course["courseName"]: course["year"] for course in response.json()["courses"]}
    assert by_name["Calculus"] == "Year 1"
    assert by_name["Principles of Database Systems"] == "Year 3"


def test_upload_rejects_non_pdf(client):
    response = client.post(
        "/api/uploads/cv", files={"file": ("notes.txt", b"hello", "text/plain")}
    )
    assert response.status_code == 415


def _create_user(client, name="Test Student", role_family="ai-ml", target_role="Junior AI Engineer"):
    payload = {
        "name": name,
        "education": "BEng Computer Science",
        "studyStatus": "studying",
        "currentYear": "Year 3",
        "targetRole": target_role,
        "roleFamily": role_family,
        "skills": [
            {
                "name": "Python",
                "level": "Intermediate",
                "evidenceType": "Project evidence",
                "confidence": "High",
                "confirmed": True,
            },
            {"skillName": "SQL", "level": "Beginner", "evidenceType": "CV mention"},
            {
                "name": "Scikit-learn",
                "level": "Intermediate",
                "evidenceType": "Project evidence",
                "confidence": "High",
                "confirmed": True,
            },
        ],
        "projects": [
            {"name": "Churn model", "technologies": ["Python", "scikit-learn"]}
        ],
        "courses": [
            {"courseName": "Principles of Database Systems", "year": "Year 3"},
            {"courseName": "Introduction to Cloud Computing", "year": "Year 3"},
            {"courseName": "MLOps & Model Deployment", "year": "Year 4"},
        ],
    }
    response = client.post("/api/users", json=payload)
    assert response.status_code == 201, response.text
    user = response.json()

    confirmed = client.post(
        f"/api/users/{user['id']}/confirm",
        json={"profile": True, "curriculum": True},
    )
    assert confirmed.status_code == 200, confirmed.text
    return user


def _run_assessment(client, user_id, kind="full_assessment"):
    created = client.post(
        "/api/runs", json={"userId": user_id, "kind": kind}
    )
    assert created.status_code == 201, created.text
    run_id = created.json()["id"]

    with client.stream("GET", f"/api/runs/{run_id}/events") as response:
        assert response.status_code == 200
        assert response.headers["content-type"].startswith("text/event-stream")
        body = "".join(response.iter_text())

    assert "event: progress" in body
    assert "event: done" in body
    detail = client.get(f"/api/runs/{run_id}")
    assert detail.status_code == 200
    return run_id, detail.json()


def test_cv_only_skill_defaults_to_low_confidence(client):
    user = _create_user(client, name="Confidence Check")
    sql = next(skill for skill in user["skills"] if skill["skillName"] == "SQL")
    assert sql["confidence"] == "Low"


def test_assessment_run_requires_confirmation(client):
    payload = {
        "name": "Unconfirmed Student",
        "studyStatus": "studying",
        "currentYear": "Year 3",
        "skills": [{"name": "Python", "level": "Beginner"}],
    }
    user = client.post("/api/users", json=payload).json()
    response = client.post("/api/runs", json={"userId": user["id"]})
    assert response.status_code == 409


def test_full_flow_ranked_jobs_gaps_roadmap_and_marking(client, fake_roadmap_llm):
    user = _create_user(client, name="Full Flow Student")
    run_id, detail = _run_assessment(client, user["id"])

    assert detail["status"] == "completed"
    result = detail["result"]
    assert result["jobCount"] >= 8
    assert result["roleFamily"] == "ai-ml"
    assert result["validator"]["threshold"] == 30

    jobs_response = client.get(f"/api/runs/{run_id}/jobs")
    assert jobs_response.status_code == 200
    jobs = jobs_response.json()["jobs"]
    assert len(jobs) == result["jobCount"]
    # Active postings rank above expired ones; within each group, score is descending.
    active_scores = [
        job["matchScore"] for job in jobs if job["validationStatus"] == "Verified active"
    ]
    expired_scores = [
        job["matchScore"] for job in jobs if job["validationStatus"] != "Verified active"
    ]
    assert active_scores == sorted(active_scores, reverse=True)
    assert expired_scores == sorted(expired_scores, reverse=True)

    target = jobs[0]
    selected = client.post(
        f"/api/users/{user['id']}/target-job", json={"jobId": target["id"]}
    )
    assert selected.status_code == 204

    gaps_response = client.get(f"/api/jobs/{target['id']}/gaps")
    assert gaps_response.status_code == 200, gaps_response.text
    gaps_body = gaps_response.json()
    assert gaps_body["jobId"] == target["id"]
    for gap in gaps_body["gaps"]:
        assert gap["priority"] in {"High", "Medium", "Low"}
        assert gap["demandCitation"]

    actionable = next(gap for gap in gaps_body["gaps"] if gap["gapType"] != "scheduled")
    skill = actionable["skill"]

    draft_response = client.post(
        f"/api/jobs/{target['id']}/roadmap",
        json={"skillName": skill, "hoursPerWeek": 8, "targetDate": "2027-03-01"},
    )
    assert draft_response.status_code == 200, draft_response.text
    draft = draft_response.json()
    assert draft["skill"].lower() == skill.lower()
    assert draft["saved"] is False
    assert 3 <= len(draft["steps"]) <= 10
    assert all(step["estHours"] > 0 for step in draft["steps"])
    assert draft["estimateSource"] in {"llm_estimate", "template_estimate"}

    # Generating a draft must not write the database.
    missing = client.get(f"/api/jobs/{target['id']}/roadmap", params={"skill": skill})
    assert missing.status_code == 200 and missing.json() is None

    saved = client.post(
        f"/api/jobs/{target['id']}/roadmap/save",
        json={"skillName": skill, "draft": draft},
    )
    assert saved.status_code == 201, saved.text
    roadmap_id = saved.json()["roadmapId"]

    # A second save without confirmation must not overwrite.
    conflict = client.post(
        f"/api/jobs/{target['id']}/roadmap/save",
        json={"skillName": skill, "draft": draft},
    )
    assert conflict.status_code == 409
    assert conflict.json()["detail"]["roadmapId"] == roadmap_id

    replaced = client.post(
        f"/api/jobs/{target['id']}/roadmap/save",
        json={"skillName": skill, "draft": draft, "replace": True},
    )
    assert replaced.status_code == 201
    roadmap_id = replaced.json()["roadmapId"]

    roadmap = client.get(f"/api/roadmaps/{roadmap_id}").json()
    assert roadmap["tasks"]
    assert roadmap["summary"]
    assert roadmap["skillName"].lower() == skill.lower()
    assert roadmap["saved"] is True
    first_task = roadmap["tasks"][0]
    assert first_task["links"] or first_task["suggestedSearch"]
    assert first_task["estimateSource"] in {"llm_estimate", "template_estimate"}

    original_hours = roadmap["totalHours"]

    marked = client.patch(
        f"/api/roadmaps/{roadmap_id}/tasks/{first_task['id']}",
        json={"marking": "already_know"},
    )
    assert marked.status_code == 200, marked.text
    marked_body = marked.json()
    assert marked_body["task"]["status"] == "completed_self_reported"
    assert marked_body["totalHours"] <= original_hours
    assert "already_know" in marked_body["changeNote"]

    undone = client.patch(
        f"/api/roadmaps/{roadmap_id}/tasks/{first_task['id']}",
        json={"marking": "need_study", "note": "Changed my mind"},
    )
    assert undone.status_code == 200
    assert undone.json()["task"]["status"] == "not_started"
    assert undone.json()["task"]["note"] == "Changed my mind"

    first = client.post(
        f"/api/roadmaps/{roadmap_id}/tasks/{first_task['id']}/find-more"
    )
    assert first.status_code == 201, first.text
    again = client.post(
        f"/api/roadmaps/{roadmap_id}/tasks/{first_task['id']}/find-more"
    )
    assert again.status_code == 409


def test_reassess_reports_new_postings_field(client):
    user = _create_user(client, name="Reassess Student")
    _run_assessment(client, user["id"])

    reassess_id, detail = _run_assessment(client, user["id"], kind="reassess")
    assert detail["status"] == "completed"
    assert reassess_id
    assert "newPostings" in detail["result"]


def test_data_analyst_role_switches_all_postings(client):
    user = _create_user(client, name="Analyst Student", role_family="data-analyst")
    run_id, detail = _run_assessment(client, user["id"])

    assert detail["result"]["roleFamily"] == "data-analyst"
    jobs = client.get(f"/api/runs/{run_id}/jobs").json()["jobs"]
    assert jobs
    assert all(job["roleFamily"] == "data-analyst" for job in jobs)


def test_open_custom_role_family_and_non_tech_seed(client):
    user = _create_user(
        client,
        name="Marketing Student",
        role_family="marketing",
        target_role="Marketing Intern",
    )
    run_id, detail = _run_assessment(client, user["id"])

    assert detail["status"] == "completed"
    assert detail["result"]["roleFamily"] == "marketing"
    assert detail["result"]["roleLabel"] == "Marketing Intern"
    jobs = client.get(f"/api/runs/{run_id}/jobs").json()["jobs"]
    assert jobs
    assert all(job["roleFamily"] == "marketing" for job in jobs)


def test_run_for_unknown_user_returns_404(client):
    response = client.post("/api/runs", json={"userId": "does-not-exist"})
    assert response.status_code == 404


def test_gaps_require_curriculum_claims_wording(client):
    user = _create_user(client, name="Coverage Wording")
    run_id, _ = _run_assessment(client, user["id"])
    job = client.get(f"/api/runs/{run_id}/jobs").json()["jobs"][0]
    gaps = client.get(f"/api/jobs/{job['id']}/gaps").json()

    for gap in gaps["gaps"]:
        if gap["coverage"] == "Not found in the provided curriculum":
            assert "not found in this upload" in gap["coverageReason"].lower()


def test_unknown_roadmap_returns_404(client):
    assert client.get("/api/roadmaps/nope").status_code == 404
    assert client.patch(
        "/api/roadmaps/nope/tasks/nope", json={"marking": "already_know"}
    ).status_code == 404
