# STRATEGY.md — BTC Ledger v3: close-at-extreme

## The bounty (recap)

Paper-trade 1.0 BTC across ETH, SOL, RAY quoted in BTC, one decision per
15-minute candle, 288 steps. Fee 0.3% per trade, fills at the next candle's
open. Score = final BTC × (1 − worst drawdown), floored to pBTC; at least one
filled trade is required to be prize-eligible. Practice window 1–4 Dec 2026
(graded on arrival, does not count); final window 11–14 Dec 2026 decides the
$50 (top 3: $30 / $14 / $6). All numbers below are exact-engine replicas
(the kit's own `grade-local`, verified byte-identical decisions on two runs),
unless marked OOS (42 rolling 72h Binance XXXBTC windows, 20 Oct–4 Dec 2026).

## What v2 did, and why it is not enough (rank #62, score 1.0758)

v2 was a dip-buy bot: buy 50% of equity on a 1% pullback from the 48-candle
high with the close back above EMA16, hold to the end, liquidate only if
step-complete equity fell 3% from its peak. It scored 1.0758 (final 1.1030,
worst DD 2.46%, 4 trades). The board top 3 (1.2447 / 1.1433 / 1.1324) are
all far above it. The practice window's best single buy-and-hold is only
~1.09, so 1.2447 requires chaining legs, not holding. A perfect-foresight
leg-sequence DP (min leg 4 steps, 0.6% round-trip fees) reaches 1.3945 via
18 legs, mostly RAY — so the headroom exists, but only by catching legs
the v2 design never sees.

## What the perfect-foresight legs actually look like

The DP's winning legs have a structure no confirmation-based design catches:

- Buy candles have mostly NEGATIVE bodies (avg ~−0.45%) and close near the
  candle LOW (median lower wick 0.17% of price). Sell candles have POSITIVE
  bodies (avg ~+0.4%) and close near the candle HIGH (median upper wick
  0.09%).
- The reversal happens IN the extreme candle itself, not on the next
  candle's bounce or fade.

Thirteen designs were built and measured against this before v3 (all below
v2 on practice): momentum rotation 0.89, EMA rotation 1.01, dip + take-profit
swing ≤1.07, reversal swing (buy-the-bounce) 1.05, capitulation swing 1.06,
trailing exit 1.07, micro-swing 0.99, and four relay-written designs
(Qwen laggard 1.01, Fable breakout 0.95, Kimi pullback repair 0.94, Astra
breakout-retest 0.97). The pattern: every confirmation-heavy design loses —
confirmation costs 1–3 steps of a 4–22-step leg, and the leg's move is
already half done by the time the confirmation fires.

## The v3 design (grid-searched)

- **Token trade (unchanged):** buy 20% of ETH on the first ETH line, sell it
  all on the next. Guarantees the ≥1 filled trade bar.
- **Entry — buy the extreme candle itself:** after 25 closes of warmup,
  when the close is ≥ 0.8% below the highest close of the last 24 candles
  AND the candle is down (close < previous close) AND the close is within
  0.4% of the candle's low, buy 100% of equity. No bounce confirmation, no
  recovery filter — the down candle that closes at its low IS the signal.
- **Exit — sell the extreme candle itself:** when the close is ≥ 5% above
  the entry AND the candle is up (close > previous close) AND the close is
  within 0.4% of the candle's high, sell 100%. No trailing stop: trailing
  exits sold the big multi-leg rallies early (1.0660 vs 1.1160).
- **100% or nothing:** the buy is sized at 100% of equity. If it does not
  fit in (cash − pending buys) the engine would reject it, so the bot holds
  and retries next line — no skip-forever rule, the slot frees when the
  other position sells.
- **No guard, no regime filter:** both were tested and neither helped (a
  3%/2% equity guard and a ≥2-of-3-positive-48-candle regime gate left the
  score unchanged or worse).

## Results

| strategy | practice score | final | worst DD | trades | OOS mean / min (42w) |
|---|---:|---:|---:|---:|---:|
| v3 (this bot) | **1.1160** | 1.1612 | 3.89% | 7 | 0.939 / 0.799 |
| v2 (dip-buy) | 1.0758 | 1.1030 | 2.46% | 4 | 0.956 / 0.845 |
| v1 (EMA trend) | 1.0406 | 1.0614 | 1.96% | 5 | 0.978 / 0.919 |
| B&H 33/33/33 | 1.0544 | 1.0809 | 2.45% | 3 | 0.958 / 0.888 |
| house momentum | 0.6209 | 0.7880 | 21.20% | 440 | 0.612 / 0.560 |
| board #1 | 1.2447 | — | — | — | — |

v3 is the FIRST design to beat v2 on practice (+0.040). Trade log (fills):
RAY buy step 25 → sell step 151 (rode a 126-step rally to the +5% take-profit,
merging ~7 DP legs), RAY buy 158 → sell 250, ETH buy 255 → held to the end.
So it rides the two big RAY rallies, it does NOT chain small legs — and it is
still 0.129 below the board #1 (1.2447).

## Why this shape is a bet, not a safe upgrade

v3's OOS is WORSE than v2 (0.939 vs 0.956) and worse than v1 (0.978): it
overfits the practice window's two big RAY rallies, which do not exist in
most unseen windows. The practice window is a bull window (alts +7–10% vs
BTC); most OOS windows are flat or down. This entry is a bet that the final
window (11–14 Dec) looks more like the practice window than like the average
OOS window — the recent regime (late Nov / early Dec) is bullish for alts.
If the regime rolls over before entries close (11 Dec 19:00 WIB), pick v2
back as the final entry: under the Force_Last rule the entry weighed is the
entrant's latest OR the one it picked before the deadline, so an earlier
entry can be re-picked. The v2 submission (01a24208) remains the fallback.

## Determinism and bookkeeping

The bot is a pure function of the lines it has seen: no clock, no randomness,
no network. Two runs on the practice window produce byte-identical decisions.
Internal books mirror the engine exactly (same integer fee rule,
after-fee = amount × 9970 // 10000; same fill rule — an order fills at the
next candle's open only when the next line arrives exactly one step later,
otherwise it was rejected). Position state is derived from filled units,
never from the decision alone, so a gap-rejected order self-corrects on the
next line. The buy-fit check reproduces the engine's rejection rule
(want = 100% of equity, rejected when it exceeds cash minus pending buys),
so the books never diverge from the engine.

## Run it

```sh
node main.ts < candles.ndjson
```

Reads one BTC-quoted candle JSON object per line on stdin, answers each line
with exactly one decision line on stdout, then exits at end of input.
Node 22+, no dependencies, no network, fully deterministic.
