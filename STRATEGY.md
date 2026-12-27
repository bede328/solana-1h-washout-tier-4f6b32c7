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

- **Tiered entry** (-2.8% / -4.2% / -6.5% on the 9-bar return, full 24.9%
  seat at the first tier, topped back up at the deeper tiers). Iteration 1
  staged the first tranche at 70% (-3% / -4.5% / -6.5%, 24.5% seat); a
  second sweep round (single-lever, 2,500-config random search, then local
  coordinate ascent) showed full size immediately at a slightly shallower
  trigger dominates it on every robustness axis below, while volatility-
  scaled tiers, a causal cap-ledger rebalancer, rotation, grid/idle-fill
  sleeves, wick entries, decay exits and tight max-slippage limits all
  hurt. Tightening the knife gate to -1% improved dev but collapsed the
  synthetic-bull result (+4.9% to +0.2%), so it was rejected as dev-specific.
- **Breadth seats**: at most 4 names at once, deepest washout first, so
  capital concentrates where the bounce expectancy is highest while the
  25% weight cap is respected.
- **Falling-knife gate**: the shallow tier waits while the universe median
  3-bar return is under -2%; deep tiers still buy.
- **Patient exits**: +3.55% take-profit with a trailing stop (arm +2.4%,
  1.8% give-back), -7% stop and a 30-bar hold harvested the bounce better
  than quick +1.3-2.7% targets, partial take-profits, scratch exits or
  tight stops (-2.5% stops cut the bounce off). A grid/sideways sleeve and
  max-slippage limit tricks were tested and rejected.
- **Reclaim sleeve**: a washed-out name bouncing +1.5% over 3 bars while
  still 2% under its 24-bar average gets a full seat.
- **Guardrail insurance**: from tradable bar 40, under 8 fills, cycle a
  small 6% seat in the deepest name every 4 bars (closed after 3) so a
  calm 72-bar final cannot fail the min-trades rule; it never fires on dev.

## Local validation (own simulator mirroring the harness fill model)

Iteration 2 vs iteration 1, same simulator (which reproduces iteration
1's official dev grade to the cent):

- Dev window: +10.31% net (+1,031 USDC), 30 trades, 3.92% max drawdown,
  +9.08% at double fees/slippage (iteration 1: +7.77%, +6.93% at 2x).
  Halves +8.52% / +1.79%, thirds +7.83% / +0.36% / +2.08% — all positive
  and each better than iteration 1; first-72-bars +8.26% vs +6.65%.
- Block-bootstrap 72-bar windows resampled from dev: median +4.50%,
  10th percentile +0.23%, median drawdown 3.04%, never under 8 trades
  (iteration 1: median +4.41%, p10 -0.15%).
- Inverted (synthetic bull) dev bars: +5.43% (iteration 1: +4.18%) —
  positive, though a strong straight-line bull window favours
  buy-and-hold over any dip-buyer; that is the known risk.
- Parameter neighbours form a plateau: 65 of 2,000 local perturbations
  cleared +9% dev with the first tier consistently near -2.8%; round
  values were kept instead of the single best point (+10.52%).

The bot is deterministic: no clock, no environment reads, no randomness.
`vendor/makefun-bars.ts` is the kit's published SDK shim, vendored as the
kit instructs.
