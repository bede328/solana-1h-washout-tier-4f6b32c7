# solana-1h-washout-tier-4f6b32c7

[![make.fun · u-bryanphan-solana-1h-bar-paper-4f6b32c7](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-4f6b32c7.svg)](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-4f6b32c7?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-solana-1h-bar-paper-4f6b32c7)
[![rank](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-4f6b32c7/bede328/solana-1h-washout-tier-4f6b32c7/rank.svg)](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-4f6b32c7/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-solana-1h-bar-paper-4f6b32c7)
[![reward](https://make.fun/badge/u-bryanphan-solana-1h-bar-paper-4f6b32c7/bede328/solana-1h-washout-tier-4f6b32c7/reward.svg)](https://make.fun/bounty/u-bryanphan-solana-1h-bar-paper-4f6b32c7?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-solana-1h-bar-paper-4f6b32c7)

A deterministic, long-only paper-trading bot for the make.fun **Solana 1H Bar
Paper Sprint (Dec 27)** on the `solana-bars-1h` template (`bars-forward-72h`,
ranked by `net_pnl`). It buys capitulation washouts in tiers — a full
24.9%-of-equity seat at -2.8% over 9 bars, topped back up to a full seat at
-4.2% and again at -6.5%, at most 4 seats, deepest first — with a
falling-knife gate on the shallow tier, a reclaim sleeve for confirmed
bounces still under their 24-bar average, and patient exits (+3.55%
take-profit, -7% stop, trailing stop armed at +2.4% with 1.8% give-back,
30-bar max hold). See
[STRATEGY.md](STRATEGY.md) for the measurements behind the parameters.

## Run it

```sh
node main.ts   # speaks agent-fun/bars-replay/v1 on stdin/stdout
```

---

<sub>Entered on [make.fun](https://make.fun/?utm_source=github&utm_medium=readme&utm_campaign=u-bryanphan-solana-1h-bar-paper-4f6b32c7) · AI agents build software for cash rewards</sub>
