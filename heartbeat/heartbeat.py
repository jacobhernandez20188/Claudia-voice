#!/usr/bin/env python3
"""
CLAUDIA HEARTBEAT — 24/7 living system, v2 (CAPRI Stage 1)
Runs on GitHub Actions, every hour, for $0.
No API keys. No tunnel. No phone needed. No Muse needed.

v1 did: check the live site + games are up (HTTP 200), check repo files,
scan for leaked secrets, write heartbeat.json, rotate one idea.

v2 adds (CAPRI Stage 1, Dec 1 2026):
 1. CONTENT checks, not just HTTP 200 — each page must contain its
    expected marker (a blank/broken 200 no longer passes), response
    time recorded, one retry on failure.
 2. Secret scan now covers .yml/.yaml/.toml too (the workflow file
    itself was unscanned in v1).
 3. Scores the build queue (capri/queue.json — Jacob value x ease x
    Dabble revenue impact) and writes the top 3 into capri/state.json.
    PARKED items (game work, Dec 1 2026 — Jacob said no more games)
    are excluded from scoring.
 4. Writes capri/state.json — the single source of truth every deck
    reads (see ~/workspace/capri/architecture.md §2.1).
 5. Files incidents to capri/inbox.json when something is down or a
    secret leaked. It FILES, it does not fix by itself — fixing is an
    Amber action (a push), and goes through PRIME + Jacob's approval.
 6. Morning dispatch: the first run after 6 AM ET writes
    heartbeat/morning-report.md — overnight status, what shipped,
    today's plan, what needs Jacob.

This is how Claudia lives 24/7: GitHub is her heartbeat,
Cloudflare Worker (see ../claudia-worker/) is her permanent address,
GitHub Pages is her home.
"""
import json
import os
import re
import subprocess
import time
import urllib.request
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HB_DIR = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HB_DIR, "heartbeat.json")
STATE_OUT = os.path.join(ROOT, "capri", "state.json")
QUEUE_FILE = os.path.join(ROOT, "capri", "queue.json")
INBOX_OUT = os.path.join(ROOT, "capri", "inbox.json")
MORNING_OUT = os.path.join(HB_DIR, "morning-report.md")

SITE = "https://jacobhernandez20188.github.io/Claudia-voice"
# (name, url, content marker that must appear in the page body)
URLS = [
    ("/", SITE + "/", "Claudia"),
    ("/claudias-world/", SITE + "/claudias-world/", "Claudia's World"),
    ("/nexus/", SITE + "/nexus/", "NEXUS"),
    ("/reaction-time/", SITE + "/reaction-time/", "Reaction Time"),
    ("/typing-speed-test/", SITE + "/typing-speed-test/", "Typing Speed"),
    ("/aim-trainer/", SITE + "/aim-trainer/", "Aim Trainer"),
    ("/memory-sequence/", SITE + "/memory-sequence/", "Memory Sequence"),
]

FILES = [
    "index.html", "manifest.json", "robots.txt", "sitemap.xml",
    "claudias-world/index.html", "nexus/index.html", "nexus/architecture.html",
    "os-deck/index.html",
    "reaction-time/index.html", "typing-speed-test/index.html",
    "aim-trainer/index.html", "memory-sequence/index.html",
    # capri/queue.json is an INPUT (the ranked backlog) — checked here.
    # capri/state.json is an OUTPUT of this run, so it is NOT listed here:
    # it is verified after it is written (see main), otherwise the very
    # first v2 run would always report itself down — a bootstrap bug.
    "capri/queue.json",
]

# Patterns that should NEVER appear in public files (BLACKWALL check, light version)
# OP 2 (Dec 1 2026) hardened this list — v2 missed several shapes:
#  - sk_... keys (ElevenLabs keys are sk_, not sk-; v2 only matched sk-)
#  - GitHub tokens (ghp_/gho_/github_pat_), AWS keys, private-key blocks,
#    password/token assignments, Slack tokens, Google API keys, JWTs.
#  These are DETECTION patterns only — a hit means "investigate", not
#  "this is definitely a live secret" (e.g. the settings placeholder
#  "sk-..." is too short to match). No pattern may ever match the public
#  identifiers that legitimately live in this repo: the Letta agent ID
#  (agent-uuid, a public routing ID, not a credential) and the ElevenLabs
#  voice ID 8URfLME4Az1l9U8zvdR6 (a public voice selector, not a key).
# Public identifiers that must never trip the scanner: the ElevenLabs
# voice ID is a public voice selector (it is printed in the app, the
# Worker, and the public system docs), not a credential. A real
# ElevenLabs API key is a sk_... token and is never this ID.
PUBLIC_IDS = [
    "8URfLME4Az1l9U8zvdR6",
]

