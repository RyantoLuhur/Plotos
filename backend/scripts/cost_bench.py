"""Live cost benchmark for Plotos.

Starts an isolated backend process (fresh SQLite DB + fresh runtime dir), then
measures real API usage for the two main product flows:

1. Assessment: upload CV + curriculum -> create user -> confirm -> full
   assessment -> ranked jobs -> gaps -> roadmap (draft + save).
2. Explore: one Career Deep Dive run for a fixed role/location.

Each flow is measured twice: once with a cold cache and once with a warm cache
(same process, same DB, same runtime dir). Cost is measured as the delta of the
process-wide counters exposed by ``GET /api/cost`` before and after each phase.

Usage:
    python scripts/cost_bench.py [--out PATH]

The script never touches the developer's real DB or runtime directory.
"""

from __future__ import annotations

import argparse
import json
import os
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
REPO_DIR = BACKEND_DIR.parent
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.services.roadmap_validation import _is_generic_skill  # noqa: E402
PYTHON = BACKEND_DIR / ".venv" / "Scripts" / "python.exe"
if not PYTHON.exists():
    PYTHON = Path(sys.executable)

CV_PATH = REPO_DIR / "Tes_CV.pdf"
CURRICULUM_PATH = REPO_DIR / "Bachelor of Engineering in Artificial Intelligence (Honours).pdf"

EXPLORE_QUERY = "AI Engineer"
EXPLORE_LOCATION = "Worldwide"
EXPLORE_SPECIALIZATION = "AI Engineer"

# Rates mirror app/core/config.py defaults so the report is reproducible.
RATE_SEARCH_CALL_USD = 0.008
RATE_LLM_INPUT_PER_1K_USD = 0.0003
RATE_LLM_OUTPUT_PER_1K_USD = 0.0012
USD_TO_RM = 4.70

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")


def log(message: str) -> None:
    print(message, flush=True)


def free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def counters_cost(counters: dict[str, int]) -> dict[str, float]:
    search = counters.get("searchCalls", 0) * RATE_SEARCH_CALL_USD
    links = counters.get("googleCalls", 0) * 0.005 + counters.get(
        "webSearchCalls", 0
    ) * RATE_SEARCH_CALL_USD
    model = (
        counters.get("modelInputTokens", 0) / 1000 * RATE_LLM_INPUT_PER_1K_USD
        + counters.get("modelOutputTokens", 0) / 1000 * RATE_LLM_OUTPUT_PER_1K_USD
    )
    total = search + links + model
    return {
        "searchUsd": round(search, 6),
        "linkUsd": round(links, 6),
        "modelUsd": round(model, 6),
        "totalUsd": round(total, 6),
        "totalRm": round(total * USD_TO_RM, 4),
    }


def delta(before: dict[str, int], after: dict[str, int]) -> dict[str, int]:
    keys = (
        "searchCalls",
        "youtubeCalls",
        "googleCalls",
        "webSearchCalls",
        "modelCalls",
        "modelInputTokens",
        "modelOutputTokens",
    )
    return {key: int(after.get(key, 0)) - int(before.get(key, 0)) for key in keys}


