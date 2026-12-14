from app.core.config import get_settings
from app.db.base import SessionLocal
from app.db.models import AnalysisRun, JobListing, JobMatch, Roadmap, RoadmapTask
from app.services.assessment import _prune_stale_jobs


def test_account_library_survives_login_and_is_private(client, monkeypatch):
    monkeypatch.setattr(get_settings(), "auth_enabled", True)
    guest = client.post("/api/users", json={"name": "Guest"}).json()
    credentials = {"email": "Owner@example.org", "password": "test-password-123"}
    headers = {"Authorization": f"Bearer {guest['accessToken']}"}
    response = client.post("/api/auth/register", json=credentials, headers=headers)
    assert response.status_code == 201
    assert response.json()["id"] == guest["id"]
    owner = guest["id"]
    headers = {"Authorization": "Bearer " + response.json()["accessToken"]}
    with SessionLocal() as db:
        run = AnalysisRun(user_id=owner, status="completed")
        db.add(run)
        db.flush()
        job = JobListing(run_id=run.id, company="Company", title="Analyst", role_family="data",
                         original_url="https://example.org/job")
        db.add(job)
        db.flush()
        db.add(JobMatch(user_id=owner, job_id=job.id))
        db.commit()
        job_id, run_id = job.id, run.id

    bookmark = f"/api/users/{owner}/saved-jobs/{job_id}"
    library = f"/api/users/{owner}/library"
    assert client.put(bookmark, headers=headers).status_code == 204
    assert client.put(bookmark, headers=headers).status_code == 204
    with SessionLocal() as db:
        assert _prune_stale_jobs(db, owner, "later-run") == 0
        plan = Roadmap(user_id=owner, job_id=job_id, skill_name="SQL")
        db.add(plan)
        db.commit()
        plan_id = plan.id
        task = RoadmapTask(roadmap_id=plan_id, phase="Learn", title="Practice SQL")
        db.add(task)
        db.commit()
        task_id = task.id
    task_url = f"/api/roadmaps/{plan_id}/tasks/{task_id}"
    assert client.patch(task_url, json={"marking": "already_know"}, headers=headers).status_code == 200
    assert client.post("/api/auth/logout", headers=headers).status_code == 204
    assert client.get(library, headers=headers).status_code == 401
    assert client.post("/api/auth/login", json={**credentials, "password": "wrong-password"}).status_code == 401
    session = client.post("/api/auth/login", json={**credentials, "email": credentials["email"].lower()}).json()
    headers = {"Authorization": "Bearer " + session["accessToken"]}
    restored = client.get(f"/api/roadmaps/{plan_id}", headers=headers).json()
    assert restored["tasks"][0]["status"] == "completed_self_reported"
    saved = client.get(library, headers=headers).json()
    assert [j["id"] for j in saved["jobs"]] == [job_id]
    assert [r["id"] for r in saved["roadmaps"]] == [plan_id]
    second = client.post("/api/auth/register", json={**credentials, "email": "other@example.org"}).json()
    other = {"Authorization": "Bearer " + second["accessToken"]}
    for path in (library, f"/api/jobs/{job_id}", f"/api/jobs?runId={run_id}", f"/api/roadmaps/{plan_id}"):
        assert client.get(path, headers=other).status_code == 403
    assert client.delete(bookmark, headers=other).status_code == 403
    assert client.delete(bookmark, headers=headers).status_code == 204
    assert client.get(library, headers=headers).json()["jobs"] == []

    # Saved roadmap deletion returns 204 and removes it from library.
    assert client.delete(f"/api/users/{owner}/roadmaps/{plan_id}", headers=headers).status_code == 204
    assert client.get(library, headers=headers).json()["roadmaps"] == []
    # Completed AnalysisRun appears in library history.
    history = client.get(library, headers=headers).json()["history"]
    assert any(item["id"] == run_id and item["kind"] == "assessment" for item in history)


def test_seed_demo_blocked_in_production(client, monkeypatch):
    settings = get_settings()
    monkeypatch.setattr(settings, "auth_enabled", True)
    user = client.post("/api/users", json={"name": "ProdCheck"}).json()
    headers = {"Authorization": f"Bearer {user['accessToken']}"}

    monkeypatch.setattr(settings, "environment", "production")
    resp = client.post(f"/api/users/{user['id']}/seed-demo", headers=headers)
    assert resp.status_code == 404