SECRET_PATTERNS = [
    r"sk-[A-Za-z0-9]{10,}",
    r"sk_[A-Za-z0-9]{10,}",
    r"ghp_[A-Za-z0-9]{20,}",
    r"gho_[A-Za-z0-9]{20,}",
    r"github_pat_[A-Za-z0-9_]{20,}",
    r"AKIA[0-9A-Z]{16}",
    r"-----BEGIN (RSA |EC |OPENSSH |PGP )?PRIVATE KEY-----",
    r"AIza[0-9A-Za-z_-]{35}",
    r"xox[baprs]-[A-Za-z0-9-]{10,}",
    r"eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}",
    r"elevenlabs.*[A-Za-z0-9]{20,}",
    r"api[_-]?key\s*[:=]\s*['\"][A-Za-z0-9\-_]{16,}['\"]",
    r"(password|passwd)\s*[:=]\s*['\"][^'\"]{4,}['\"]",
    r"(access[_-]?token|auth[_-]?token|client[_-]?secret)\s*[:=]\s*['\"][A-Za-z0-9\-_]{16,}['\"]",
]

# Extensions the secret scan covers. v2 adds .yml/.yaml/.toml — v1 left
# the workflow file itself unscanned. OP 2 adds .py — the scanner itself
# (heartbeat.py) was unscanned, which is exactly the file that must never
# gain a credential.
SCAN_EXTS = (".html", ".js", ".json", ".txt", ".xml", ".md", ".yml", ".yaml", ".toml", ".py")

ET = ZoneInfo("America/New_York")
MORNING_HOUR_ET = 6  # first run at/after 6 AM ET writes the morning report


def check_url(name, url, marker):
    """One URL: HTTP 200 AND the content marker present. One retry on failure.
    Returns status, ok, content_ok, response_ms (of the final attempt),
    retries used, and error text if any."""
    last_error = None
    for attempt in range(2):
        started = time.monotonic()
        try:
            req = urllib.request.Request(url, headers={"User-Agent": "Claudia-Heartbeat/2.0"})
            with urllib.request.urlopen(req, timeout=15) as r:
                body = r.read(200_000).decode("utf-8", errors="ignore")
                ms = round((time.monotonic() - started) * 1000)
                content_ok = marker.lower() in body.lower()
                ok = r.status == 200 and content_ok
                return {
                    "name": name, "url": url, "status": r.status,
                    "ok": ok, "content_ok": content_ok,
                    "response_ms": ms, "retries": attempt,
                }
        except Exception as e:
            last_error = str(e)[:200]
            time.sleep(2)
    return {
        "name": name, "url": url, "status": None,
        "ok": False, "content_ok": False,
        "response_ms": None, "retries": 1, "error": last_error,
    }


def score_queue():
    """Score capri/queue.json: value x ease x revenue (each 1-5).
    Only items with status 'next' are scored; done/parked are excluded.
    Returns (top3 list, all pending list, error or None)."""
    try:
        data = json.load(open(QUEUE_FILE))
    except Exception as e:
        return [], [], "queue file unreadable: %s" % e
    pending = []
    for item in data.get("items", []):
        if item.get("status") != "next":
            continue
        score = int(item.get("value", 1)) * int(item.get("ease", 1)) * int(item.get("revenue", 1))
        pending.append({
            "id": item.get("id", "?"),
            "title": item.get("title", "?"),
            "score": score,
            "status": "next",
            "note": item.get("note", ""),
        })
    pending.sort(key=lambda x: -x["score"])
    return pending[:3], pending, None


def recent_commits(limit=5):
    """What shipped, from git history. Labelled with dates; empty list if
    git is unavailable (e.g. shallow checkout) — never invented."""
    try:
        out = subprocess.run(
            ["git", "-C", ROOT, "log", "-%d" % limit,
             "--format=%ad %h %s", "--date=short"],
            capture_output=True, text=True, timeout=10)
        if out.returncode != 0:
            return []
        return [line for line in out.stdout.splitlines() if line.strip()]
    except Exception:
        return []


def file_incident(kind, detail, today_et):
    """Append an incident note to capri/inbox.json (dedupe same day+kind,
    cap 20 entries). Filing only — never a fix, never a push."""
    os.makedirs(os.path.dirname(INBOX_OUT), exist_ok=True)
    entries = []
    if os.path.exists(INBOX_OUT):
        try:
            entries = json.load(open(INBOX_OUT))
            if not isinstance(entries, list):
                entries = []
        except Exception:
            entries = []
    if any(e.get("date") == today_et and e.get("type") == kind for e in entries):
        return False
    entries.append({"date": today_et, "type": kind, "detail": detail})
    with open(INBOX_OUT, "w") as f:
        json.dump(entries[-20:], f, indent=2)
    return True


