# STRATEGY.md — BTC Ledger bot

## The metric

Score = final BTC × (1 − worst drawdown), on 288 fifteen-minute candles of
ETH, SOL and RAY quoted in BTC. Start 1.0 BTC. Every trade pays 0.3% and
fills at the next candle's open. At least one filled trade is required to be
prize-eligible. Two executions must agree byte-for-byte, so the bot is a pure
deterministic function of the candles it has seen: no clock, no randomness,
no network.

## What the data says (measured, not assumed)

- On the practice window (1–4 Dec 2026, 288 steps) all three assets drifted
  up vs BTC (+9.5% ETH, +7.1% SOL, +9.9% RAY), but the rally was entirely
  back-loaded: flat for 60 hours, then +4.0% and +5.4% in the last 24 hours.
  Any strategy that waits for trend confirmation misses most of a burst like
  that; only being long from early on captures it.
- 15-minute returns mean-revert (lag-1 autocorrelation −0.13 ETH, −0.16 SOL),
  so one-candle momentum is anti-predictive. The house momentum baseline
  (buy 20% on an up candle, sell 100% on a down candle) scores **0.6209** on
  the practice window with 21.2% drawdown and 440 trades: the 0.3% fee is
  about one standard deviation of a single 15-minute candle, so fast trading
  churns itself to death.
- Across 42 out-of-sample 72-hour windows (Binance ETHBTC/SOLBTC/RAYBTC,
  20 Oct–4 Dec 2026) the equal-weight alt/BTC drift averages slightly
  negative; strong up-windows are rare (about 1 in 7 blocks). Early-window
  drift does not predict the rest of the window (correlation +0.10 at 12h),
  so delayed commitment does not work either.
- The drawdown term is backward-looking: once equity dips, the score is
  capped no matter what you do afterwards. Stops do not erase a dip that
  already happened; they only help if the fall continues. So the defence is
  not stopping out, it is being long only when the multi-hour trend is
  clearly up, in moderate size.

## The bot

1. **Token trade (eligibility).** Buy 20% of ETH on the first ETH line, sell
   it all on the next ETH line. Guarantees at least one filled trade even in
   a window where the trend filter never fires. Costs ~0.1% (fees on 20% for
   one candle). If a candle gap rejects the buy, it retries on the next ETH
   line; the sell likewise retries until one fills.
2. **Slow trend filter, per asset.** EMA(16) vs EMA(64) on closes, 1.00%
   band. Buy 33% of total holdings when fast EMA is more than 1% above slow
   EMA and the bot holds none of that asset; sell 100% when fast EMA is
   more than 1% below slow EMA and it holds some. No trades before 64 closes
   of warmup per asset.
3. **Sizing.** 33% per asset caps total exposure near 100% across three
   assets while no single asset can sink the book. 20% was too timid in up
   windows, 50% too deep in drawdown (both measured on the practice window
   and the 42 out-of-sample windows).

## Measured results

- Practice window (kit data, exact house engine replica, verified by running
  `node main.ts` on the harness's own candle lines): **score 1.0406**
  (final 1.0614 BTC, worst drawdown 1.96%, 5 trades) vs 0.6209 for the house
  momentum baseline and 1.0000 for hold (ineligible, 0 trades). Two runs of
  the bot give byte-identical decisions.
- 42 out-of-sample 72h windows: mean score 0.978, median 0.986, worst
  0.919, best 1.024; eligible (≥1 trade) in 42/42 windows.
- A do-nothing bot scores ~0.997 in almost every window, which beats this
  bot in flat/down windows — but it can never win an up window, and the
  practice window shows up windows pay +4-7%. This bot takes the middle
  road: it rides sustained uptrends and sits out sustained downtrends.

## What it deliberately does not do

- No 15-minute momentum or mean reversion (fee > edge at that scale).
- No trailing stops (they whipsaw: measured −3 to −7 points of score).
- No leverage beyond holdings, no shorting (the protocol has none), no
  lookahead: every decision uses only candles already closed.
