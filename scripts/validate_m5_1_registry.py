#!/usr/bin/env python3
"""Validate the M5.1 architecture registry's stable decision IDs."""
from __future__ import annotations

import re
from pathlib import Path


ROOT = Path(__file__).resolve().parents[1]
REGISTRY = ROOT / "docs" / "M5_ARCHITECTURE_DECISIONS.md"


def main() -> int:
    text = REGISTRY.read_text(encoding="utf-8")
    ids = re.findall(r"^\| (G[1-7]\.\d+) \|", text, re.MULTILINE)
    expected = [
        f"G{group}.{number}"
        for group, count in ((1, 10), (2, 17), (3, 16), (4, 18), (5, 24), (6, 25), (7, 10))
        for number in range(1, count + 1)
    ]
    missing = sorted(set(expected) - set(ids))
    extra = sorted(set(ids) - set(expected))
    duplicates = sorted({item for item in ids if ids.count(item) > 1})
    if missing or extra or duplicates or len(ids) != 120:
        print(
            f"M5.1 registry failed: count={len(ids)} missing={missing} "
            f"extra={extra} duplicates={duplicates}"
        )
        return 1
    for invariant in [f"INV-{number:02d}" for number in range(1, 16)]:
        if invariant not in text:
            print(f"M5.1 registry failed: missing invariant {invariant}")
            return 1
    print("M5.1 registry passed: 120 unique decisions and INV-01 through INV-15 present")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
