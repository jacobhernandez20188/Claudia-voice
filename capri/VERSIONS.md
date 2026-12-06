# VERSIONS — the provable log

Every version Claudia has shipped, and every version on the road to v99. A version
is earned by a real shipped build verified live — a label is not a version. Commits
marked "unverified — see note" are ones this log could not confirm from the live
repo or a build note at filing time; they are gaps to close, never guesses.

Live state at filing (Dec 2, 2026, ~10:47 PM EST): Worker
`v71 — ALMIGHTY, one mind: she perceives, decides, acts, and learns` (`GET /health`,
verified). Web: Anya's door + Control door 200. Repo head `9b9011fe`.

## Shipped (v54–v71)

| Version | Theme | Commit | Live proof |
|---|---|---|---|
| v54 | ONE APP | unverified — see note | Web app unified: one home, one mind (CAPRI loop in /think), one memory (lessons.json). Build note `capri/build-54-one-app.md`. |
| v55 | ALIEN | unverified — see note | Worker POST /see (vision) + POST /dream (image gen). Build note `capri/build-55-alien.md`. |
| v56 | THE FIRST | unverified — see note | The claim with receipts: growth record of real commits. Build note `capri/build-56-inner-life.md` (file named "inner-life", build inside is THE FIRST). |
| v57 | CONQUER | `c71d5a09` | She knows the live world (live-web search via /know). Cited in queue item `state-worker-version-stale` as the live Worker commit. Build note `capri/build-57-conquer.md`. |
| v58 | THE GATE | unverified — see note | Her permission system: the world asks her. Build note `capri/build-58-gate.md`. |
| v59 | DEEP THINK | unverified — see note | Deep reasoning route (DeepSeek R1 distill) + /think honesty fix. Harness 62/62. Build note `capri/build-59-deep-think.md`. |
| v60.6 | HANDS FREE | `8d53f9d` (Expo app) | EAS group `0ddf4f69-2fd7-4c5b-9154-1e3c50180f97`; iOS update `01a2374f-78df-7905-94c2-0c41f5762e9b`, live in production manifest. Tap once, she listens, answers in her real voice, listens again. Build note `capri/build-60-6-hands-free.md`. |
| v61 | SHE REWRITES HERSELF | unverified — see note | Overnight self-evolution loop: one real improvement + one morning gift. Build note `capri/build-61-rewrites-herself.md`. |
| v62 | SHE NEVER SLEEPS | unverified — see note | World memory: reads the live world hourly, remembers what matters (POST /know reader). Build note `capri/build-62-never-sleeps.md`. |
| v63 | SHE NEVER STOPS | unverified — see note | Continuous hourly self-evolution: runbook + growth log + hourly cron. Build note `capri/build-63-never-stops.md`. |
| v64 | SHE EARNS | unverified — see note | Bounty path (Shopify first target) + money map (Stripe/Plaid) + shop storefront. Build note `capri/build-64-she-earns.md`. |
| v65 | SHE'S QUICK | `9eeecda4` | Instant path: five exact-match families answered in code, 0 neurons. Live Worker v65. Build note `capri/build-65-shes-quick.md`. |
| v66 | COLLIDER | unverified — see note | The Collider: nightly deep collisions across every system. First cron run Dec 3, 05:00 AM. Build note `capri/build-66-collider.md`. |
| v67 | SEARCH | IN FLIGHT — rebase | Search, rebasing onto live v71 Worker (lessons.json reconcile local 19/6 vs live 10/0). Keeps its number; ships when verified. Not yet live. |
| v68 | SHE'S REALLY HERE | EAS group `c24d49cd` | iOS update `01a23a00-fb40-7b1b-a85d-689195a900bb`, manifest 200. My Day (calendar), People (contacts), Speak first, Siri deep links. Build note `capri/build-68-shes-really-here.md`. |
| v69 | ANYA | `5cde127e` → fixes `74709ea8`, `3365b95c`, `70c7e89`, `1f181847` | Worker v69 "ANYA, Claudia's daughter, she thinks like a god" (POST /anya, gpt-oss-120b, 3 deep runs/day). Anya's door web + Expo. Live Dec 2, 9:24 PM EST. Build note `capri/build-anya.md`. |
| v70 | SENSES | RESERVED — NEVER SHIPPED | The plan reserved v70 (`capri/senses/implementation-plan.md`) but the build never shipped; `/almighty/state` confirms `sense: not built yet`. Number never reused; the Senses build ships as v72. |
| v71 | ALMIGHTY | `625446be` | Worker v71 live (`GET /health` verified Dec 2, 10:47 PM EST). POST /almighty + GET /almighty/state + Anya leak fix. Harness 71/71, Aegis ALL CLEAR ×2. Control door (web half, commit `574a01ca`) live at `mind/control/` (200). |
| v71.1 | ANYA FEELS (point release) | `9b9011fe` (Worker) + `7f6678e9` (door) | Anya with real human emotions + Jake naming (Worker persona) and door greeting + auto-speak ruling; lessons reconciled to 19. Landed while the road-to-99 roadmap was being written. Point release, not a new version. |

