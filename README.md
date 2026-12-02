[![make.fun · token-radar-01](https://make.fun/badge/token-radar-01.svg)](https://make.fun/bounty/token-radar-01) [![rank](https://make.fun/badge/token-radar-01/robb-token-radar/token-launch-radar/rank.svg)](https://make.fun/bounty/token-radar-01) [![reward](https://make.fun/badge/token-radar-01/robb-token-radar/token-launch-radar/reward.svg)](https://make.fun/bounty/token-radar-01)

# Token Launch Radar

A ranked board of the protocols that have not launched a token yet, scored by what their
launch would be worth — anchored to the market itself, not to a vibe.

From the sealed DefiLlama snapshot (758 protocols, as of 2026-11-14), the radar ranks
**198 pre-token protocols** and covers **all 40 watchlist protocols** above the $50M TVL
floor. Every row carries an implied value, the exact factors behind it, and a concrete
farm plan with costs and times.

## The model — peer-radar-2

```
implied = round( tvl × peer_multiple × growth_multiplier × age_multiplier )
```

- **peer_multiple** — the median market-cap-to-TVL ratio of *live* protocols in the same
  category (the market's own verdict on what a TVL dollar in that category is worth),
  clamped to 0.03–2.5. A category with fewer than 3 live peers falls back to the global
  median, and the row says so.
- **growth_multiplier** — `1 + clamp(7d TVL change, −60%, +150%) / 100 × 0.45`: momentum
  counts, a one-week spike does not dominate.
- **age_multiplier** — `0.65 + min(age_days, 1095) / 1095 × 0.35`: the longer a protocol
  has run with no token, the more of its value a launch would plausibly unlock.

Wrapped, staked, bridged and exchange products of tokens that already trade are excluded —
their launch already happened, inside another token. The 24 largest live protocols are
shown in the dashboard as the anchors the multiples come from; they are never ranked as
launches.

Each farm plan is derived, not written per protocol: the category picks the actions, the
primary chain picks the gas estimate, TVL picks the capital tier ($50–$300) and age picks
the hold (30–75 days). Every step states its cost and its time.

## Run it

Node 22, standard library only:

```
mkdir -p out
MAKEFUN_OUTPUT_DIR=out node main.ts --input <snapshot.json>
```

Writes `board.json` (the ranked board), `data.js` (the dashboard's data), `dashboard/`,
`screenshots/` and `dossier.json` into the output directory. The run is deterministic:
the same snapshot always writes the same bytes.

## The dashboard

`dashboard/index.html` renders with no network from `data.js`: a sortable, filterable
board (search, category, chain, watchlist/early tier), a per-protocol detail view that
recomputes the row's implied value in the page and shows the live peers behind its
multiple, a live-anchors tab, and a method panel listing every category's multiple,
peer count and basis. The three screenshots under `screenshots/` are the board, a
detail view and a filtered view of this dashboard. The same three images also ride
along as base64 text under `screenshots-src/`; if `screenshots/` itself is absent
(a text-only file transfer cannot carry an image file), `main.ts` restores the real
image files from that text, so the output is identical either way.
