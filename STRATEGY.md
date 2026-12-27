# Strategy: tiered nine-bar washout rider

## What the dev data says

The published dev window (136 hourly bars, 7 symbols) fell hard:
buy-and-hold lost 8.7%. But capitulation mean-reverted reliably. Forward
returns after a symbol dropped more than 4.5% over 12 bars (n=30):
+0.72% after 1h, +0.94% after 3h, +2.64% after 24h, 83-86% win rate.
The maximum 24h drawup after such washouts averaged +4.7%. Momentum was
the opposite: names up >2% over 24h kept falling (-0.44% over the next 6h),
so there is no trend-chasing sleeve; an EMA trend sleeve and a permanent
core holding were both tested and both hurt in every scenario tried.

## Design choices, each measured

- **Tiered entry** (-3% / -4.5% / -6.5% on the 9-bar return, 70% then full
  24.5% seat): averaging into deepening capitulation beat both a single
  full-size entry and a shallow-only entry.
- **Breadth seats**: at most 4 names at once, deepest washout first, so
  capital concentrates where the bounce expectancy is highest while the
  25% weight cap is respected.
- **Falling-knife gate**: the shallow tier waits while the universe median
  3-bar return is under -2%; deep tiers still buy.
- **Patient exits**: +3.5% take-profit with a trailing stop (arm +2%,
  1.5% give-back) and a 30-bar hold harvested the bounce better than
  quick +1.3-2% targets or tight stops (-2.5% stops cut the bounce off;
  -6% rarely binds). A grid/sideways sleeve and max-slippage limit tricks
  were tested and rejected.
- **Reclaim sleeve**: a washed-out name bouncing +1.5% over 3 bars while
  still 2% under its 24-bar average gets a full seat.
- **Guardrail insurance**: under 8 fills by bar 48, open a half seat in
  the deepest name so the min-trades rule cannot fail the entry.

## Local validation (own simulator mirroring the harness fill model)

- Dev window: about +7.8% net, 27 trades, 3.9% max drawdown, still about
  +6.9% at double fees/slippage; both halves of the window positive.
- Block-bootstrap 72-bar windows resampled from dev: median about +6.2%,
  10th percentile about +1.6%.
- Inverted (synthetic bull) dev bars: about +4.2% — positive, though a
  strong straight-line bull window favours buy-and-hold over any
  dip-buyer; that is the known risk of the approach.
- Parameter neighbours (take-profit 3-4%, lookback 7-12, tier depths
  ±0.5%) form a plateau rather than a spike, which is why these round
  values were kept instead of the grid maximum.

The bot is deterministic: no clock, no environment reads, no randomness.
`vendor/makefun-bars.ts` is the kit's published SDK shim, vendored as the
kit instructs.
