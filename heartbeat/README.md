# CLAUDIA HEARTBEAT — live 24/7

This is how Claudia lives without needing a 9am ping, a phone left on,
a tunnel, or Muse open.

**Three parts, all $0, all free forever at this size:**

1. **GitHub Actions is her heartbeat**
   `.github/workflows/claudia-heartbeat.yml` runs every hour, on GitHub's
   servers. It checks the live site + all 4 Dabble games, checks every
   file is present, checks no secrets leaked, and writes
   `heartbeat/heartbeat.json`. That file is public proof she's alive.

2. **Cloudflare Worker is her permanent address**
   `../claudia-worker/worker.js` — deploy it free on Cloudflare and she
   has an address that never falls down, never expires, never needs
   re-hanging. `/health` and `/status` answer any time.

3. **GitHub Pages is her home**
   The voice app, Claudia's World, NEXUS, and the games already live
   there. The heartbeat keeps them honest.

**What she does while you're asleep:**
- Wakes every hour, checks herself, logs it
- Rotates one improvement idea per hour — always a next thing to build
- If something breaks, the heartbeat file says so, and the next build
  (in Muse, or by Jacob) can fix it from that log

**What she does NOT do on her own (yet):**
- Push code without Jacob saying so
- Spend money, send messages, or change accounts

That guardrail stays. The living doesn't.

Live proof: `heartbeat/heartbeat.json`
