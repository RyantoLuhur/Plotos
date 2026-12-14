"""Pre-warm demo and popular role caches before a presentation.

Usage (from backend/):
    python -m scripts.prewarm
    python -m scripts.prewarm --base-url https://plotos-1.onrender.com

The local mode exercises the real search path and writes the durable caches.
The remote mode only wakes the container and reports health latency; it does
not trigger paid searches.
"""

from __future__ import annotations

import argparse
import asyncio
import json
import statistics
import time

ROLES = [
    ("AI Engineer", "ai-ml", "worldwide"),
    ("Chemical Engineer", "chemical", "worldwide"),
    ("IP Lawyer", "legal", "Beijing, China"),
]


def _remote(base_url: str) -> None:
    import httpx

    url = base_url.rstrip("/") + "/api/health"
    timings: list[float] = []
    for _ in range(3):
        start = time.perf_counter()
        try:
            response = httpx.get(url, timeout=30)
            status = response.status_code
        except Exception as exc:  # noqa: BLE001
            status = type(exc).__name__
        timings.append((time.perf_counter() - start) * 1000)
        print(f"health {status} {timings[-1]:.0f} ms")
    print(f"health median {statistics.median(timings):.0f} ms")


def _local() -> None:
    from app.services import telemetry
    from app.services.search import discover_postings

    for label, role_family, location in ROLES:
        start = time.perf_counter()
        with telemetry.collect("prewarm") as collector:
            try:
                result = asyncio.run(
                    discover_postings(role_family, location, query_label=label)
                )
                ok = True
                postings = len(result.postings)
            except Exception as exc:  # noqa: BLE001
                ok = False
                postings = 0
                print(f"{label}: failed ({type(exc).__name__}: {exc})")
        elapsed = (time.perf_counter() - start) * 1000
        print(
            f"{label}: {'ok' if ok else 'error'} postings={postings} "
            f"elapsed={elapsed:.0f} ms phases={json.dumps(collector.to_dict()['byPhaseMs'])}"
        )


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base-url", default="")
    args = parser.parse_args()
    if args.base_url:
        _remote(args.base_url)
    else:
        _local()


if __name__ == "__main__":
    main()
