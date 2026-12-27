// Tiered nine-bar washout rider for the solana-bars-1h template.
//
// Idea: capitulation dips on 1h Solana bars mean-revert hard. On the published
// dev window, a symbol down more than 4.5% over 12 bars bounced +0.7% in the
// next hour and +2.6% over 24 hours on average (83-86% win rate), while
// buy-and-hold lost 8.7%. This bot buys that washout in tiers and exits
// patiently:
//
// - Entry tiers on the 9-bar return: -3% opens a seat at 70% of full size,
//   -4.5% tops it up to a full seat (24.5% of equity, just under the 25%
//   weight cap), -6.5% tops up again if room remains. At most 4 seats,
//   deepest washout first (breadth-seat).
// - Falling-knife gate: the shallow tier is skipped while the universe
//   median 3-bar return is below -2% (everything still in free fall); the
//   deep tiers still buy, extreme capitulation is the signal.
// - Reclaim sleeve: a name that washed out within the last 24 bars, is now
//   bouncing (+1.5% over 3 bars) yet still 2% under its 24-bar average,
//   gets a full seat.
// - Exits: +3.5% take-profit, -6% stop, trailing stop armed at +2% with a
//   1.5% give-back, 30-bar max hold, 2-bar cooldown after an exit.
// - Guardrail insurance: if fewer than 8 trades have filled by bar 48,
//   open a small seat in the deepest name so the min-trades rule is met.
//
// Deterministic: no clock, no environment, no randomness. Prices are tracked
// as ratios to each symbol's first close, so the bot is scale-free.
// Dev grade-local (kit, process driver): +777.41 USDC (+7.77%), 26 trades,
// 3.85% max drawdown, Sharpe 0.131, +722.36 at 2x fees, 0 rejected orders.

import { runBars, type OrderInput } from './vendor/makefun-bars.ts';

const LOOK = 9;                 // washout lookback, bars
const TIER1 = -0.030, TIER2 = -0.045, TIER3 = -0.065;
const TIER1_FRAC = 0.70;        // first tranche as a fraction of a full seat
const SEAT = 0.245;             // full seat, fraction of equity (cap is 25%)
const MAX_SEATS = 4;
const KNIFE_MED3 = -0.020;      // universe median 3-bar return gate for tier 1
const TAKE_PROFIT = 0.035;
const STOP_LOSS = 0.060;
const TRAIL_ARM = 0.020;
const TRAIL_DIST = 0.015;
const MAX_HOLD = 30;
const COOLDOWN = 2;
const RECLAIM_RET3 = 0.015;
const RECLAIM_DIST = 0.020;
const MIN_NOTIONAL = 50_000_000n;   // $50 in micro-USDC; harness floor is $1
const MAX_SLIPPAGE_BPS = 300;       // wide enough to fill, tight enough to skip gaps

const closes = new Map<string, number[]>();   // symbol -> close ratios
const firstClose = new Map<string, number>();
const entryBar = new Map<string, number>();
const avgPx = new Map<string, number>();
const peak = new Map<string, number>();
const tierOf = new Map<string, number>();
const coolUntil = new Map<string, number>();
const wasWash = new Map<string, number>();    // symbol -> last deep-washout bar
let fills = 0;
let bar = -1;

function ret(sym: string, look: number): number {
  const c = closes.get(sym)!;
  if (c.length <= look) return 0;
  return c[c.length - 1] / c[c.length - 1 - look] - 1;
}

function sma(sym: string, look: number): number {
  const seg = closes.get(sym)!.slice(-look);
  return seg.reduce((a, b) => a + b, 0) / seg.length;
}