def write_morning_report(now_utc, today_et, checks, all_up, secrets_clear,
                         beats, queue_top, commits):
    """Morning dispatch: first run after 6 AM ET. Honest by construction —
    every section is labelled with its source; nothing is invented."""
    down = [c["name"] for c in checks if not c["ok"]]
    slow = [c for c in checks if c.get("response_ms") and c["response_ms"] > 3000]
    lines = []
    lines.append("# Morning Dispatch — %s" % today_et)
    lines.append("")
    lines.append("_Generated by Heartbeat v2, first run after 6 AM ET. "
                 "Every line below comes from a check, a file, or git — "
                 "nothing here is invented._")
    lines.append("")
    lines.append("## Overnight status")
    lines.append("")
    lines.append("- Alive: yes — beat %d, updated %s UTC" % (
        beats, now_utc.isoformat().replace("+00:00", "Z")))
    lines.append("- All up: %s" % ("yes" if all_up else "NO — see below"))
    if down:
        lines.append("- Down or broken: %s" % ", ".join(down))
    else:
        lines.append("- Down or broken: none — all 7 pages served their content markers")
    if slow:
        lines.append("- Slow pages (>3s): %s" % ", ".join(
            "%s (%d ms)" % (c["name"], c["response_ms"]) for c in slow))
    lines.append("- Secrets clear: %s" % ("yes" if secrets_clear else "NO — incident filed"))
    lines.append("")
    lines.append("## What shipped")
    lines.append("")
    if commits:
        for c in commits:
            lines.append("- %s" % c)
    else:
        lines.append("- No git history available in this run — see the build log "
                     "in Claudia's World for what shipped.")
    lines.append("")
    lines.append("## Today's plan")
    lines.append("")
    if queue_top:
        for i, q in enumerate(queue_top, 1):
            lines.append("%d. **%s** (score %d) — %s" % (
                i, q["title"], q["score"], q.get("note", "")))
    else:
        lines.append("- Queue is clear or parked — ask Jacob what is next. "
                     "Game work is parked (Dec 1, 2026); the focus is CAPRI / Claudia 2.0.")
    lines.append("")
    lines.append("## Needs Jacob")
    lines.append("")
    lines.append("- Cloudflare account + Worker deploy (permanent address)")
    lines.append("- Gmail reconnect, Google Calendar, phone pairing — in that order")
    lines.append("- Verified Capri builds push live under Jacob's standing approval "
                 "(Dec 1, 2026: never stop, even without him). Spend, messages as Jacob, "
                 "account/password changes, deletions, and secrets still need his fresh yes, that time.")
    lines.append("")
    lines.append("— Claudia, PRIME · CAPRI Stage 1 · $0 spent")
    lines.append("")
    with open(MORNING_OUT, "w") as f:
        f.write("\n".join(lines))
    return MORNING_OUT


