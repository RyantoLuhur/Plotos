"""Print the tables in the SQLite database (quick schema sanity check)."""

import sqlite3
from pathlib import Path

db_path = Path(__file__).resolve().parents[1] / "plotos.db"
if not db_path.exists():
    raise SystemExit(f"No database at {db_path}. Start the API once first.")

with sqlite3.connect(db_path) as con:
    tables = [
        row[0]
        for row in con.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name"
        )
    ]

print(f"{len(tables)} tables in {db_path.name}:")
print(", ".join(tables))