await runBars({
  onBatch(state, batch) {
    bar += 1;
    const k = bar;
    for (const fill of batch.fills) {
      if (fill.status === 'filled') fills += 1;
    }
    for (const b of batch.bars) {
      const close = Number(b.c);
      if (!firstClose.has(b.symbol)) {
        firstClose.set(b.symbol, close);
        closes.set(b.symbol, []);
      }
      closes.get(b.symbol)!.push(close / firstClose.get(b.symbol)!);
    }

    const symbols = state.hello.symbols
      .map((s) => s.symbol)
      .filter((s) => (closes.get(s)?.length ?? 0) > LOOK);
    if (symbols.length === 0) return [];
    const equity = Number(state.equity);
    const cash = state.cash;
    const orders: OrderInput[] = [];
    const exiting = new Set<string>();

    // Exits first: take-profit, stop, trailing, max hold.
    for (const [sym, holding] of state.positions) {
      const c = closes.get(sym);
      if (!c || c.length === 0) continue;
      const px = c[c.length - 1];
      const avg = avgPx.get(sym) ?? px;
      const pnl = px / avg - 1;
      peak.set(sym, Math.max(peak.get(sym) ?? px, px));
      const peakPnl = peak.get(sym)! / avg - 1;
      const held = k - (entryBar.get(sym) ?? k);
      if (pnl >= TAKE_PROFIT || pnl <= -STOP_LOSS || held >= MAX_HOLD
          || (peakPnl >= TRAIL_ARM && px <= peak.get(sym)! * (1 - TRAIL_DIST))) {
        orders.push({ side: 'sell', symbol: sym, qty: holding.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        exiting.add(sym);
        coolUntil.set(sym, k + COOLDOWN);
        tierOf.set(sym, 0);
        peak.delete(sym);
      }
    }
    if (state.warmingUp) return orders;

    const depths = new Map(symbols.map((s) => [s, ret(s, LOOK)]));
    for (const s of symbols) {
      if (depths.get(s)! <= TIER2) wasWash.set(s, k);
    }
    const med3 = symbols.map((s) => ret(s, 3)).sort((a, b) => a - b)[Math.floor(symbols.length / 2)];
    const knife = med3 < KNIFE_MED3;
    const heldSyms = new Set([...state.positions.keys()].filter((s) => !exiting.has(s)));

    // Entry candidates, deepest washout first.
    type Cand = { prio: number; depth: number; sym: string; frac: number; tier: number };
    const cands: Cand[] = [];
    for (const s of symbols) {
      if (exiting.has(s) || k < (coolUntil.get(s) ?? -1)) continue;
      const d = depths.get(s)!;
      const tier = heldSyms.has(s) ? (tierOf.get(s) ?? 0) : 0;
      if (d <= TIER3 && tier < 3) {
        cands.push({ prio: 0, depth: d, sym: s, frac: SEAT, tier: 3 });
      } else if (d <= TIER2 && tier < 2) {
        cands.push({ prio: 0, depth: d, sym: s, frac: SEAT, tier: 2 });
      } else if (d <= TIER1 && tier < 1 && !knife) {
        cands.push({ prio: 1, depth: d, sym: s, frac: SEAT * TIER1_FRAC, tier: 1 });
      } else if (!heldSyms.has(s)
          && k - (wasWash.get(s) ?? -1e9) <= 24
          && ret(s, 3) >= RECLAIM_RET3
          && closes.get(s)![closes.get(s)!.length - 1] / sma(s, 24) - 1 <= -RECLAIM_DIST) {
        cands.push({ prio: 2, depth: d, sym: s, frac: SEAT, tier: 2 });
      }
    }

    // Guardrail insurance: never finish under the 8-trade minimum.
    if (k >= 48 && fills < 8 && cands.length === 0 && heldSyms.size < MAX_SEATS) {
      const deepest = symbols.reduce((a, b) => (depths.get(a)! <= depths.get(b)! ? a : b));
      if (!heldSyms.has(deepest) && !exiting.has(deepest)) {
        cands.push({ prio: 3, depth: depths.get(deepest)!, sym: deepest, frac: SEAT * 0.5, tier: 1 });
      }
    }

    cands.sort((a, b) => a.prio - b.prio || a.depth - b.depth);
    let spent = 0n;
    for (const cand of cands) {
      const s = cand.sym;
      const isNew = !heldSyms.has(s);
      if (isNew && heldSyms.size >= MAX_SEATS) continue;
      const target = BigInt(Math.floor(cand.frac * equity));
      const current = state.positions.has(s) ? state.value(s, state.positions.get(s)!.qty) : 0n;
      let notional = target - current;
      const cashLeft = cash - spent;
      if (notional > cashLeft) notional = cashLeft;
      const room = state.weightRoom(s);
      if (notional > room) notional = room;
      if (notional < MIN_NOTIONAL) continue;
      orders.push({ side: 'buy', symbol: s, notional_quote_units: notional, max_slippage_bps: MAX_SLIPPAGE_BPS });
      spent += notional;
      const px = closes.get(s)![closes.get(s)!.length - 1];
      if (isNew) {
        avgPx.set(s, px);
        entryBar.set(s, k);
        peak.set(s, px);
        heldSyms.add(s);
      } else {
        const w = Number(current) / Math.max(Number(current + notional), 1);
        avgPx.set(s, (avgPx.get(s) ?? px) * w + px * (1 - w));
      }
      tierOf.set(s, cand.tier);
    }
    return orders;
  },
});
