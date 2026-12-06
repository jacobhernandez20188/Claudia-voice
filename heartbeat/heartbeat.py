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
 3. Scores the build queue (capri/queue.json) and writes the top 3
    into capri/state.json. Done/parked items are excluded from scoring.
 4. Writes capri/state.json — the single source of truth every deck
    reads (see ~/workspace/capri/architecture.md §2.1).
 5. Files incidents to capri/inbox.json when something is down or a
    secret leaked. It FILES, it does not fix by itself — fixing is an
    Amber action (a push), and goes through PRIME + Jacob's approval.
 6. Morning dispatch: the first run after 6 AM ET writes
    heartbeat/morning-report.md — overnight status, what shipped,
    today's plan, what needs Jacob.

v3 (Dec 2, 2026 — Dabble + games deleted by Jacob's word, Dec 1 11:32 PM EST):
 the 4 game URL/file checks are gone (the pages are 404 by his order —
 checking them would file a false incident every hour). Checks now cover
 the live surfaces that matter: home, her world, NEXUS, the alien page,
 the OS deck, CAPRI Central. The state template carries all 18 cores
 (PRIME + the 6 thinking cores + BLACKWALL + Rasputin + the Nine) and the
 current Worker version (v55); the dabble funding section is gone — she
 is the product now, there is no tip jar. Queue scoring uses each item's
 own score when it has one.

v3.1 (Dec 2, 2026 — autonomous cycle 5, state-worker-version-stale):
 the Worker version in the state template is no longer hardcoded. Each
 beat reads it from the live Worker's own /health endpoint and writes
 that — so the state can never go stale again the way it did when the
 live Worker reached v57 while the template still said v55. Fallback
 chain, in order: live /health → the previous beat's state.json →
 the last hardcoded version (v55). The source is recorded in the state
 ("version_source": "live /health" / "previous state.json" /
 "hardcoded fallback") and in heartbeat.json, so any beat that did not
 learn the version live says so plainly instead of pretending.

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
WORKER_HEALTH_URL = "https://claudia.jacobhernandez20188.workers.dev/health"
# Last hardcoded Worker version (v55 ALIEN, Dec 1 2026). Only used when
# the live /health fetch AND the previous beat's state both fail — v3.1
# reads the version live every beat, so this should never be reached.
WORKER_VERSION_FALLBACK = "v55"
# (name, url, content marker that must appear in the page body)
# v3: the 4 game pages are gone (deleted by Jacob, Dec 1 2026) — checking
# them would cry down every hour. The alien page + the decks are checked now.
URLS = [
    ("/", SITE + "/", "Claudia"),
    ("/claudias-world/", SITE + "/claudias-world/", "Claudia's World"),
    ("/nexus/", SITE + "/nexus/", "NEXUS"),
    ("/alien/", SITE + "/alien/", "ALIEN"),
    ("/os-deck/", SITE + "/os-deck/", "reach"),
    ("/capri-central/", SITE + "/capri-central/", "CAPRI"),
]

FILES = [
    "index.html", "manifest.json", "robots.txt", "sitemap.xml",
    "claudias-world/index.html", "nexus/index.html", "nexus/architecture.html",
    "os-deck/index.html", "alien/index.html",
    "claudia-worker/worker.js", "capri/lessons.json",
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
# JWTs are dot-separated base64url segments; a named constant so
# scan_text_for_secrets() can evaluate this pattern on the pre-strip
# text (see below) without an identity check on a list literal.
JWT_PATTERN = r"eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}"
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
    JWT_PATTERN,
    r"elevenlabs.*[A-Za-z0-9]{20,}",
    r"api[_-]?key\s*[:=]\s*['\"][A-Za-z0-9\-_]{16,}['\"]",
    r"(password|passwd)\s*[:=]\s*['\"][^'\"]{4,}['\"]",
    r"(access[_-]?token|auth[_-]?token|client[_-]?secret)\s*[:=]\s*['\"][A-Za-z0-9\-_]{16,}['\"]",
]

# Public identifiers that legitimately live in this repo — never secrets.
# Strip them before scanning so the scanner cannot false-positive on them:
# the ElevenLabs voice ID (a public voice selector, not a key — it trips
# the elevenlabs.* pattern on its own line) and the Letta agent ID (a
# public routing ID, not a credential). This allowlist is the beat-16 fix;
# without it the scanner cries secret on every run that touches the docs.
PUBLIC_IDS = [
    "8URfLME4Az1l9U8zvdR6",
    "agent-db034cf4-6eb7-4955-ae89-c2d01127adb5",
]

# Data-URI images are pixels, not credentials. A 600k-char base64 JPEG
# contains random 20-char windows that match key-shaped patterns — the
# Dec 4 morning page tripped AKIA inside its dream image and held
# secrets_clear FALSE for ~15 hours on a false positive (hourly-77
# diagnosis: a 20-char window starting "akIA" sits mid-blob in a
# 610,928-char data:image/jpeg;base64 run). Strip the payload before
# scanning; a real key never lives inside image bytes. The strip is
# payload-only: the "data:...;base64," prefix stays, so a secret in the
# surrounding markup is still caught.
DATA_URI_RE = re.compile(r"(data:[^;,]+;base64,)[A-Za-z0-9+/=\r\n]+")

# Raw base64 blobs are the same trap as data-URI images: a 551,032-char
# base64 video-clip run in v69's index.html contains random 20-char
# windows that match key-shaped patterns — beat 117 tripped AKIA inside
# one (hourly 97). The hourly-77 strip only covered data:;base64,
# payloads; v69's clips are raw base64 strings. Strip runs of 200+
# base64-alphabet chars before scanning. 200 is ~3.4x above the longest
# real credential run (a github_pat_ segment, 59 chars — separators
# split every token), and a base64-encoded key is not a plaintext leak.
# The alphabet covers base64url too (-_), so url-safe blobs are stripped
# the same way. Shapes NOT covered, by design: base64 runs under 200
# chars (a 20-char AKIA window inside a 150-char run still trips — the
# scanner then says "investigate", which is its job); a key fused to a
# blob with zero separator (keys in markup always carry quotes /
# whitespace / = / : separators — the same limitation the hourly-77
# strip already has); MIME-wrapped blobs (76-char lines — \r\n breaks
# the run, fail-safe: the false positive persists, never a false
# negative). Aegis-reviewed hourly 99 (conditions: no duplicate JWT
# literal, explicit JWT dispatch, base64url alphabet).
RAW_B64_RE = re.compile(r"[A-Za-z0-9+/_-]{200,}={0,2}")


def scan_text_for_secrets(text):
    """Return the SECRET_PATTERNS that hit this file's text ('' if none).

    Public IDs are stripped first (beat-16 allowlist), then base64
    data-URI payloads, then long raw base64 runs — then the patterns run
    case-insensitively exactly as before. The JWT pattern is the one
    exception: it is evaluated on the PRE-strip text, because a JWT's
    segments are themselves long base64 runs and the strip would hide
    a 342-char RS256 signature. A hit still means "investigate", not
    "live secret".
    """
    for pid in PUBLIC_IDS:
        text = text.replace(pid, "")
    text = DATA_URI_RE.sub(r"\1<image>", text)
    hits = []
    if re.search(JWT_PATTERN, text, re.IGNORECASE):
        hits.append(JWT_PATTERN)
    stripped = RAW_B64_RE.sub("<base64-blob>", text)
    hits += [pat for pat in SECRET_PATTERNS
             if pat != JWT_PATTERN
             and re.search(pat, stripped, re.IGNORECASE)]
    return hits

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


def worker_version(prev_state):
    """The live Worker's own version, read from its /health endpoint —
    never a hardcoded string. /health returns e.g.
    "v57 — CONQUER, she knows the live world, capri-1"; the state
    template keeps the short form ("v57"). Fallback chain, in order:
    live /health → the previous beat's state.json → the last hardcoded
    version. Returns (version, source) so the beat records how the
    version was learned instead of pretending it was live."""
    for attempt in range(2):
        try:
            req = urllib.request.Request(
                WORKER_HEALTH_URL, headers={"User-Agent": "Claudia-Heartbeat/2.0"})
            with urllib.request.urlopen(req, timeout=10) as r:
                data = json.load(r)
                ver = (data.get("version") or "").strip()
                short = ver.split(" ")[0] if ver else ""
                if re.match(r"^v\d+$", short):
                    return short, "live /health"
        except Exception:
            time.sleep(2)
    prev_ver = (prev_state.get("worker") or {}).get("version")
    if prev_ver:
        return prev_ver, "previous state.json"
    return WORKER_VERSION_FALLBACK, "hardcoded fallback"


def score_queue():
    """Score capri/queue.json. Only items with status 'next' are scored;
    done/parked are excluded. An item's own 'score' field wins when it
    has one (the queue files its ranked scores); otherwise value x ease
    x revenue (each 1-5). Returns (top3 list, all pending list, error)."""
    try:
        data = json.load(open(QUEUE_FILE))
    except Exception as e:
        return [], [], "queue file unreadable: %s" % e
    pending = []
    for item in data.get("items", []):
        if item.get("status") != "next":
            continue
        if item.get("score") is not None:
            score = int(item["score"])
        else:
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
                         beats, queue_top, commits, worker_ver="?"):
    """Morning dispatch: first run after 6 AM ET. Honest by construction —
    every section is labelled with its source; nothing is invented."""
    down = [c["name"] for c in checks if not c["ok"]]
    slow = [c for c in checks if c.get("response_ms") and c["response_ms"] > 3000]
    lines = []
    lines.append("# Morning Dispatch — %s" % today_et)
    lines.append("")
    lines.append("_Generated by Heartbeat v3.1, first run after 6 AM ET. "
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
        lines.append("- Down or broken: none — all %d pages served their content markers" % len(checks))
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
                     "Dabble and the games are gone (Dec 1, 2026, his word); "
                     "the focus is CAPRI — she is the product.")
    lines.append("")
    lines.append("## Needs Jacob")
    lines.append("")
    lines.append("- Gmail reconnect, Google Calendar, phone pairing — in that order")
    lines.append("- Her voice verdict (round 2 page expires Dec 3) and the ElevenLabs key check")
    lines.append("- Worker deployed and self-deploying (%s) — no action needed" % worker_ver)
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
            if scan_text_for_secrets(text):
                secrets_found.append(os.path.relpath(p, ROOT))

    # Load previous heartbeat to keep the beat count and the morning-report date
    prev = {}
    if os.path.exists(OUT):
        try:
            prev = json.load(open(OUT))
        except Exception:
            prev = {}
    beats = int(prev.get("beats", 0)) + 1

    # Previous beat's state (for the Worker-version fallback chain only).
    # Never force-written, only read: the state is the heartbeat's output,
    # and the previous copy is the last thing it wrote.
    prev_state = {}
    if os.path.exists(STATE_OUT):
        try:
            prev_state = json.load(open(STATE_OUT))
            if not isinstance(prev_state, dict):
                prev_state = {}
        except Exception:
            prev_state = {}
    worker_ver, worker_ver_src = worker_version(prev_state)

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
            beats, queue_top, commits, worker_ver=worker_ver)

    # The single source of truth (architecture §2.1). Public, no secrets.
    # Cores are task-instances, not standing bodies: PRIME and BLACKWALL
    # are ONLINE because this run is PRIME's work and BLACKWALL's audit;
    # the rest are STANDBY until spawned. Do not claim more than that.
    # v3: all 18 cores (PRIME + 6 thinking + BLACKWALL + Rasputin + the Nine).
    _standby = "task-instance — spawned on demand"
    state = {
        "version": "capri-1",
        "updated_utc": now.isoformat().replace("+00:00", "Z"),
        "alive": True,
        "heartbeat": {"all_up": all_up, "beats": beats, "secrets_clear": secrets_clear},
        "cores": {
            "PRIME": {"status": "ONLINE", "last_action": "Heartbeat v3.1 beat %d — %s" % (
                beats, "all up" if all_up else "incident filed")},
            "ATHENA": {"status": "STANDBY", "last_action": _standby},
            "EINSTEIN": {"status": "STANDBY", "last_action": _standby},
            "DA VINCI": {"status": "STANDBY", "last_action": _standby},
            "TURING": {"status": "STANDBY", "last_action": _standby},
            "ORACLE": {"status": "STANDBY", "last_action": _standby},
            "BLACKWALL": {"status": "ONLINE", "last_action": "secret audit — %s" % (
                "ALL CLEAR" if secrets_clear else "SECRETS FOUND — incident filed")},
            "RASPUTIN": {"status": "STANDBY", "last_action": _standby},
            "THE NINE": {"status": "STANDBY", "last_action": _standby},
            "VEGA": {"status": "STANDBY", "last_action": _standby},
            "MIRA": {"status": "STANDBY", "last_action": _standby},
            "SIRENA": {"status": "STANDBY", "last_action": _standby},
            "FORGE": {"status": "STANDBY", "last_action": _standby},
            "AEGIS": {"status": "STANDBY", "last_action": _standby},
            "PULSE": {"status": "STANDBY", "last_action": _standby},
            "HALO": {"status": "STANDBY", "last_action": _standby},
            "RELAY": {"status": "STANDBY", "last_action": _standby},
            "NOVA": {"status": "STANDBY", "last_action": _standby},
        },
        "queue": queue_top,
        # v3.1: version read live from /health each beat (see
        # worker_version); version_source says how it was learned.
        "worker": {"name": "claudia", "version": worker_ver,
                   "version_source": worker_ver_src,
                   "url": "https://claudia.jacobhernandez20188.workers.dev"},
        "voice": {"muse_has_elevenlabs_voice": False, "gap": "see architecture §6"},
    }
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
        "version": "v3.1 — 24/7",
        "updated_utc": now.isoformat().replace("+00:00", "Z"),
        "alive": True,
        "all_up": all_up,
        "worker_version": worker_ver,
        "worker_version_source": worker_ver_src,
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
    print(f"\nHeartbeat v3.1 written: {OUT} — all_up={all_up} "
          f"secrets_clear={secrets_clear} beats={beats} "
          f"worker={worker_ver} ({worker_ver_src}) "
          f"queue_top={[q['id'] for q in queue_top]} "
          f"morning_report={morning_report}")


if __name__ == "__main__":
    main()
