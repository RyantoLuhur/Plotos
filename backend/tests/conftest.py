import os
import tempfile
from pathlib import Path

_TMP_DIR = Path(tempfile.mkdtemp(prefix="plotos-test-"))
os.environ["PLOTOS_DATABASE_URL"] = f"sqlite:///{(_TMP_DIR / 'test.db').as_posix()}"
os.environ["PLOTOS_RUNTIME_DATA_DIR"] = str(_TMP_DIR / "runtime")
os.environ["PLOTOS_PIPELINE_STAGE_DELAY"] = "0"
os.environ["PLOTOS_ALLOW_DEMO_FIXTURE"] = "true"
os.environ["PLOTOS_SERPAPI_API_KEY"] = ""
os.environ["PLOTOS_SEARCH_API_KEY"] = ""
os.environ["PLOTOS_LINK_SEARCH_API_KEY"] = ""
os.environ["PLOTOS_LLM_PROVIDER"] = "none"
os.environ["PLOTOS_LLM_API_KEY"] = ""

os.environ["PLOTOS_AUTH_ENABLED"] = "false"

import pytest  # noqa: E402
from fastapi.testclient import TestClient  # noqa: E402

from app.main import app  # noqa: E402


@pytest.fixture(scope="session")
def client() -> TestClient:
    with TestClient(app) as test_client:
        yield test_client


@pytest.fixture
def fake_roadmap_llm(monkeypatch):
    """Patch the roadmap Coach with a deterministic, schema-valid fake.

    The roadmap is LLM-only by design, so tests that exercise the API need a
    stub. The fake reads the selected skill and level gap from the prompt and
    returns the exact step count the validator expects.
    """
    import json

    from app.agents.schemas import SkillRoadmapOutput, SkillRoadmapStepOutput
    from app.services import skill_roadmap
    from app.services.roadmap_validation import _expected_step_count

    def _fake(**kwargs):
        if kwargs.get("schema") is not SkillRoadmapOutput:
            return None
        prompt = json.loads(kwargs.get("user_prompt") or "{}")
        selected = prompt.get("selectedSkill") or {}
        skill = str(selected.get("skill") or "Selected Skill")
        min_steps, max_steps = _expected_step_count(
            {
                "current_level": selected.get("currentLevel"),
                "target_level": selected.get("targetLevel"),
            }
        )
        count = max(min_steps, min(max_steps, 6))
        hours = round(15.0 / count, 1)
        steps = []
        for index in range(1, count + 1):
            capstone = index == count
            steps.append(
                SkillRoadmapStepOutput(
                    title=(
                        f"Publish proof of {skill}"
                        if capstone
                        else f"{skill} topic {index}"
                    ),
                    tag="Prove" if capstone else ("Build" if index % 2 == 0 else "Learn"),
                    topic=f"Applied {skill} topic {index}",
                    exercise=f"Practice exercise {index} for {skill}",
                    milestone=(
                        f"Publish proof of {skill}"
                        if capstone
                        else f"Milestone {index}"
                    ),
                    advice=f"Unique advice for {skill} step {index}.",
                    est_hours=hours,
                    is_capstone=capstone,
                )
            )
        return SkillRoadmapOutput(
            skill=skill,
            overview=f"A focused plan for {skill}.",
            steps=steps,
        )

    monkeypatch.setattr(skill_roadmap, "llm_available", lambda: True)
    monkeypatch.setattr(skill_roadmap, "run_structured_agent", _fake)
    return _fake
