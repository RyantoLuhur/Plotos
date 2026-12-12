"""Keep a free-tier backend awake with a periodic health ping.

Usage (from backend/):
    python -m scripts.keepalive --base-url https://plotos-1.onrender.com --minutes 10
"""

from __future__ import annotations

import argparse
import time

import httpx


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--base-url", required=True)
    parser.add_argument("--minutes", type=float, default=10.0)
    args = parser.parse_args()
    url = args.base_url.rstrip("/") + "/api/health"
    interval = max(60.0, args.minutes * 60.0)
    print(f"pinging {url} every {interval / 60:.0f} min; Ctrl+C to stop")
    while True:
        start = time.perf_counter()
        try:
            response = httpx.get(url, timeout=30)
            print(
                f"{time.strftime('%H:%M:%S')} {response.status_code} "
                f"{(time.perf_counter() - start) * 1000:.0f} ms"
            )
        except Exception as exc:  # noqa: BLE001
            print(f"{time.strftime('%H:%M:%S')} error {type(exc).__name__}")
        time.sleep(interval)


if __name__ == "__main__":
    main()
