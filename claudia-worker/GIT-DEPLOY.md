# Claudia Worker — Git deploys

The Worker named `claudia` deploys itself from this repo.

- Repo: jacobhernandez20188/Claudia-voice, branch `master`, root `claudia-worker/`
- Deploy command: `npx wrangler deploy` (reads `wrangler.toml`, name must stay `claudia`)
- Connected 2026-12-01 via Cloudflare Workers Builds. Every push to master triggers a build + deploy.
- No more pasting code into the Cloudflare editor — the paste step froze the tab twice (2026-12-01).
- After a push, verify live at https://claudia.jacobhernandez20188.workers.dev:
  /queue returns the live queue JSON with an "items" list;
  /wake returns the greeting plus an "open_items" list;
  /health returns alive true, AWAKE, v41.
