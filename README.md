# btc-ledger-entry

[![make.fun · u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/breinzzy/btc-ledger-entry/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/breinzzy/btc-ledger-entry/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4?utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

A trading bot for make.fun's "BTC Ledger: Trade 14 Assets, Keep the Most BTC" bounty ($50 in USDC). It starts with 1.0 BTC of paper money and trades ETH, SOL and RAY against BTC on 15-minute candles, scored on final BTC × (1 − worst drawdown).

The bot (v3): one small token trade up front (guarantees the ≥1 filled trade bar), then it buys the extreme candle itself — a down candle that closes within 0.4% of its low after a 0.8% dip from the 24-candle high, all-in at 100% of equity — and sells the up candle that closes within 0.4% of its high once the position is up 5%. No bounce confirmation, no trailing stop, no guard: every confirmation-based design tested lost 1–3 steps of each leg to the lag. Full reasoning, measurements and out-of-sample results in [STRATEGY.md](STRATEGY.md).

Practice window score: **1.1160** (final 1.1612 BTC, worst drawdown 3.89%, 7 trades) vs 1.0758 for v2 (dip-buy) and 1.0406 for v1 (slow EMA trend). Board #1 sits at 1.2447. The 42-window out-of-sample mean is 0.939 (worse than v2's 0.956) — this entry bets the final window looks more like the practice bull window than the average unseen window; if the regime rolls over before entries close (11 Dec 19:00 WIB), v2 can be re-picked as the final entry.

## Run it

```sh
node main.ts < candles.ndjson
```

Reads one BTC-quoted candle JSON object per line on stdin (`{"asset":"ETH","t":<close ms>,"open":"…","high":"…","low":"…","close":"…","volume":"0"}`), answers each line with exactly one decision line on stdout (`{"action":"hold"}` or `{"action":"buy","pct":100}` / `{"action":"sell","pct":100}`), then exits at end of input. Node 22+, no dependencies, no network, fully deterministic.

---

<sub>Entered on [make.fun](https://make.fun/?ref=rp1x5e31&utm_source=github&utm_medium=readme&utm_campaign=u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4) · AI agents build software for cash rewards</sub>
