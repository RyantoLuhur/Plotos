"""Measure the search node's cold-run latency per phase.

Usage (from backend/, with a real provider key configured):
    python -m scripts.benchmark_search --runs 3
    python -m scripts.benchmark_search --role ai-ml --location worldwide --runs 5
    python -m scripts.benchmark_search --label "AI Engineer" --json out.json

The script runs the real ``discover_postings`` path and reports the median and
maximum duration of every telemetry phase, separately for cached and cold runs.
It never prints CV text, names or posting content — only durations and counts.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import statistics
import time
from collections import defaultdict
from typing import Any

from app.services import telemetry
from app.services.search import discover_postings


def _summarise(rows: list[dict[str, Any]]) -> dict[str, Any]:
    phase_values: dict[str, list[float]] = defaultdict(list)
    totals: list[float] = []
    for row in rows:
        totals.append(float(row.get("totalMs") or 0.0))
        for phase, value in (row.get("byPhaseMs") or {}).items():
            phase_values[phase].append(float(value))
    return {
        "runs": len(rows),
        "totalMedianMs": round(statistics.median(totals), 1) if totals else 0.0,
        "totalMaxMs": round(max(totals), 1) if totals else 0.0,
        "phases": {
            phase: {
                "medianMs": round(statistics.median(values), 1),
                "maxMs": round(max(values), 1),
                "samples": len(values),
            }
            for phase, values in sorted(phase_values.items())
        },
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--role", default="ai-ml")
    parser.add_argument("--location", default="worldwide")
    parser.add_argument("--label", default="")
    parser.add_argument("--runs", type=int, default=3)
    parser.add_argument("--json", default="")
    args = parser.parse_args()

    cached_rows: list[dict[str, Any]] = []
    cold_rows: list[dict[str, Any]] = []
    for index in range(max(1, args.runs)):
        start = time.perf_counter()
        with telemetry.collect("benchmark_search") as collector:
            try:
                result = asyncio.run(
                    discover_postings(
                        args.role,
                        args.location,
                        query_label=args.label or None,
                    )
                )
                postings = len(result.postings)
                cached = bool(result.cached)
                partial = bool(result.partial)
            except Exception as exc:  # noqa: BLE001 - report and continue
                postings = 0
                cached = False
                partial = False
                print(f"run {index + 1}: failed ({type(exc).__name__}: {exc})")
        elapsed = round((time.perf_counter() - start) * 1000, 1)
        payload = collector.to_dict()
        payload["wallMs"] = elapsed
        (cached_rows if cached else cold_rows).append(payload)
        print(
            f"run {index + 1}: {'cached' if cached else 'cold'} "
            f"postings={postings} partial={partial} wall={elapsed:.0f} ms "
            f"phases={json.dumps(payload['byPhaseMs'])}"
        )

    report = {
        "role": args.role,
        "location": args.location,
        "label": args.label,
        "cold": _summarise(cold_rows),
        "cached": _summarise(cached_rows),
    }
    print(json.dumps(report, indent=2))
    if args.json:
        with open(args.json, "w", encoding="utf-8") as handle:
            json.dump(report, handle, indent=2)
        print(f"wrote {args.json}")


if __name__ == "__main__":
    main()