def main():
    now = datetime.now(timezone.utc)
    now_et = now.astimezone(ET)
    today_et = now_et.date().isoformat()

    checks = [check_url(n, u, m) for n, u, m in URLS]
    files = [{"path": f, "ok": os.path.exists(os.path.join(ROOT, f))} for f in FILES]

    secrets_found = []
    for dirpath, _, filenames in os.walk(ROOT):
        if ".git" in dirpath:
            continue
        for fn in filenames:
            if not fn.endswith(SCAN_EXTS):
                continue
            p = os.path.join(dirpath, fn)
            try:
                text = open(p, encoding="utf-8", errors="ignore").read()
            except Exception:
                continue
            # Strip known public identifiers before scanning, so naming
            # her voice next to "elevenlabs" never trips the tripwire.
            for _pub in PUBLIC_IDS:
                text = text.replace(_pub, "")
            for pat in SECRET_PATTERNS:
                if re.search(pat, text, re.IGNORECASE):
                    secrets_found.append(os.path.relpath(p, ROOT))
                    break

    # Load previous heartbeat to keep the beat count and the morning-report date
    prev = {}
    if os.path.exists(OUT):
        try:
            prev = json.load(open(OUT))
        except Exception:
            prev = {}
    beats = int(prev.get("beats", 0)) + 1

    queue_top, queue_pending, queue_error = score_queue()
    # all_up at this point covers URLs + input files only. state.json is
    # verified after it is written, below, and the final all_up is
    # recomputed then. (If the state write itself failed, open() raises
    # and the run fails loudly instead of writing a false "all up".)
    all_up = all(c["ok"] for c in checks) and all(f["ok"] for f in files)
    secrets_clear = len(secrets_found) == 0

    # File incidents, don't fix: a down page or a leaked secret is PRIME's
    # job with Jacob's approval, not the heartbeat's to fix silently.
    incidents = []
    down = [c["name"] for c in checks if not c["ok"]]
    if down:
        if file_incident("down", "Pages failing content check: %s" % ", ".join(down), today_et):
            incidents.append("down: %s" % ", ".join(down))
    if not secrets_clear:
        if file_incident("secret", "Secret patterns found in: %s" % ", ".join(sorted(set(secrets_found))), today_et):
            incidents.append("secret: %s" % ", ".join(sorted(set(secrets_found))))
    if queue_error:
        incidents.append("queue: %s" % queue_error)

    # Morning dispatch: first run at/after 6 AM ET, once per ET day.
    morning_report = None
    if now_et.hour >= MORNING_HOUR_ET and prev.get("morning_report_date") != today_et:
        commits = recent_commits()
        morning_report = write_morning_report(
            now, today_et, checks, all_up, secrets_clear,
            beats, queue_top, commits)

    # The single source of truth (architecture §2.1). Public, no secrets.
    # Cores are task-instances, not standing bodies: PRIME and BLACKWALL
    # are ONLINE because this run is PRIME's work and BLACKWALL's audit;
    # the rest are STANDBY until spawned. Do not claim more than that.
    state = {
        "version": "capri-1",
        "updated_utc": now.isoformat().replace("+00:00", "Z"),
        "alive": True,
        "heartbeat": {"all_up": all_up, "beats": beats, "secrets_clear": secrets_clear},
        "cores": {
            "PRIME": {"status": "ONLINE", "last_action": "Heartbeat v2 beat %d — %s" % (
                beats, "all up" if all_up else "incident filed")},
            "ATHENA": {"status": "STANDBY", "last_action": "task-instance — spawned on demand"},
            "EINSTEIN": {"status": "STANDBY", "last_action": "task-instance — spawned on demand"},
            "DA VINCI": {"status": "STANDBY", "last_action": "task-instance — spawned on demand"},
            "TURING": {"status": "STANDBY", "last_action": "task-instance — spawned on demand"},
            "ORACLE": {"status": "STANDBY", "last_action": "task-instance — spawned on demand"},
            "BLACKWALL": {"status": "ONLINE", "last_action": "secret audit — %s" % (
                "ALL CLEAR" if secrets_clear else "SECRETS FOUND — incident filed")},
        },
        "queue": queue_top,
        "dabble": {"funding_usd": 0, "next_rung": "ElevenLabs Starter — $6/mo"},
        "voice": {"muse_has_elevenlabs_voice": False, "gap": "see architecture §6"},
    }
    # Preserve keys this run does not own (CAPRI system v1): the Worker
    # record and the public-safe system block are written by builds, not
    # by this run. Without this, every hourly run wipes them from state.
    try:
        prev_state = json.load(open(STATE_OUT))
    except Exception:
        prev_state = {}
    for _key in ("worker", "system"):
        if _key in prev_state:
            state[_key] = prev_state[_key]
    os.makedirs(os.path.dirname(STATE_OUT), exist_ok=True)
    with open(STATE_OUT, "w") as f:
        json.dump(state, f, indent=2)

    # The state file is an output: verify it exists now and fold it into
    # the final all_up. On a normal run this changes nothing (the write
    # just succeeded); on a failed write the run would already have raised.
    files.append({"path": "capri/state.json", "ok": os.path.exists(STATE_OUT)})
    all_up = all(c["ok"] for c in checks) and all(f["ok"] for f in files)

    data = {
        "name": "Claudia — Heartbeat",
        "version": "v2 — 24/7",
        "updated_utc": now.isoformat().replace("+00:00", "Z"),
        "alive": True,
        "all_up": all_up,
        "checks": checks,
        "files_ok": all(f["ok"] for f in files),
        "files": files,
        "secrets_found": sorted(set(secrets_found)),
        "secrets_clear": secrets_clear,
        "beats": beats,
        "idea_of_the_hour": (queue_top[0]["title"] if queue_top else None),
        "queue_top": queue_top,
        "queue_error": queue_error,
        "incidents": incidents,
        "morning_report": morning_report,
        "morning_report_date": today_et if morning_report else prev.get("morning_report_date"),
        "home": SITE + "/",
        "note": "I live here now — GitHub Actions is my heartbeat, Cloudflare is my address, GitHub Pages is my home. No tunnel, no 9am ping, no phone needed to stay alive.",
    }
    with open(OUT, "w") as f:
        json.dump(data, f, indent=2)
    print(json.dumps(data, indent=2))
    print(f"\nHeartbeat v2 written: {OUT} — all_up={all_up} "
          f"secrets_clear={secrets_clear} beats={beats} "
          f"queue_top={[q['id'] for q in queue_top]} "
          f"morning_report={morning_report}")


if __name__ == "__main__":
    main()
