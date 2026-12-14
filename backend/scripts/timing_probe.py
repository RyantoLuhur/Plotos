"""Measure where one assessment search + roadmap generation spends its time.

The probe starts an isolated backend (temporary SQLite DB and runtime directory),
runs the real HTTP flow, and parses the ``TIMING ...`` lines the server writes.

A cold pass deletes the local caches first and reports exactly what it removed.
A warm pass keeps them. Nothing touches the developer's real database.

Usage (from backend/):
    python -m scripts.timing_probe --confirm
    python -m scripts.timing_probe --role "AI Engineer" --location "America" --confirm
    python -m scripts.timing_probe --cold 3 --warm 1 --confirm

Without ``--confirm`` the script only prints the plan and exits, so a paid run
always needs an explicit decision.
"""

from __future__ import annotations

import argparse
import json
import os
import re
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Any

import httpx

BACKEND_DIR = Path(__file__).resolve().parents[1]
PYTHON = BACKEND_DIR / ".venv" / "Scripts" / "python.exe"
if not PYTHON.exists():
    PYTHON = Path(sys.executable)

TIMING_RE = re.compile(
    r"TIMING (?P<label>\S+) (?P<seconds>\d+\.\d+)(?: (?P<meta>\{.*\}))?"
)

# Local cache paths, relative to the isolated runtime dir. The probe prints the
# exact paths and row counts it removes so the cold run is reproducible.
RUNTIME_CACHE_DIRS = ("search", "links", "explore")
RUNTIME_CACHE_FILES = ("last_search_run.json",)
DB_CACHE_TABLES = ("serpapi_cache", "requirement_extraction_cache", "skill_alias")

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")


def log(message: str) -> None:
    print(message, flush=True)


def free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def start_server(port: int, env: dict[str, str], log_path: Path) -> subprocess.Popen:
    handle = log_path.open("w", encoding="utf-8", errors="replace")
    process = subprocess.Popen(
        [
            str(PYTHON),
            "-m",
            "uvicorn",
            "app.main:app",
            "--host",
            "127.0.0.1",
            "--port",
            str(port),
        ],
        cwd=str(BACKEND_DIR),
        env=env,
        stdout=handle,
        stderr=subprocess.STDOUT,
    )
    process._probe_log_handle = handle  # type: ignore[attr-defined]
    return process


def wait_health(base_url: str, timeout: float = 90.0) -> None:
    deadline = time.time() + timeout
    last_error = ""
    while time.time() < deadline:
        try:
            response = httpx.get(f"{base_url}/api/health", timeout=5.0)
            if response.status_code == 200:
                return
            last_error = f"status {response.status_code}"
        except Exception as exc:  # noqa: BLE001
            last_error = str(exc)
        time.sleep(1)
    raise TimeoutError(f"backend did not become healthy: {last_error}")


def preflight() -> None:
    """Fail before spending credits when the real providers are not configured."""
    from app.core.config import get_settings

    settings = get_settings()
    missing: list[str] = []
    if not settings.serpapi_api_key:
        missing.append("PLOTOS_SERPAPI_API_KEY")
    if (settings.llm_provider or "").strip().lower() in {"", "none", "off", "disabled"}:
        missing.append("PLOTOS_LLM_PROVIDER")
    if not settings.llm_api_key and (settings.llm_provider or "").lower() != "ollama":
        missing.append("PLOTOS_LLM_API_KEY")
    if missing:
        raise SystemExit(
            "Refusing to run a paid probe; configure first: " + ", ".join(missing)
        )


