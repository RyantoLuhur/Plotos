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
