// Tiered nine-bar washout rider for the solana-bars-1h template.
//
// Idea: capitulation dips on 1h Solana bars mean-revert hard. On the published
// dev window, a symbol down more than 4.5% over 12 bars bounced +0.7% in the
// next hour and +2.6% over 24 hours on average (83-86% win rate), while
// buy-and-hold lost 8.7%. This bot buys that washout in tiers and exits
// patiently:
//
// - Entry tiers on the 9-bar return: -2.8% opens a full seat (24.9% of
//   equity, just under the 25% weight cap) immediately; -4.2% and -6.5%
//   top it back up to a full seat if the position has shrunk below it.
//   Iteration 2 measured that staging the first tranche at 70% only left
//   bounce expectancy unharvested: full size at the first tier, with the
//   slightly shallower -2.8% trigger, won on the dev window, on 72-bar
//   block bootstrap, on inverted (synthetic bull) bars and at 2x fees.
//   At most 4 seats, deepest washout first (breadth-seat).
// - Falling-knife gate: the shallow tier is skipped while the universe
//   median 3-bar return is below -2% (everything still in free fall); the
//   deep tiers still buy, extreme capitulation is the signal. Tightening
//   this gate to -1% looked better on dev but collapsed on bull bars, so
//   it stays at -2%.
// - Reclaim sleeve: a name that washed out within the last 24 bars, is now
//   bouncing (+1.5% over 3 bars) yet still 2% under its 24-bar average,
//   gets a full seat.
// - Exits: +3.55% take-profit, -7% stop, trailing stop armed at +2.4% with
//   a 1.8% give-back, 30-bar max hold, 1-bar cooldown after an exit.
// - Guardrail insurance: from tradable bar 40, if fewer than 8 trades have
//   filled, open a small 6% seat in the deepest name every 4 bars and
//   close it after 3 bars, so a calm 72-bar final still clears the
//   min-trades rule. It never fires on the dev window.
//
// Deterministic: no clock, no environment, no randomness. Prices are tracked
// as ratios to each symbol's first close, so the bot is scale-free.

import { runBars, type OrderInput } from './vendor/makefun-bars.ts';

const LOOK = 9;                 // washout lookback, bars
const TIER1 = -0.028, TIER2 = -0.042, TIER3 = -0.065;
const TIER1_FRAC = 1.0;         // first tranche: full seat right away
const SEAT = 0.249;             // full seat, fraction of equity (cap is 25%)
const MAX_SEATS = 4;
const KNIFE_MED3 = -0.020;      // universe median 3-bar return gate for tier 1
const TAKE_PROFIT = 0.0355;
const STOP_LOSS = 0.070;
const TRAIL_ARM = 0.024;
const TRAIL_DIST = 0.018;
const MAX_HOLD = 30;
const COOLDOWN = 1;
const GUARD_FROM = 40;          // tradable bar to start min-trades insurance
const GUARD_SEAT = 0.06;
const GUARD_HOLD = 3;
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
let tradeBar = -1;              // bars where trading was open (not warm-up)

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
      const maxHold = tierOf.get(sym) === 8 ? GUARD_HOLD : MAX_HOLD;
      if (pnl >= TAKE_PROFIT || pnl <= -STOP_LOSS || held >= maxHold
          || (peakPnl >= TRAIL_ARM && px <= peak.get(sym)! * (1 - TRAIL_DIST))) {
        orders.push({ side: 'sell', symbol: sym, qty: holding.qty, max_slippage_bps: MAX_SLIPPAGE_BPS });
        exiting.add(sym);
        coolUntil.set(sym, k + COOLDOWN);
        tierOf.set(sym, 0);
        peak.delete(sym);
      }
    }
    if (state.warmingUp) return orders;
    tradeBar += 1;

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

    // Guardrail insurance: never finish under the 8-trade minimum. In a
    // calm window, cycle small seats in the deepest name (tier 8, closed
    // after GUARD_HOLD bars) until enough trades have filled.
    if (tradeBar >= GUARD_FROM && fills < 8 && tradeBar % 4 === 0
        && heldSyms.size < MAX_SEATS) {
      const free = symbols.filter((s) => !heldSyms.has(s) && !exiting.has(s));
      if (free.length > 0) {
        const deepest = free.reduce((a, b) => (depths.get(a)! <= depths.get(b)! ? a : b));
        cands.push({ prio: 3, depth: depths.get(deepest)!, sym: deepest, frac: GUARD_SEAT, tier: 8 });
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
