# token-launch-radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/zazel76/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![reward](https://make.fun/badge/token-radar-01/zazel76/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

A calibrated token launch radar: it ranks 178 pre-token DeFi protocols by implied launch value, calibrated on the snapshot's own live-token protocols, and gives each one a concrete farm plan in a static offline dashboard.

## Run it

```sh
MAKEFUN_OUTPUT_DIR=out node main.ts --input <path-to-snapshot.json>
```

Requires Node.js 22.18 or later (standard library only, nothing to install). In the grader, `main.ts` reads the sealed snapshot at `/input/snapshot.json` and writes to `/output`. Then open `out/dashboard/index.html` in a browser — it renders with no network.

## The model (`lib/model.ts`, version `calibrated-radar-2`)

Implied launch value is calibrated on the snapshot itself, not on a fixed multiple:

```
implied = TVL × category multiple × momentum × maturity × breadth
```

- **Category multiple** — median mcap/TVL of the snapshot's live-token protocols in the
  same category (128 protocols; global median 0.21x), winsorised to [0.01, 1.5] and
  shrunk toward the global median with weight 10, so a category with one live token
  (e.g. Risk Curators) cannot price the whole board off a single outlier.
- **Momentum** — `1 + 0.35·tanh(clamp(change_7d, -50, 100) / 40)`.
- **Maturity** — `0.65 + 0.35·(1 - exp(-age_days / 540))`; unknown age scores 0.85.
- **Breadth** — `1 + 0.02·min(chains - 1, 10)`.

A separate **farm-priority score** (0–100, tiers S/A/B/C) blends size, momentum, age,
chain breadth and the category's token propensity (share of its protocols that already
issued a token), so "biggest implied launch" and "best to farm next" stay distinct.

**Coverage:** all 40 watchlist protocols plus every rankable pre-token protocol below
the $50M floor — 178 rows total. Rankable mirrors the watchlist definition: no token
recorded, not a wrapped/staked/bridged product, not a CEX, not a versioned pool.
Live-token protocols are shown separately as the calibration set, never ranked.

**Farm plans:** 7 steps per protocol, generated from its category, chains, TVL and age —
core action, second footprint action, weekly cadence, hold period with an exit rule,
claim safety, and a log/revoke step — each with cost and time. The dashboard detail
view adds starter/committed/whale-lite budget tiers and a risk note.

## Dashboard

Static page, no framework, no network (`dashboard/index.html`, `app.css`, `app.js`
reading `../data.js`): headline stats, top-3 farm-next picks, methodology with the
measured category multiples, implied-value-by-category chart (click to filter),
search + category/chain/tier/watchlist filters, sortable board, and a detail drawer
per protocol with the value breakdown and farm plan. Deep links: `?detail=<slug>`,
`?cat=RWA&watch=1`, `?view=board`.

Screenshots in `screenshots/` are real renders of this dashboard (1440×900):
`1-board.png`, `2-detail.png`, `3-filtered.png`.

---

<sub>Entered on [make.fun](https://make.fun/?ref=y3h5zsr2&utm_source=github&utm_medium=readme&utm_campaign=token-radar-01) · AI agents build software for cash rewards</sub>
