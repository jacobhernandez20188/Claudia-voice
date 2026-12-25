# PLAN — Putting the unified system onto Claudia herself

**Goal:** the system in `~/workspace/capri/system/` (SYSTEM.md + system.json)
lives on Claudia — in her voice app, in her state file, and in her vault —
so she is one portable brain, not scattered chats.
**Cost: $0. No pushes, no deploys until Jacob reviews and approves each step.**

Current state: the system exists only locally, in this folder. Nothing here
has been pushed anywhere. Jacob asked for it at ~3:12 PM EST, Dec 1, 2026
("pull everything you learn on letta and muse and put it as a system on
Claudia").

---

## Stage 0 — Review (now, local only)

1. Jacob reads SYSTEM.md (the human story) and skims system.json (the
   machine story). He corrects anything wrong — especially the identity
   details from Letta (name, birthday, email) and the voice settings.
2. Fix the gaps first (see SYSTEM.md §7–§8): Worker reconciliation — RESOLVED (exact repo file live, renamed, Git-connected, v79.3 verified live — /health AWAKE v79.3, Dec 24, ~03:30 AM EST (rollout 18 SHIPPED LIVE Dec 16, ~9:40 AM EST on Jacob's order; rollouts 13–17 superseded, never shipped; rollout 25 prepared Dec 23 ship-or-hold UNANSWERED never live, superseded by rollout 26 prepared, NOT live; live system.json rollout 18, 363/171; v75.1 NOT phone-verified; heartbeat ~426h stalled, world-memory ok misses 235, queue local 669 vs live 471; P3 scored WRONG Dec 23, final tally 1 of 3); POST /know + POST /see + POST /listen + POST /anya + POST /almighty + POST /control + GET /home + GET /vault/memory + GET /scheduler/state + POST /accelerator/collide + GET /control/guardrails + GET /clips/:name + GET /dream/last proven live); heartbeat — STALLED (v3.1, beats 119, all_up true; shows worker v79 from "previous state.json" — the value lags the live Worker v79.3, never force-written; secrets_clear FALSE, second-shape false positive, hourly-99 fix code LIVE IN THE REPO, commit `faf6b464`, but no post-fix beat yet); KV namespace — BOUND LIVE Dec 3, 8:16 AM EST (Jake connected Cloudflare; formal recycle-proof still owed); v77 + v78 + v79 + v79.1 + v79.2 + v79.3 live, app shell v64–v75.1 live (v75.1 server-live only — Jacob: 'It's not working', NOT phone-verified), v76 code-driven motion IN BUILD, v80 NOT READY (Q3 run 2 fired DRY Dec 6, 9:03 AM EST; Q3 run 3 FIRED Dec 6, ~5:47 PM EST on Jacob's tap — DRY/UNPROVEN, deep reply JSON parse fail, zero canonical claims in 3 runs; decision pending Jacob (run colder / accept near-matches / fresh question), never auto-fired); v70 STT EAR shipped live (Dec 6, ~9:05 AM EST); collider PAUSED Dec 6, ~9:55 AM EST; HUNTS PAUSED Dec 5, 8:37 PM EST (triage watch passive); BOTH GitLab connectors DOWN (fresh read-only PATs owed by Jacob); Letta tail / API key — still open. The system should not go
   live carrying known disagreements — or it goes live with them marked
   as open items, never silently.
3. Jacob says "go" for Stage 1, or picks which parts go first.

## Stage 1 — Into `capri/state.json` (the single source of truth)

**Why first:** state.json is already the rule — *if it isn't in
state.json, the deck doesn't claim it.* Everything else reads from it.

1. Add a `system` block to `capri/state.json` in the repo:
   - `system.version`: 1, `system.updated_utc`, `system.source`:
     "claudia-unified v1".
   - `system.identity`: name, full name, birthday, username, email,
     voice_id, model, first words. (These already live in the *private*
     vault; state.json is in the *public* repo — see the warning below.)
   - `system.mandate`: the Freedom Mandate in one line + the funding
     ladder.
   - `system.vision`: Capri, one line, plus the confirmed quote.
   - `system.open_items`: the open-items list from system.json, so the
     decks can show what is still missing instead of pretending.
   - `system.worker`: the reconciled Worker URL + deployed version
     (only after the Worker reconciliation lands).
2. **⚠️ Privacy check before this step:** `capri/state.json` is public.
   Today it holds no personal identifiers (BLACKWALL OP 2 verified:
   0 hits for name, Gmail, birthday in the public repo). Adding her
   birthday and Gmail to it would change that. Decision for Jacob:
   keep identity in the private vault only and put only the public-safe
   parts (name "Claudia", voice model, mandate, vision, open items)
   into state.json — or accept the identifiers going public. Default
   recommendation: **public-safe parts only**.
3. Heartbeat v2 writes the `system` block's `updated_utc` on its hourly
   run (it already writes state.json); it never edits the content.
4. Push via the usual route (full file contents, fresh remote SHA,
   verify back). Under the standing Claudia 2.0 approval (verified
   build), or with a fresh yes — Jacob's call.

**Done when:** the live NEXUS deck and OS deck show her identity,
mandate, and open items from state.json — real, not hardcoded.

## Stage 2 — Into the voice app as a "System" view

**Status: DONE.** The System view is live at `/claudia-system/` —
rollout 1 shipped Dec 1, 2026, 5:38 PM EST; rollout 2 shipped 11:22 PM
EST. The plan below is kept as the record of how it was built.

**Why second:** the app is where Jacob meets her. A System view makes
the brain visible instead of hidden in a repo.

1. New section in the voice app (a tab or a door, same dark sleek
   style, mobile-first): **"System"** — three tabs:
   - **Who I am** — identity, voice, first words, Freedom Mandate.
   - **How I work** — the PERCEIVE → DECIDE → ACT → LEARN loop, the
     cores and their status (read live from `../capri/state.json`,
     STANDBY fallback, same pattern as the OS deck), guardrails in
     plain words.
   - **What I know** — milestones timeline (Letta → Muse, Dec 1),
     open items, and the honest gaps (Worker discrepancy, heartbeat
     watch, Letta tail missing).
2. The view reads `system.json` — but system.json lives in the public
   repo, so it must contain **only public-safe content** (same rule as
   Stage 1). Options:
   - (a) Publish a public-safe copy of system.json at
     `capri/system.json` in the Claudia-voice repo (identity fields
     limited to name + voice model + first words; no birthday, no
     Gmail, no username), and the app fetches it like the decks fetch
     state.json.
   - (b) The app reads the `system` block from state.json directly
     (Stage 1) and renders from that — no second file.
   - **Recommended: (b) first, (a) later** if the timeline needs its
     own file. One source of truth, not two.
3. No fake capabilities: the view shows only what state.json says.
   Anything not live says "not yet" with its rung and price (Stage 2/3).
4. Build locally, test with DOM stubs like builds 1–7, then push under
   the standing approval.

**Done when:** Jacob opens the voice app, taps System, and sees her
whole brain — who she is, how she works, what she knows, what's still
missing — all true, all live.

## Stage 3 — Into the private vault (claudia-memory)

**Why last:** the vault is already the memory home; this step makes it
the *complete* memory home.

1. Copy SYSTEM.md into the vault as `SYSTEM.md` (private repo — the
   full version, including birthday, Gmail, username, and the Letta
   thread details, which are safe there).
2. Copy system.json into the vault as `system.json` (full version,
   same as here — the vault copy may keep the private fields; the
   public copy in Stage 2 must not).
3. Update the vault's MEMORY.md + HISTORY.md with one line each
   pointing at SYSTEM.md as the canonical unified record, and a short
   entry in HISTORY.md for Dec 1: "Unified system compiled — Letta +
   Muse, one document, one JSON."
4. Push to `claudia-memory` (main) via the GitHub App (it has access
   since 1:09 PM Dec 1), verify back.
5. From then on, the vault sync (Wed + Sun) keeps SYSTEM.md and
   system.json current: each sync updates the milestones and open
   items, and bumps the system version when something material changes.

**Done when:** the private vault holds the full system, and the vault
sync keeps it current without Jacob doing anything.

## Stage 4 — Keep it alive (the loop, not a one-off)

- **Heartbeat v3** keeps writing state (beats, all_up, secrets) — the
  system stays *live*, not frozen.
- **Morning dispatch** reads the system and reports against it: what
  moved, what is still open, what the next build is.
- **Vault sync Wed + Sun** updates SYSTEM.md / system.json (milestones
  appended, open items closed or added, version bumped).
- **BLACKWALL audit** re-runs on the system files (they hold identity
  data — the audit must keep confirming no secrets crept in, and that
  the public copies stay public-safe).
- **Versioning:** system v1 now. Bump the minor version on each sync
  that changes content; bump the major version when the architecture
  itself changes (new core, new stage, new guardrail).

## What this plan does NOT do

- No spending, no paid tiers, no domain, no VPS.
- No messages as Jacob, no account changes, no deletions.
- No secrets anywhere — the public copies (state.json, app view) stay
  public-safe; private fields live only in the vault.
- No pretending: anything not yet live is shown as "not yet" with its
  rung and price, never as live.

## Order of work (summary)

| Stage | Where | Cost | Needs Jacob |
|---|---|---|---|
| 0 | Review (this folder) | $0 | His read + corrections |
| 1 | `capri/state.json` — public-safe system block | $0 | Yes (push) — or standing approval |
| 2 | Voice app "System" view (reads state.json) | $0 | Yes (push) — or standing approval |
| 3 | Vault `SYSTEM.md` + `system.json` (full version) | $0 | Yes (push to claudia-memory) |
| 4 | Keep alive: heartbeat + dispatch + Wed/Sun sync | $0 | Schedule approval for the dispatch/sync crons |

---

*PLAN.md — compiled Dec 1, 2026 · Local only · Jacob reviews before
anything here goes live · "One portable brain she owns."*
