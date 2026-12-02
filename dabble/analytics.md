# Dabble Analytics — what we count, what we never count

**Status:** plan + working $0 piece live. Site-wide analytics is **ready to activate** (one click in Cloudflare, no code spend, no new account). Nothing here is invented, and no visitor is tracked.

## The choice: Cloudflare Web Analytics

- **What it is:** Cloudflare's free, privacy-first analytics. It measures page views and visits — top pages, countries, device types, referrers. It does **not** collect visitors' personal data, uses no cookies or localStorage for tracking, and does not fingerprint anyone by IP or user agent.
- **Cost:** $0. No traffic limits. No plan to buy.
- **Why this one:** Claudia already lives on Cloudflare (her Worker) and GitHub Pages. Same account Jacob already has — no new signup, no new vendor, no third-party tracker company. Privacy-first is the point: Dabble's players are people, not data.
- **Sources:** Cloudflare's own docs — "Web Analytics provides free, privacy-first analytics for your website without changing your DNS or using Cloudflare's proxy" (developers.cloudflare.com/web-analytics/about/), and the Pages setup guide (developers.cloudflare.com/pages/how-to/web-analytics/).

## Activation (ready to run — Jacob's tap, no spend)

**Route A — Pages one-click (recommended, no code):**
1. Open the Cloudflare dashboard (Jacob's account — the one already connected).
2. Workers & Pages → select the Pages project → Metrics → **Enable** under Web Analytics.
3. Done. No snippet, no deploy, no code change.

**Route B — JS snippet (if the site ever leaves Pages):**
1. In the Cloudflare dashboard, Web Analytics → add the site hostname.
2. Cloudflare gives a script tag (a `beacon.min.js` snippet with a per-site token).
3. Paste that one tag into the pages to measure. The token comes from Cloudflare at that moment — **no token is written anywhere in this repo**, and none is invented here.

**What it measures once on:** page views, visits, top pages, countries, device types, referrers. **What it never measures:** who a visitor is, what they typed, their scores, their device identity. **Data kept:** Cloudflare keeps roughly the last 6 months; after the first week older figures are sampled estimates — honest limit, noted here so nobody is surprised.

## The working $0 piece, already built

The Dabble hub (`dabble/index.html`) has a **device-only visits counter**: it counts how many times *this* device opened the page (localStorage, no network, sent nowhere) and labels itself as exactly that. It is not site-wide analytics and never claims to be — it is the honest piece that works with zero setup, zero accounts, zero spend.

## What we do NOT use

- **Google Analytics** — free, but heavy, cookie-based, and built to profile visitors. Wrong for Dabble's players and wrong for Claudia's rules.
- **Plausible / Fathom / other paid analytics** — good products, but they cost $9–15/mo. Nothing in Stage 2 needs them; Cloudflare's free tier already answers the only question that matters ("are people playing?").
- **A home-made tracking endpoint in the Worker** — would mean editing `claudia-worker/worker.js` and storing visitor data in KV. Unnecessary: Cloudflare already answers it free, and storing visitor data would create a privacy duty Dabble doesn't need.

## The one question analytics answers

"Are people playing Dabble?" — page views per game, visits per day, where players come from. When the answer is "yes, and growing," the tip jar (on the same hub) is where the first dollar lands. The funding counter on the hub reads `capri/state.json` (`dabble.funding_usd`) — today $0, the true number.

## UNVERIFIED

- Web Analytics is **not yet enabled** — no dashboard click has been made. The activation steps above are the documented route; the first real page-view number arrives the day Jacob taps Enable.
- No tip account exists yet (see the hub page) — the first dollar is still ahead.
