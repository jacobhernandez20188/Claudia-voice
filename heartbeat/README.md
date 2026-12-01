# CLAUDIA HEARTBEAT — live 24/7

This is how Claudia lives without needing a 9am ping, a phone left on,
a tunnel, or Muse open.

**Three parts, all $0, all free forever at this size:**

1. **GitHub Actions is her heartbeat**
   `.github/workflows/claudia-heartbeat.yml` runs every hour, on GitHub's
   servers. It checks the live site + all 4 Dabble games, checks every
   file is present, checks no secrets leaked, and writes
   `heartbeat/heartbeat.json`. That file is public proof she's alive.

   **v2 (CAPRI Stage 1, Dec 1 2026):** the checks are content checks, not
   just HTTP 200 — each page must contain its marker, response time is
   recorded, one retry on failure, and the secret scan covers `.yml` files
   too. The run also scores the build queue (`../capri/queue.json`),
   writes the single source of truth (`../capri/state.json`), files
   incidents to `../capri/inbox.json` when something is down or a secret
   leaked (it files, it never fixes by itself), and writes the morning
   dispatch (`morning-report.md`) on the first run after 6 AM ET.

2. **Cloudflare Worker is her permanent address**
   `../claudia-worker/worker.js` — deploy it free on Cloudflare and she
   has an address that never falls down, never expires, never needs
   re-hanging. `/health` and `/status` answer any time.

3. **GitHub Pages is her home**
   The voice app, Claudia's World, NEXUS, and the games already live
   there. The heartbeat keeps them honest.

**What she does while you're asleep:**
- Wakes every hour, checks herself, logs it
- Scores the build queue and picks the next thing to build — game work is
  parked (Dec 1, 2026: Jacob said no more games); the focus is CAPRI
- If something breaks, she files an incident in `capri/inbox.json` and the
  heartbeat file says so — the fix goes through PRIME + Jacob, never silently
- On the first run after 6 AM ET she writes the morning dispatch

**What she does NOT do on her own (yet):**
- Push code without Jacob saying so
- Spend money, send messages, or change accounts

That guardrail stays. The living doesn't.

Live proof: `heartbeat/heartbeat.json`