def clear_caches(db_path: Path, runtime_dir: Path) -> list[str]:
    """Reset local caches and report every file/tree/table removed."""
    removed: list[str] = []
    for name in RUNTIME_CACHE_DIRS:
        path = runtime_dir / name
        if path.exists():
            files = sum(1 for item in path.rglob("*") if item.is_file())
            for item in sorted(path.rglob("*"), reverse=True):
                try:
                    item.unlink() if item.is_file() else item.rmdir()
                except OSError:
                    pass
            try:
                path.rmdir()
            except OSError:
                pass
            removed.append(f"{path} ({files} files)")
    for name in RUNTIME_CACHE_FILES:
        path = runtime_dir / name
        if path.exists():
            try:
                size = path.stat().st_size
                path.unlink()
                removed.append(f"{path} ({size} bytes)")
            except OSError:
                pass

    if db_path.exists():
        try:
            connection = sqlite3.connect(db_path)
            try:
                cur = connection.cursor()
                for table in DB_CACHE_TABLES:
                    try:
                        count = cur.execute(f"select count(*) from {table}").fetchone()[0]
                        cur.execute(f"delete from {table}")
                        removed.append(f"table {table} ({count} rows)")
                    except sqlite3.OperationalError:
                        continue
                connection.commit()
            finally:
                connection.close()
        except sqlite3.Error as exc:
            removed.append(f"db cleanup skipped: {exc}")
    return removed


def parse_timing(text: str) -> list[dict[str, Any]]:
    rows: list[dict[str, Any]] = []
    for line in text.splitlines():
        match = TIMING_RE.search(line)
        if not match:
            continue
        meta: dict[str, Any] = {}
        if match.group("meta"):
            try:
                meta = json.loads(match.group("meta"))
            except json.JSONDecodeError:
                meta = {}
        rows.append(
            {
                "label": match.group("label"),
                "seconds": float(match.group("seconds")),
                "meta": meta,
            }
        )
    return rows


def read_new_log(log_path: Path, offset: int) -> tuple[str, int]:
    if not log_path.exists():
        return "", offset
    with log_path.open("rb") as handle:
        handle.seek(offset)
        data = handle.read()
        return data.decode("utf-8", errors="replace"), handle.tell()


def phase_for(label: str) -> str:
    if label.startswith("search.") or label.startswith("serpapi."):
        return "search"
    if label.startswith("llm.extract") or label.startswith("llm.normalize"):
        return "extraction"
    if label.startswith("roadmap."):
        return "roadmap"
    return "other"


def summarise(rows: list[dict[str, Any]]) -> dict[str, dict[str, Any]]:
    summary: dict[str, dict[str, Any]] = {}
    for row in rows:
        entry = summary.setdefault(
            row["label"],
            {"count": 0, "total": 0.0, "max": 0.0, "phase": phase_for(row["label"])},
        )
        entry["count"] += 1
        entry["total"] += row["seconds"]
        entry["max"] = max(entry["max"], row["seconds"])
    return summary


def print_table(summary: dict[str, dict[str, Any]], title: str) -> None:
    log(f"\n{title}")
    log(f"{'label':<44}{'calls':>6}{'total s':>10}{'avg s':>9}{'max s':>9}  phase")
    for label, entry in sorted(
        summary.items(), key=lambda pair: pair[1]["total"], reverse=True
    ):
        avg = entry["total"] / entry["count"] if entry["count"] else 0.0
        log(
            f"{label:<44}{entry['count']:>6}{entry['total']:>10.2f}"
            f"{avg:>9.2f}{entry['max']:>9.2f}  {entry['phase']}"
        )