class Bench:
    def __init__(self, base_url: str, db_path: Path, runtime_dir: Path) -> None:
        self.client = httpx.Client(base_url=base_url, timeout=180.0)
        self.db_path = db_path
        self.runtime_dir = runtime_dir
        self.phases: dict[str, list[dict[str, Any]]] = {}

    # ---------------------------------------------------------------- helpers
    def cost(self) -> dict[str, int]:
        response = self.client.get("/api/cost")
        response.raise_for_status()
        return response.json()

    def measure(self, pass_name: str, phase: str, fn):
        start = time.perf_counter()
        before = self.cost()
        result = fn()
        after = self.cost()
        elapsed = round(time.perf_counter() - start, 2)
        diff = delta(before, after)
        entry = {
            "phase": phase,
            "seconds": elapsed,
            "counters": diff,
            "cost": counters_cost(diff),
        }
        self.phases.setdefault(pass_name, []).append(entry)
        log(
            f"  [{phase}] {elapsed:6.1f}s  "
            f"llm={diff['modelCalls']}  "
            f"tok={diff['modelInputTokens']}/{diff['modelOutputTokens']}  "
            f"search={diff['searchCalls']}  "
            f"${entry['cost']['totalUsd']:.4f} (RM {entry['cost']['totalRm']:.4f})"
        )
        return result

    def db_snapshot(self) -> dict[str, Any]:
        snapshot: dict[str, Any] = {}
        if not self.db_path.exists():
            return snapshot
        try:
            connection = sqlite3.connect(f"file:{self.db_path}?mode=ro", uri=True)
            try:
                cur = connection.cursor()

                def scalar(sql: str, default: int = 0) -> int:
                    row = cur.execute(sql).fetchone()
                    return int(row[0]) if row and row[0] is not None else default

                snapshot["ledgerRows"] = scalar(
                    "select count(*) from serpapi_credit_ledger"
                )
                snapshot["paidCredits"] = scalar(
                    "select coalesce(sum(credits),0) from serpapi_credit_ledger "
                    "where cache_hit = 0"
                )
                snapshot["ledgerCacheHits"] = scalar(
                    "select count(*) from serpapi_credit_ledger where cache_hit = 1"
                )
                snapshot["serpApiCacheRows"] = scalar(
                    "select count(*) from serpapi_cache"
                )
                snapshot["requirementCacheRows"] = scalar(
                    "select count(*) from requirement_extraction_cache"
                )
                snapshot["engines"] = [
                    {
                        "engine": row[0],
                        "calls": int(row[1]),
                        "credits": int(row[2] or 0),
                        "avgMs": int(row[3] or 0),
                    }
                    for row in cur.execute(
                        "select engine, count(*), coalesce(sum(credits),0), "
                        "avg(latency_ms) from serpapi_credit_ledger group by engine "
                        "order by count(*) desc"
                    ).fetchall()
                ]
            finally:
                connection.close()
        except Exception as exc:  # noqa: BLE001 - best effort telemetry
            snapshot["error"] = str(exc)
        return snapshot

    def explore_cache_snapshot(self) -> dict[str, Any]:
        root = self.runtime_dir / "explore"
        snapshot: dict[str, Any] = {"totalFiles": 0, "totalBytes": 0, "dirs": {}}
        if not root.exists():
            return snapshot
        for path in root.rglob("*"):
            if path.is_file():
                snapshot["totalFiles"] += 1
                try:
                    snapshot["totalBytes"] += path.stat().st_size
                except OSError:
                    pass
                relative = path.relative_to(root)
                bucket = relative.parts[0] if len(relative.parts) > 1 else "root"
                dirs = snapshot["dirs"].setdefault(bucket, {"files": 0, "bytes": 0})
                dirs["files"] += 1
                try:
                    dirs["bytes"] += path.stat().st_size
                except OSError:
                    pass
        return snapshot

    # ------------------------------------------------------------- flows
    def upload_inputs(self) -> tuple[dict[str, Any], list[dict[str, Any]]]:
        with CV_PATH.open("rb") as handle:
            cv_response = self.client.post(
                "/api/uploads/cv",
                files={"file": (CV_PATH.name, handle, "application/pdf")},
            )
        cv_response.raise_for_status()
        cv_body = cv_response.json()

        with CURRICULUM_PATH.open("rb") as handle:
            curriculum_response = self.client.post(
                "/api/uploads/curriculum",
                files={"file": (CURRICULUM_PATH.name, handle, "application/pdf")},
            )
        curriculum_response.raise_for_status()
        courses = curriculum_response.json()["courses"]
        log(
            f"  uploads: cv name={cv_body.get('name')!r} "
            f"skills={len(cv_body.get('skills', []))} courses={len(courses)}"
        )
        return cv_body, courses

    def create_user(
        self, cv_body: dict[str, Any], courses: list[dict[str, Any]], suffix: str
    ) -> tuple[str, dict[str, str]]:
        skills = []
        for skill in cv_body.get("skills", []):
            skills.append(
                {
                    "name": skill.get("name"),
                    "level": skill.get("level") or "Beginner",
                    "evidenceType": skill.get("evidenceType") or "CV mention",
                    "confidence": skill.get("confidence"),
                    "confirmed": True,
                    "evidenceNote": skill.get("evidenceNote") or "",
                }
            )
        if not skills:
            skills = [
                {
                    "name": "Python",
                    "level": "Intermediate",
                    "evidenceType": "Project evidence",
                    "confidence": "High",
                    "confirmed": True,
                }
            ]

        # The upload response returns ExtractedEntry items; UserCreate expects
        # ProjectIn/CourseIn shapes, so map them explicitly.
        projects = []
        for project in cv_body.get("projects") or []:
            name = project.get("title") or project.get("name")
            if not name:
                continue
            projects.append(
                {
                    "name": name,
                    "description": project.get("detail") or project.get("subtitle") or "",
                }
            )

        valid_years = {f"Year {index}" for index in range(1, 9)}
        course_payload = []
        for course in courses:
            name = course.get("courseName") or course.get("name")
            if not name:
                continue
            year = course.get("year")
            if year not in valid_years:
                year = "Year 3"
            course_payload.append(
                {
                    "name": name,
                    "year": year,
                    "sourcePage": course.get("sourcePage"),
                }
            )

        education = cv_body.get("education")
        if isinstance(education, list):
            education = education[0].get("title") if education else None
        if not education:
            education = "BEng Artificial Intelligence"

        payload = {
            "name": (cv_body.get("name") or "Benchmark Student") + suffix,
            "education": education,
            "studyStatus": "studying",
            "currentYear": "Year 3",
            "targetRole": "AI Engineer",
            "roleFamily": "ai-ml",
            "locationPreference": EXPLORE_LOCATION,
            "skills": skills,
            "projects": projects,
            "courses": course_payload,
        }
        response = self.client.post("/api/users", json=payload)
        response.raise_for_status()
        body = response.json()
        user_id = body["id"]
        headers = {"Authorization": f"Bearer {body['accessToken']}"}
        log(f"  user: {user_id}")
        return user_id, headers

    def wait_run(self, run_id: str, timeout: float = 900.0) -> dict[str, Any]:
        deadline = time.time() + timeout
        detail: dict[str, Any] = {}
        while time.time() < deadline:
            response = self.client.get(f"/api/runs/{run_id}")
            response.raise_for_status()
            detail = response.json()
            if detail.get("status") in {"completed", "failed"}:
                return detail
            time.sleep(3)
        raise TimeoutError(f"run {run_id} did not finish within {timeout}s")

    def assessment_flow(
        self,
        pass_name: str,
        user_id: str,
        headers: dict[str, str],
        skip_upload: bool,
        gap_start: int = 0,
    ) -> dict[str, Any]:
        log(f"[{pass_name}] assessment")
        cv_body: dict[str, Any] = {}
        courses: list[dict[str, Any]] = []
        if not skip_upload:
            cv_body, courses = self.measure(
                pass_name, "upload CV + curriculum", self.upload_inputs
            )

        self.client.headers.update(headers)

        detail = self.measure(
            pass_name,
            "full assessment run",
            lambda: self.wait_run(
                self.client.post(
                    "/api/runs",
                    json={"userId": user_id, "kind": "full_assessment"},
                ).json()["id"]
            ),
        )
        if detail.get("status") != "completed":
            raise RuntimeError(
                f"assessment failed: {detail.get('error') or detail.get('status')}"
            )

        jobs_body = self.measure(
            pass_name,
            "ranked jobs",
            lambda: self.client.get(f"/api/runs/{detail['id']}/jobs").json(),
        )
        jobs = jobs_body.get("jobs", [])
        if not jobs:
            raise RuntimeError("assessment returned no jobs; cannot continue benchmark")
        log(f"  jobs: {len(jobs)} | top={jobs[0]['title']!r} {jobs[0]['matchScore']}")

        # The top match can expose only broad terms (e.g. "Communication"),
        # which the roadmap API rejects by design. Try a few top jobs and take
        # the first one that has a concrete, actionable gap.
        def choose_target() -> tuple[dict[str, Any], dict[str, Any], list[dict[str, Any]]]:
            fallback: tuple[dict[str, Any], dict[str, Any], list[dict[str, Any]]] | None = None
            for candidate in jobs[:12]:
                body = self.client.get(f"/api/jobs/{candidate['id']}/gaps").json()
                concrete = [
                    gap
                    for gap in body.get("gaps", [])
                    if gap.get("gapType") != "scheduled"
                    and not _is_generic_skill(str(gap.get("skill") or ""))
                ]
                if len(concrete) >= 2:
                    return candidate, body, concrete
                if concrete and fallback is None:
                    fallback = (candidate, body, concrete)
            if fallback is not None:
                return fallback
            raise RuntimeError("no job exposed a concrete gap for the roadmap benchmark")

        target, gaps_body, actionable = self.measure(
            pass_name, "skill gaps", choose_target
        )
        log(f"  target job: {target['title']!r} {target['matchScore']}")
        self.client.post(
            f"/api/users/{user_id}/target-job", json={"jobId": target["id"]}
        ).raise_for_status()

        if gap_start:
            actionable = actionable[gap_start:] or actionable
        if not actionable:
            raise RuntimeError("no actionable gap found for roadmap benchmark")
        log(f"  gap candidates: {[g['skill'] for g in actionable[:4]]}")

        def generate_roadmap() -> dict[str, Any]:
            last_error: Any = None
            # Roadmap generation validates LLM output; a bad draft should not
            # kill the benchmark. Try each candidate gap twice (the model is
            # nondeterministic and occasionally misses a required milestone).
            for gap in actionable[:3]:
                for _attempt in range(2):
                    draft = self.client.post(
                        f"/api/jobs/{target['id']}/roadmap",
                        json={
                            "skillName": gap["skill"],
                            "hoursPerWeek": 8,
                            "targetDate": "2027-03-01",
                        },
                    ).json()
                    if isinstance(draft, dict) and draft.get("skill") and draft.get("steps"):
                        return {"gap": gap, "draft": draft}
                    last_error = draft
            raise RuntimeError(f"roadmap generation failed: {last_error}")

        generated = self.measure(pass_name, "roadmap generation", generate_roadmap)
        gap = generated["gap"]
        draft = generated["draft"]
        created = self.measure(
            pass_name,
            "roadmap save",
            lambda: self.client.post(
                f"/api/jobs/{target['id']}/roadmap/save",
                json={
                    "skillName": draft["skill"],
                    "draft": draft,
                    "hoursPerWeek": 8,
                    "targetDate": "2027-03-01",
                },
            ).json(),
        )
        roadmap_id = created.get("roadmapId")
        if not roadmap_id:
            raise RuntimeError(f"roadmap save failed: {created}")
        roadmap = self.client.get(f"/api/roadmaps/{roadmap_id}").json()
        log(
            f"  roadmap: skill={draft['skill']} "
            f"{len(roadmap.get('steps', []))} steps, "
            f"{len(roadmap.get('tasks', []))} tasks"
        )
        return {"detail": detail, "jobs": jobs, "gaps": gaps_body, "roadmap": roadmap}

    def explore_flow(self, pass_name: str) -> dict[str, Any]:
        log(f"[{pass_name}] explore")

        def start() -> dict[str, Any]:
            response = self.client.post(
                "/api/explore",
                json={
                    "query": EXPLORE_QUERY,
                    "location": EXPLORE_LOCATION,
                    "specialization": EXPLORE_SPECIALIZATION,
                    "mode": "quick",
                },
            )
            response.raise_for_status()
            return response.json()

        started = self.measure(pass_name, "explore run (D1-D6)", start)
        explore_id = started["exploreId"]
        token = started["runToken"]
        headers = {"X-Explore-Token": token}

        def stream() -> dict[str, Any]:
            events: list[dict[str, Any]] = []
            try:
                with self.client.stream(
                    "GET", f"/api/explore/{explore_id}/events", headers=headers
                ) as response:
                    response.raise_for_status()
                    for line in response.iter_lines():
                        if not line.startswith("data: "):
                            continue
                        try:
                            event = json.loads(line[6:])
                        except json.JSONDecodeError:
                            continue
                        if event:
                            events.append(event)
                            if event.get("stage") == "complete" or event.get(
                                "status"
                            ) in {"done", "error"}:
                                break
            except httpx.HTTPStatusError:
                # The run may already be finished and its channel dropped.
                # Fall through to profile polling below.
                pass
            deadline = time.time() + 900
            profile: dict[str, Any] = {}
            while time.time() < deadline:
                profile_response = self.client.get(
                    f"/api/explore/{explore_id}", headers=headers
                )
                if profile_response.status_code == 200:
                    profile = profile_response.json()
                    break
                time.sleep(3)
            return {"events": events, "profile": profile}

        result = self.measure(pass_name, "explore pipeline (D1-D6)", stream)
        dimensions = result.get("profile", {}).get("dimensions", [])
        log(
            f"  explore: {len(dimensions)} dimensions, "
            f"{sum(len(d.get('facts', [])) for d in dimensions)} facts"
        )
        return result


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
    # Keep the handle open for the lifetime of the process.
    process._bench_log_handle = handle  # type: ignore[attr-defined]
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


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument(
        "--out",
        default=str(BACKEND_DIR / "cost_bench_results.json"),
        help="Where to write the raw benchmark results JSON.",
    )
    parser.add_argument(
        "--only",
        choices=["all", "assessment", "explore"],
        default="all",
        help="Run only one flow (default: both).",
    )
    parser.add_argument(
        "--explore-warm-repeats",
        type=int,
        default=0,
        help="Extra warm Explore passes after the first warm pass.",
    )
    args = parser.parse_args()

    if not CV_PATH.exists() or not CURRICULUM_PATH.exists():
        raise SystemExit("Benchmark inputs (CV/curriculum PDFs) are missing.")

    work_dir = Path(tempfile.mkdtemp(prefix="plotos-cost-bench-"))
    db_path = work_dir / "bench.db"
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
            "PYTHONIOENCODING": "utf-8",
        }
    )

    log(f"work dir : {work_dir}")
    log(f"backend  : {base_url}")
    process = start_server(port, env, log_path)
    results: dict[str, Any] = {
        "config": {
            "model": "deepseek-flash",
            "rates": {
                "searchPerCallUsd": RATE_SEARCH_CALL_USD,
                "llmInputPer1kUsd": RATE_LLM_INPUT_PER_1K_USD,
                "llmOutputPer1kUsd": RATE_LLM_OUTPUT_PER_1K_USD,
                "usdToRm": USD_TO_RM,
            },
            "inputs": {
                "cv": CV_PATH.name,
                "curriculum": CURRICULUM_PATH.name,
            },
            "explore": {
                "query": EXPLORE_QUERY,
                "location": EXPLORE_LOCATION,
                "specialization": EXPLORE_SPECIALIZATION,
            },
            "workDir": str(work_dir),
        },
        "passes": {},
        "snapshots": {},
    }

    try:
        wait_health(base_url)
        bench = Bench(base_url, db_path, runtime_dir)
        # /api/cost sits behind the normal auth middleware; use a tiny operator
        # profile (no LLM calls) purely to read process-wide counters.
        operator = bench.client.post("/api/users", json={"name": "Cost Bench Operator"})
        operator.raise_for_status()
        bench.client.headers["Authorization"] = (
            f"Bearer {operator.json()['accessToken']}"
        )
        log("health: ok")
        log(f"start counters: {bench.cost()}")

        # --- Assessment, cold cache -------------------------------------
        if args.only in {"all", "assessment"}:
            cv_body, courses = bench.measure(
                "assessment_cold", "upload CV + curriculum", bench.upload_inputs
            )
            user_id, headers = bench.measure(
                "assessment_cold",
                "create profile",
                lambda: bench.create_user(cv_body, courses, " (bench)"),
            )
            bench.client.headers.update(headers)
            bench.measure(
                "assessment_cold",
                "confirm profile",
                lambda: bench.client.post(
                    f"/api/users/{user_id}/confirm",
                    json={"profile": True, "curriculum": True},
                ).json(),
            )
            bench.assessment_flow("assessment_cold", user_id, headers, skip_upload=True)
            results["snapshots"]["after_assessment_cold"] = {
                "db": bench.db_snapshot(),
                "exploreCache": bench.explore_cache_snapshot(),
            }

            # --- Assessment, warm cache (returning user, same process) ------
            bench.assessment_flow(
                "assessment_warm", user_id, headers, skip_upload=True, gap_start=1
            )
            results["snapshots"]["after_assessment_warm"] = {
                "db": bench.db_snapshot(),
                "exploreCache": bench.explore_cache_snapshot(),
            }

        # --- Explore, cold cache ---------------------------------------
        if args.only in {"all", "explore"}:
            bench.explore_flow("explore_cold")
            results["snapshots"]["after_explore_cold"] = {
                "db": bench.db_snapshot(),
                "exploreCache": bench.explore_cache_snapshot(),
            }

            # --- Explore, warm cache ---------------------------------------
            bench.explore_flow("explore_warm")
            for repeat in range(1, max(0, args.explore_warm_repeats) + 1):
                bench.explore_flow(f"explore_warm_{repeat + 1}")
            results["snapshots"]["after_explore_warm"] = {
                "db": bench.db_snapshot(),
                "exploreCache": bench.explore_cache_snapshot(),
            }

        final = bench.cost()
        results["finalCounters"] = final
        results["finalCost"] = counters_cost(final)
        results["passes"] = bench.phases

        # Aggregate per pass.
        for pass_name, phases in bench.phases.items():
            totals = {key: 0 for key in phases[0]["counters"]}
            seconds = 0.0
            for phase in phases:
                seconds += phase["seconds"]
                for key, value in phase["counters"].items():
                    totals[key] += value
            results["passes"][pass_name] = {
                "phases": phases,
                "totals": {"counters": totals, "cost": counters_cost(totals)},
                "seconds": round(seconds, 2),
            }

        out_path = Path(args.out)
        out_path.write_text(json.dumps(results, indent=2), encoding="utf-8")
        log(f"\nwrote results: {out_path}")
        log(f"final counters: {final}")
        log(f"server log: {log_path}")
    finally:
        process.terminate()
        try:
            process.wait(timeout=15)
        except subprocess.TimeoutExpired:
            process.kill()
        handle = getattr(process, "_bench_log_handle", None)
        if handle is not None:
            handle.close()
        bench_client = locals().get("bench")
        if bench_client is not None:
            bench_client.client.close()


if __name__ == "__main__":
    main()
