"""Check that the published site is not serving empty or broken files (2026-12-13: GitHub Pages returned 0 bytes
with "200 OK" for some files after a publish). Run by .github/workflows/update.yml after a deploy. Standard library only.

Exit code 0 = every file fine, 1 = at least one bad. Only reads the public site; writes nothing.
"""
from __future__ import annotations

import gzip
import json
import sys
import time
import urllib.request

BASE = "https://www.sharpstix.com/"
FILES = ("index.html", "app.js", "style.css", "version.txt", "data/stamp.txt", "data/core.json", "data/data.json",
         "icons/icon-64.png", "icons/icon-192.png")
ENCODINGS = ("identity", "gzip")  # the host keeps a separate copy for each; either one can be the empty one


def fetch(url: str, encoding: str) -> bytes:
    req = urllib.request.Request(url, headers={"Accept-Encoding": encoding})
    with urllib.request.urlopen(req, timeout=60) as r:
        body = r.read()
        return gzip.decompress(body) if body and r.headers.get("Content-Encoding") == "gzip" else body


def problem(name: str, body: bytes) -> str | None:
    if not body.strip():
        return "empty"
    if name.endswith(".json"):
        try:
            json.loads(body)
        except ValueError:
            return "not valid JSON"
    return None


def check(base: str = BASE, get=fetch) -> list[str]:
    bad = []
    for name in FILES:
        for enc in ENCODINGS:
            try:
                why = problem(name, get(base + name, enc))
            except Exception as e:  # noqa: BLE001 - any failure to read the file counts
                why = f"{type(e).__name__}: {e}"
            if why:
                bad.append(f"{name} [{enc}]: {why}")
    return bad


def main(tries: int = 3, wait: int = 30) -> int:
    for i in range(tries):
        time.sleep(wait)  # give the host's cache a moment after a publish
        bad = check()
        if not bad:
            print("live check: all files OK")
            return 0
        print(f"live check {i + 1}/{tries} failed:\n  " + "\n  ".join(bad))
    return 1


if __name__ == "__main__":
    sys.exit(main())