class Probe:
    def __init__(self, base_url: str, db_path: Path, runtime_dir: Path, log_path: Path):
        self.client = httpx.Client(base_url=base_url, timeout=900.0)
        self.db_path = db_path
        self.runtime_dir = runtime_dir
        self.log_path = log_path
        self.log_offset = log_path.stat().st_size if log_path.exists() else 0

    def create_user(self, role: str, location: str) -> tuple[str, dict[str, str], str]:
        payload = {
            "name": f"Timing Probe {int(time.time())}",
            "education": "BEng Artificial Intelligence",
            "studyStatus": "studying",
            "currentYear": "Year 3",
            "targetRole": role,
            "locationPreference": location,
            "roleFamily": "ai-ml",
            "skills": [
                {"name": "Python", "level": "Intermediate", "confirmed": True},
                {"name": "SQL", "level": "Beginner", "confirmed": True},
            ],
            "courses": [
                {"name": "Machine Learning", "year": "Year 3"},
                {"name": "Data Structures", "year": "Year 2"},
            ],
        }
        response = self.client.post("/api/users", json=payload)
        response.raise_for_status()
        body = response.json()
        user_id = body["id"]
        headers = {"Authorization": f"Bearer {body['accessToken']}"}
        self.client.headers.update(headers)
        self.client.post(
            f"/api/users/{user_id}/confirm",
            json={"profile": True, "curriculum": True},
        ).raise_for_status()
        return user_id, headers, body.get("roleFamily") or "ai-ml"

    def wait_run(self, run_id: str, timeout: float = 900.0) -> dict[str, Any]:
        deadline = time.time() + timeout
        while time.time() < deadline:
            response = self.client.get(f"/api/runs/{run_id}")
            response.raise_for_status()
            detail = response.json()
            if detail.get("status") in {"completed", "failed"}:
                return detail
            time.sleep(2)
        raise TimeoutError(f"run {run_id} did not finish within {timeout}s")

    def run_flow(
        self, role: str, location: str, label: str, cold: bool
    ) -> dict[str, Any]:
        if cold:
            removed = clear_caches(self.db_path, self.runtime_dir)
            log(f"[{label}] cold reset:")
            for item in removed:
                log(f"  removed {item}")
            if not removed:
                log("  nothing was cached yet")
        else:
            log(f"[{label}] warm run (cache kept)")

        start_offset = self.log_offset
        user_id, _headers, role_family = self.create_user(role, location)

        assessment_start = time.perf_counter()
        run = self.client.post(
            "/api/runs",
            json={
                "userId": user_id,
                "kind": "full_assessment",
                "searchMode": "standard",
                "roleFamily": role_family,
                "targetRole": role,
                "locationPreference": location,
            },
        )
        run.raise_for_status()
        detail = self.wait_run(run.json()["id"])
        assessment_seconds = time.perf_counter() - assessment_start
        if detail.get("status") != "completed":
            raise RuntimeError(
                f"assessment failed: {detail.get('error') or detail.get('status')}"
            )

        jobs = self.client.get(f"/api/runs/{detail['id']}/jobs").json().get("jobs", [])
        if not jobs:
            raise RuntimeError("assessment returned no jobs")
        # The list endpoint omits requirements, so count them from the detail
        # endpoint. These are DB reads; they spend no SerpApi or LLM credits.
        requirement_count = 0
        for job in jobs:
            job_detail = self.client.get(f"/api/jobs/{job['id']}").json()
            requirement_count += len(job_detail.get("requirements") or [])
        validation: dict[str, int] = {}
        for job in jobs:
            key = str(job.get("validationStatus") or "missing")
            validation[key] = validation.get(key, 0) + 1
        target = jobs[0]
        gaps = self.client.get(f"/api/jobs/{target['id']}/gaps").json()
        actionable = [
            gap for gap in gaps.get("gaps", []) if gap.get("gapType") != "scheduled"
        ]
        if not actionable:
            raise RuntimeError("no actionable gap for roadmap generation")

        roadmap_start = time.perf_counter()
        draft: dict[str, Any] | None = None
        last_error: Any = None
        for gap in actionable[:3]:
            response = self.client.post(
                f"/api/jobs/{target['id']}/roadmap",
                json={
                    "skillName": gap["skill"],
                    "hoursPerWeek": 8,
                    "targetDate": "2027-03-01",
                },
            )
            body = response.json()
            if response.status_code == 200 and isinstance(body, dict) and body.get("steps"):
                draft = body
                break
            last_error = body
        roadmap_seconds = time.perf_counter() - roadmap_start
        if draft is None:
            raise RuntimeError(f"roadmap generation failed: {last_error}")

        text, self.log_offset = read_new_log(self.log_path, start_offset)
        rows = parse_timing(text)
        summary = summarise(rows)
        log(
            f"[{label}] wall: assessment={assessment_seconds:.2f}s "
            f"roadmap={roadmap_seconds:.2f}s | jobs={len(jobs)} "
            f"steps={len(draft.get('steps') or [])} "
            f"requirements={requirement_count} validation={validation}"
        )
        print_table(summary, f"[{label}] timing by label")
        return {
            "label": label,
            "cold": cold,
            "assessmentSeconds": round(assessment_seconds, 2),
            "roadmapSeconds": round(roadmap_seconds, 2),
            "jobs": len(jobs),
            "steps": len(draft.get("steps") or []),
            "requirements": requirement_count,
            "validation": validation,
            "timing": rows,
            "summary": summary,
        }

    def close(self) -> None:
        self.client.close()


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--role", default="AI Engineer")
    parser.add_argument("--location", default="America")
    parser.add_argument("--cold", type=int, default=3)
    parser.add_argument("--warm", type=int, default=1)
    parser.add_argument("--confirm", action="store_true")
    parser.add_argument(
        "--out", default=str(BACKEND_DIR / "timing_probe_results.json")
    )
    args = parser.parse_args()

    if not args.confirm:
        log("Plan only; nothing was executed and no credits were spent.")
        log(f"  role={args.role!r} location={args.location!r}")
        log(f"  cold runs={args.cold}, warm runs={args.warm}")
        log(
            "  Each cold run clears: runtime/search, runtime/links, runtime/explore, "
            "last_search_run.json, and DB tables "
            + ", ".join(DB_CACHE_TABLES)
        )
        log("Re-run with --confirm after approving the estimated cost.")
        return

    preflight()

    work_dir = Path(tempfile.mkdtemp(prefix="plotos-timing-probe-"))
    db_path = work_dir / "probe.db"
    runtime_dir = work_dir / "runtime"
    runtime_dir.mkdir(parents=True, exist_ok=True)
    log_path = work_dir / "server.log"
    port = free_port()
    base_url = f"http://127.0.0.1:{port}"

    env = os.environ.copy()
    env.update(
        {
            "PLOTOS_DATABASE_URL": f"sqlite:///{db_path.as_posix()}",
            "PLOTOS_RUNTIME_DATA_DIR": str(runtime_dir),
            "PLOTOS_ENVIRONMENT": "development",
            "PLOTOS_AUTH_ENABLED": "true",
            "PLOTOS_PIPELINE_STAGE_DELAY": "0",
            # Measure the real duration instead of a truncated one. This is a
            # runtime setting only; production keeps its configured deadline.
            "PLOTOS_SEARCH_SOFT_DEADLINE_SECONDS": "0",
            "PYTHONIOENCODING": "utf-8",
        }
    )

    log(f"work dir : {work_dir}")
    log(f"backend  : {base_url}")
    process = start_server(port, env, log_path)
    results: dict[str, Any] = {
        "config": {
            "role": args.role,
            "location": args.location,
            "cold": args.cold,
            "warm": args.warm,
            "workDir": str(work_dir),
        },
        "runs": [],
    }
    try:
        wait_health(base_url)
        log("health: ok")
        probe = Probe(base_url, db_path, runtime_dir, log_path)
        try:
            for index in range(args.cold):
                results["runs"].append(
                    probe.run_flow(
                        args.role,
                        args.location,
                        f"cold-{index + 1}",
                        cold=True,
                    )
                )
            for index in range(args.warm):
                results["runs"].append(
                    probe.run_flow(
                        args.role,
                        args.location,
                        f"warm-{index + 1}",
                        cold=False,
                    )
                )
        finally:
            probe.close()

        aggregate: dict[str, dict[str, Any]] = {}
        for run in results["runs"]:
            for label, entry in run["summary"].items():
                bucket = aggregate.setdefault(
                    label,
                    {"count": 0, "total": 0.0, "max": 0.0, "phase": entry["phase"]},
                )
                bucket["count"] += entry["count"]
                bucket["total"] += entry["total"]
                bucket["max"] = max(bucket["max"], entry["max"])
        results["aggregate"] = aggregate
        print_table(aggregate, "ALL RUNS: timing by label (sorted by total)")

        out_path = Path(args.out)
        out_path.write_text(json.dumps(results, indent=2), encoding="utf-8")
        log(f"\nwrote results: {out_path}")
        log(f"server log : {log_path}")
    finally:
        process.terminate()
        try:
            process.wait(timeout=15)
        except subprocess.TimeoutExpired:
            process.kill()
        handle = getattr(process, "_probe_log_handle", None)
        if handle is not None:
            handle.close()


if __name__ == "__main__":
    main()
