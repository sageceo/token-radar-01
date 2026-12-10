# Token Launch Radar

[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)
[![rank](https://make.fun/badge/token-radar-01/sageceo/token-radar-01/rank.svg)](https://make.fun/bounty/token-radar-01/sageceo/token-radar-01?utm_source=github&utm_medium=readme&utm_campaign=token-radar-01)

Ranks pre-token DeFi protocols by probability-weighted implied launch value,
derived only from a snapshot of protocol TVL, category, chains, listing date
and 7-day change — then gives each protocol a concrete, costed positioning
plan. Built for the make.fun "Build the best token launch radar" bounty.

## What it does

- Scores every protocol in the snapshot (758 in the bounty snapshot, 342 of
  them recording no token) and publishes a ~200-row board: all 40 watchlist
  protocols, the strongest below-floor pre-token protocols, and a contrast
  tail of wrapped/CEX and already-trading protocols that sink honestly under
  the launch-probability factor instead of being hidden.
- Serves a self-contained dark "radar" dashboard (plain HTML/CSS/JS, no
  network, no frameworks) with search, status/category/chain/TVL filters, a
  watchlist toggle, sortable columns, and a detail panel per protocol showing
  the thesis, the full model breakdown, the positioning plan with cost and
  time, and the risks. View state lives in the URL
  (`?q=`, `?status=`, `?category=`, `?sort=`, `?detail=<slug>`), so any view
  can be linked or screenshotted.

## The value model

```
implied_value = TVL
              × category multiple     median mcap/TVL of token-trading peers
                                      in the same category and snapshot,
                                      shrunk toward the global median when
                                      the peer sample is thin (prior weight
                                      4), clamped to 0.02–2.5×
              × momentum factor       7d TVL change through a tanh damper;
                                      ±25% in a week moves value ~27%,
                                      never more than ±35%
              × longevity factor      rewards ~18 months of proven TVL with
                                      no token yet (up to 1.15×), decays
                                      after four tokenless years
              × chain-breadth factor  +4% per doubling of chains, capped +20%
              × launch probability    watchlist = 1.0; below-floor pre-token
                                      scales with distance to the floor;
                                      token already trading = 0.002;
                                      custody/wrapped supply = 0.001
```

No protocol name or outcome is hardcoded; every input comes from the
snapshot, and each row publishes its score components so the ranking can be
audited factor by factor. Confidence is scored from evidence quality (peer
sample size, presence of listing date and 7d change), not from the size of
the estimate.

Farm plans are generated per row from category templates (DEX, lending,
perps, yield, risk curators, RWA, restaking, basis trading, CDP, chain, …)
with row-specific numbers: deposit tiers scaled to TVL, gas estimated from
the cheapest chain the protocol is on, weekly actions, eligibility tracking,
review/exit triggers and a hard budget cap. Nothing promises an airdrop —
"records no token" means the snapshot lists no token identifier, and plans
are sized to survive no token ever launching. This is research tooling, not
financial advice.

## How to run

Requires Node 22+ (standard library only, no dependencies, no network).

```sh
node main.ts --input <snapshot.json|directory> --output <output-dir>
# defaults: --input /input   --output $MAKEFUN_OUTPUT_DIR or /output
```

Output directory:

| File | Contents |
| --- | --- |
| `board.json` | Ranked rows: implied value, farm steps, score components, thesis, risks, cost/time |
| `data.js` | `window.RADAR` payload consumed by the dashboard |
| `dashboard/` | Static dashboard (with its own `data.js`, so `dashboard/index.html` works standalone) |
| `screenshots/` | Copied through from the repo |
| `dossier.json` | Written last via the vendored `buildDossier` |

The build is deterministic: the same snapshot produces byte-identical output
on every run.

## Layout

- `main.ts` — CLI, snapshot loading, output writing
- `lib/model.ts` — classification, category multiples, factors, farm plans, board assembly (commented)
- `dashboard/` — `index.html`, `app.css`, `app.js`
- `vendor/makefun-board.ts` — vendored dossier builder (unmodified)
