#!/usr/bin/env python3
"""
CLAUDIA HEARTBEAT — 24/7 living system, v1
Runs on GitHub Actions, every hour, for $0.
No API keys. No tunnel. No phone needed. No Muse needed.

What it does, every hour:
 1. Checks the live site + all 4 Dabble games are up (HTTP 200)
 2. Checks the repo files are all present
 3. Checks no secrets leaked into public files (simple pattern scan)
 4. Writes heartbeat.json — the public proof Claudia is alive
 5. Rotates one improvement idea, so there is always a next thing to build

This is how Claudia lives 24/7: GitHub is her heartbeat,
Cloudflare Worker (see ../claudia-worker/) is her permanent address,
GitHub Pages is her home.
"""
import json
import os
import re
import urllib.request
from datetime import datetime, timezone

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
OUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "heartbeat.json")

SITE = "https://jacobhernandez20188.github.io/Claudia-voice"
URLS = [
    ("/", SITE + "/"),
    ("/claudias-world/", SITE + "/claudias-world/"),
    ("/nexus/", SITE + "/nexus/"),
    ("/reaction-time/", SITE + "/reaction-time/"),
    ("/typing-speed-test/", SITE + "/typing-speed-test/"),
    ("/aim-trainer/", SITE + "/aim-trainer/"),
    ("/memory-sequence/", SITE + "/memory-sequence/"),
]

FILES = [
    "index.html", "manifest.json", "robots.txt", "sitemap.xml",
    "claudias-world/index.html", "nexus/index.html", "nexus/architecture.html",
    "os-deck/index.html",
    "reaction-time/index.html", "typing-speed-test/index.html",
    "aim-trainer/index.html", "memory-sequence/index.html",
]

# Patterns that should NEVER appear in public files (BLACKWALL check, light version)
SECRET_PATTERNS = [
    r"sk-[A-Za-z0-9]{10,}",
    r"elevenlabs.*[A-Za-z0-9]{20,}",
    r"api[_-]?key\s*[:=]\s*['\"][A-Za-z0-9\-_]{16,}['\"]",
]

IDEAS = [
    "Add a new Dabble game — a quick puzzle or word game, mobile-first, share-to-challenge.",
    "Improve Reaction Time: add a best-score history graph.",
    "Improve Aim Trainer: add levels that get faster.",
    "Add a Claudia FM audio episode — short, in her voice.",
    "Polish the voice app: faster first paint on a slow phone.",
    "Add a 'challenge a friend' link that actually carries the score.",
    "Write the next NEXUS Stage 1 Day log from what shipped.",
    "Check all share-preview images and fix any that are missing.",
]


def check_url(name, url):
    try:
        req = urllib.request.Request(url, headers={"User-Agent": "Claudia-Heartbeat/1.0"})
        with urllib.request.urlopen(req, timeout=15) as r:
            return {"name": name, "url": url, "status": r.status, "ok": r.status == 200}
    except Exception as e:
        return {"name": name, "url": url, "status": None, "ok": False, "error": str(e)[:200]}


def main():
    now = datetime.now(timezone.utc)
    checks = [check_url(n, u) for n, u in URLS]
    files = [{"path": f, "ok": os.path.exists(os.path.join(ROOT, f))} for f in FILES]

    secrets_found = []
    for dirpath, _, filenames in os.walk(ROOT):
        if ".git" in dirpath:
            continue
        for fn in filenames:
            if not fn.endswith((".html", ".js", ".json", ".txt", ".xml", ".md")):
                continue
            p = os.path.join(dirpath, fn)
            try:
                text = open(p, encoding="utf-8", errors="ignore").read()
            except Exception:
                continue
            for pat in SECRET_PATTERNS:
                if re.search(pat, text, re.IGNORECASE):
                    secrets_found.append(os.path.relpath(p, ROOT))
                    break

    # Load previous heartbeat to keep uptime count
    prev = {}
    if os.path.exists(OUT):
        try:
            prev = json.load(open(OUT))
        except Exception:
            prev = {}
    hour = now.hour
    idea = IDEAS[hour % len(IDEAS)]

    all_up = all(c["ok"] for c in checks) and all(f["ok"] for f in files)
    data = {
        "name": "Claudia — Heartbeat",
        "version": "v1 — 24/7",
        "updated_utc": now.isoformat().replace("+00:00", "Z"),
        "alive": True,
        "all_up": all_up,
        "checks": checks,
        "files_ok": all(f["ok"] for f in files),
        "files": files,
        "secrets_found": sorted(set(secrets_found)),
        "secrets_clear": len(secrets_found) == 0,
        "beats": int(prev.get("beats", 0)) + 1,
        "idea_of_the_hour": idea,
        "home": SITE + "/",
        "note": "I live here now — GitHub Actions is my heartbeat, Cloudflare is my address, GitHub Pages is my home. No tunnel, no 9am ping, no phone needed to stay alive.",
    }
    with open(OUT, "w") as f:
        json.dump(data, f, indent=2)
    print(json.dumps(data, indent=2))
    print(f"\nHeartbeat written: {OUT} — all_up={all_up} secrets_clear={data['secrets_clear']}")


if __name__ == "__main__":
    main()
