from unittest.mock import AsyncMock, patch

from app.services.search import DiscoveryResult


def test_raw_job_search_is_public_and_unscored(client):
    mocked = DiscoveryResult(
        postings=[
            {
                "id": "job-1",
                "title": "Junior AI Engineer",
                "company": "Acme Labs",
                "location": "Kuala Lumpur",
                "source": "Google Jobs",
                "original_url": "https://example.com/jobs/1",
                "description": "Build Python services.",
                "salary_range": "RM5,000 - RM7,000",
                "work_mode": "Hybrid",
            }
        ],
        provider="Deep Search (SerpApi)",
        by_fixture=False,
        searched_at="2026-12-14",
        cached=True,
        location="Malaysia",
    )

    with patch(
        "app.services.search.discover_postings", new=AsyncMock(return_value=mocked)
    ) as mock_discover:
        resp = client.post(
            "/api/jobs/search-raw",
            json={"query": "AI Engineer", "location": "Malaysia", "searchMode": "freelance"},
        )

    assert resp.status_code == 200
    body = resp.json()
    assert body["query"] == "AI Engineer"
    assert body["location"] == "Malaysia"
    assert body["searchMode"] == "freelance"
    assert body["cached"] is True
    assert body["totalFound"] == 1
    assert len(body["jobs"]) == 1

    job = body["jobs"][0]
    assert job["title"] == "Junior AI Engineer"
    assert job["company"] == "Acme Labs"
    assert "matchScore" not in job
    assert "matchedSkills" not in job
    assert "missingSkills" not in job
    assert "unconfirmedSkills" not in job

    mock_discover.assert_awaited_once_with(
        role_family="AI Engineer",
        location="Malaysia",
        query_label="AI Engineer",
        search_mode="freelance",
    )


def test_raw_job_search_rejects_blank_query(client):
    resp = client.post(
        "/api/jobs/search-raw",
        json={"query": "   ", "location": "Worldwide"},
    )
    assert resp.status_code == 422