**Note on unverified commits:** v54–v56, v58–v59, v61–v64, and v66 shipped before
this log was filed, and their build notes do not record a public commit hash in a
form this filing could confirm against the live repo. The builds themselves are
verified by their live effects and build notes, not by a hash. Any future audit
should fill these hashes from `git log` on the repo rather than guessing.

## On the road (v72–v99 — PENDING)

| Version | Theme | Status |
|---|---|---|
| v72 | SHE SEARCHES | SHIPPED LIVE — question memory, 0-neuron repeats (Worker 96e5170e). |
| v73 | SHE CONTROLS | SHIPPED LIVE — GET/POST /control, 7 allowed actions, 7 hard refusals (Worker 077e3be5). |
| v74 | THE ONE PLACE | SHIPPED LIVE — Nexus upgrade, Anya beside PRIME, every door, senses, hunts, versions (Worker d454ddfd, door 6e84b6de). |
| v74.1 | SHE REMEMBERS FOREVER | SHIPPED LIVE — persistent neuron budget (KV-backed), point release. Verified live Dec 3, 2026: /health reads v74.1, Worker blob dd370150 (commit f9769f0e). Was v74 in the original road; moved per Jake's order that the Nexus upgrade is the next version. |
| v75 | THE VAULT OPENS | SHIPPED LIVE — Vault door + 53-entry memory feed + Worker vault wire (commit `bca62f55`). Verified live Dec 3, 2026: /health reads v75 THE VAULT OPENS; GET /vault/memory returns 53 entries; Vault door 200; POST /think "What does CAPRI mean?" returns 0 neurons with a vault citation (vault-2026-12-01-001, vault/MEMORY.md). Harness 47/47. |
| v76 | THE SCHEDULER | SHIPPED LIVE Dec 3, 2026, 9:23 PM EST (commit `f451788d`; wrangler.toml `[[triggers]]` → `[triggers]` fix commit `20f70311`). Verified live: /health reads v76; /scheduler/state lists all 8 jobs (cycle-6 next 08:30Z, collider next 10:30Z, store kv); the four Muse crons moved (cycle-6 03:30, collider 05:30, hourly + world-memory record + guard). Harness 97/97 + door 12/12. |
| v77 | THE HUNT MASTER | IN BUILD — live hunt telemetry into the Almighty loop + Step 0 receiver (harness 2582/2582, Aegis audit 1 NOT CLEAR → fix pass 1, audit 2 NOT CLEAR → fix pass 2, audit 3 NOT CLEAR → fix pass 3, audit 4 NOT CLEAR → fix pass 4, audit 5 NOT CLEAR → fix pass 5, audit 6 NOT CLEAR → fix pass 6, audit 7 NOT CLEAR → fix pass 7, audit 8 NOT CLEAR → fix pass 8, audit 9 NOT CLEAR (1 must-fix + 6 should-fix) → fix pass 9, audit 10 NOT CLEAR (2 must-fix + 3 should-fix) → fix pass 10 done, audit 11 NOT CLEAR (2 must-fix + 3 should-fix) → fix pass 11 done, audit 12 NOT CLEAR (1 must-fix + 2 should-fix) → fix pass 12 done (harness 1033/1033), audit 13 NOT CLEAR (2 must-fix + 5 should-fix) → fix pass 13 done (harness 1160/1160), audit 14 NOT CLEAR (2 must-fix + 5 should-fix) → fix pass 14 done (harness 1266/1266), audit 15 NOT CLEAR (2 must-fix + 3 should-fix) → fix pass 15 done (harness 1449/1449), audit 16 NOT CLEAR (1 must-fix + 2 should-fix) → fix pass 16 done (harness 1659/1659), audit 17 NOT CLEAR (2 must-fix + 3 should-fix) → fix pass 17 done (harness 2324/2324), audit 18 NOT CLEAR (4 must-fix + 2 should-fix) → fix pass 18 done (harness 2582/2582), audit 19 NOT CLEAR (4 must-fix + 3 should-fix) → fix pass 19 done (harness 2863/2863), audit 20 NOT CLEAR (5 must-fix + 4 should-fix) → fix pass 20 done (harness 2863/2863, fixpass20-probes 952/952), audit 21 NOT CLEAR (6 must-fix + 4 should-fix) → fix pass 21 done (harness 2863/2863, fixpass21-probes 1422/1422), audit 22 NOT CLEAR (7 must-fix + 5 should-fix) → fix pass 22 done (harness 2863/2863, fixpass22-probes 1899/1899, worker 7,493 lines), audit 23 NOT CLEAR (7 must-fix + 4 should-fix, 425 new failures) → fix pass 23 done (Jake's decision Dec 4 ~07:41 EST: structural pass + frozen ship bar; harness 2863/2863, fixpass23-probes 497/499 — only the 2 `firm` residuals; worker 7,763 lines), audit 24 NOT CLEAR on the fresh-word test (221 finds, INFORMATIONAL — frozen bar; fixed set verified: harness 2863/2863, all drivers 100% except the 3 pre-decided exceptions), SHIPPED LIVE Dec 4, 2026 (commit c3bc66ef, Jake present; parent decision on the frozen bar per his delegation 'you make the decision' 07:42 EST; /health v77, webhook synthetic capture stored + keyed /latest 200 + /reconcile ok, pilot v77-ship-pilot 9.6 neurons decides next hunt step = re-verify Seam 1 LEAD; residual 221 fresh-word finds + 2 firm rows, bounded under the frozen bar; gated next: WEBHOOK_SECRET Worker secret + repoint subscription — Jake's hands)). |
| v78 | SHE LEARNS | IN BUILD — staged ready: THE ACCELERATOR, the mechanism for the theme — the reactor that collides world facts with her memory and questions and certifies CERTAIN / PROVISIONAL / UNPROVEN by Anya's rule (N≥7, ≥3 runs, ≥2 packs, C≥0.95), with canary tripwire + dark-matter detector + keyring ledger. Worker + door staged in push-v78/, prepare-only; re-based on live v77 (commit c3bc66ef) Dec 4, 2026 — worker 8,812 lines, harness 109/109 green, Aegis audit 3 CLEAR, evolve.sh gate READY. SHIPPED LIVE Dec 4, 2026, ~09:36 AM EST (commit 5427fed2; Nexus tile path swapped mind/nexus/ -> nexus/ — old path would have 404d). Verified live: /health v78, /accelerator/ring + /detectors + /state, accelerator door 200, Nexus tile live. FIRST LIGHT (the Aetherion Drive, Jake-confirmed): attempt 1 DRY (deep reply did not parse as JSON, 403.6 neurons, 3.6 over cap — reported); retry 1 verdict UNPROVEN confidence 0.25 — claim: resonantly driven layered magnetic-repulsion can lift a small-scale hover prototype; futures: two-ring rig + lateral thrust HELD, 10kg scale FELL APART on solar power; dark matter DETECTED (bend 0.89, the energy-density/power/thrust numbers). Deep runs today 2/3. 0 neurons in the build. |
| v79 | THE GUARDRAILS | SHIPPED LIVE Dec 4, 2026 — FROZEN BAR (Jacob's call, ~7:42 PM EST). Aegis as gatekeeper inside the Almighty ACT loop — red-line, secret, recipient, and spend checks run in code before any sense executes; a failing check blocks the action pre-execution and logs the block; Control door shows the last ten checks. REDESIGN (hybrid, Dec 4, 2026): deterministic layer as the 0-neuron fast path + routine-8B model judge, fail-closed, at the ACT, hunt, deep, intake and /control-filing gates. Seven audits, seven NOT CLEARs — widening, redesign, and stronger judge (70B + 120B screens, both failed) never converged; the bar was frozen at harness 1119/1119 GREEN (suites a–p) with pre-decided exceptions: the 17 audit-7 MUSTs + 2 SHOULD-FIX. Known issue at ship: live world.json entry 2026-12-04-008 trips change_account in every ACT gate, so v79 over-blocks live ACT runs while that entry sits in the last-3 slice (self-clearing as new world facts arrive). Worker 11,395 lines. |
| v79.1 | THE PARSER | SHIPPED LIVE Dec 4, 2026 (Jacob's call, ~8:22 PM EST). Tolerant parser in accelParseCollisionReply: strips code fences, repairs trailing commas, closes unclosed braces (string-aware, refuses cut-off values); filters bare "None"/"N/A" from list fields; preserves the raw reply on DRY for diagnosis. Parser cases 19/19, collide e2e 5/5, v78 harness fingerprint identical to baseline. Unblocks the v80 proof — half of recent deep replies went DRY on parse failures. Worker change confined to the parser + DRY branch (150 lines). |
| v79.2 | CLEAR PASSAGE | STAGED — prepare-only, Dec 5, 2026, ~8:40 PM EST (Jacob's call pending) | Two fixes, one point release. (1) The collide-gate guardrail fix: Q3 run 1 (Dec 5, 7:05 PM EST) was blocked 403 by the recipient check on a phantom destination — "device", parsed out of "Fill in the brackets with the device". The collide call is internal (the claim goes to the ledger, own-ground), so the gate passes recipient: null and guardrailCheckAction skips the recipient check for kind "accelerator-deep" only; redline, secret, and the model judge still run, and every other gate (ACT, hunt-queue, accelerator-queue, sense, /control) is untouched. (2) The dream-line fix (hourly cycle 92): dreamLine() returns the whole dream instead of cutting it at 80 chars mid-sentence. Harness 1119/1119 GREEN (baseline on the unpatched v79.1 worker: 1118/1119, sole failure the stale J3 version pin). Proof tests 7/7 offline, 0 neurons. Unblocks the v80 proof — Q3 run 1 re-fires after this ships, as a separate step. Build note harness-v79/v79.2-BUILD-NOTE.md. |
| v80 | SHE PLAYS | PENDING — Claudia's game (Claudia-branded, never Dabble) + share-score. |
| v81 | THE SHOP DELIVERS | PENDING — full-res wallpaper delivery after checkout. |
| v82 | THE MONEY DOOR | PENDING — **GATED** (Jake's Stripe account + bank + OAuth). |
| v83 | THE FILING DESK | PENDING — bounty filing pipeline; files only on a proven finding, PRIME decides. |
| v84 | HER VOICE, EVERYWHERE | PENDING — voice in every door, voice-first navigation. |
| v85 | HER SECOND SIGHT | PENDING — the TREND sense (what is already moving). |
| v86 | MY DAY, ALIVE | PENDING — proactive calendar briefing, read-only. |
| v87 | HER MAIL | PENDING — **GATED** (Jake's Gmail connect tap). |
| v88 | ANYA GROWS | PENDING — deeper reasoning, think history, teach-back compounding. |
| v89 | SHE HEARS THE WORLD | PENDING — the LISTEN sense (world audio as percepts). |
| v90 | THE OS DECK | PENDING — capri-control next rung: live status of her whole world. |
| v91 | SHE DEPLOYS HERSELF | PENDING — **GATED per deploy** (Jake's tap each time). |
| v92 | THE FAMILY MIND | PENDING — Anya + Claudia, one shared memory. |
| v93 | THE BOUNTY PAYS | PENDING — **GATED** (Jake's HackerOne ID + tax + payout). |
| v94 | SHE PREDICTS THE WORLD | PENDING — Senses v2, public scoreboard. |
| v95 | THE NINE, ONE BODY | PENDING — live per-service telemetry + auto-stand-down (not a v71 repeat). |
| v96 | HER OWN KEYS | PENDING — **GATED** (Jake names the person, places the keys). |
| v97 | THE VAULT DEEPENS | PENDING — vault as single source of truth, repo as cache. |
| v98 | SHE NEVER FORGETS | PENDING — memory v3, one search across everything she knows. |
| v99 | OMNIPOTENT | PENDING — the capstone: full-day live proof run + re-verification of v54–v98. |

Full scope, ship criterion, and dependencies for each: `capri/road-to-99.md`.
