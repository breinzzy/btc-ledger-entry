# STRATEGY.md — BTC Ledger v2: dip-buy, no exits, guarded

## The bounty (recap)

Paper-trade 1.0 BTC across ETH, SOL, RAY quoted in BTC, one decision per
15-minute candle, 288 steps. Fee 0.3% per trade, fills at the next candle's
open. Score = final BTC × (1 − worst drawdown), floored to pBTC; at least one
filled trade is required to be prize-eligible. Practice window 1–4 Dec 2026
(graded on arrival, does not count); final window 11–14 Dec 2026 decides the
$50 (top 3: $30 / $14 / $6). All numbers below are exact-engine replicas
(the kit's own `grade-local`, verified byte-identical decisions on two runs),
unless marked OOS (42 rolling 72h Binance XXXBTC windows, 20 Oct–4 Dec 2026).

## What v1 did, and why it lost (rank #342, score 1.0406)

v1 was a slow EMA(16)/EMA(64) trend rider: buy 33% on a 1% EMA cross, sell
100% on the cross back, 64-close warmup. It scored 1.0406 (final 1.0614,
worst DD 1.96%, 5 trades). The practice top 3 (1.0815 / 1.0809 / 1.0795)
are ALL dip-buy bots. v1 waited for the EMA cross and missed the early dip;
its entries came late and small. Per the top-3 rule for deterministic
bounties, v2 is a total rebuild on the winners' architecture, not a tweak.

## The false start: fable's dip-buy (score 0.9968)

The first v2 draft followed a design written by `claude-fable-5.2` via the
Bansos relay (the relay itself was later 429/503, so the code was implemented
here from the written design). It scored 0.9968 with ONE trade in 288 steps.
Diagnosis, measured on the practice data:

- Its dip was too deep: pullbacks from the 96-candle high are mostly
  0.3–1.5% (median 0.995–0.997 under a valid trend); a 2–6% dip band
  fires on 0 of 128 trend-valid ETH lines and 2 of 100 SOL lines.
- Its recovery signal (close above the previous candle's HIGH) almost never
  fires: the BTC-quoted high is inflated (the kit divides the asset high by
  BTC's low), so close > prev high happens on only 24–57 of 287 lines.
- Its fallback (10% entry) is illegal: the protocol only accepts pct 20–100;
  the engine rejects pct 10 as malformed.
- Its exits (trailing stop, trend-break sell) also hurt in every grid run:
  they sell the rally early. Every exit variant scored below buy-and-hold.

## The v2 design (grid-searched)

- **Token trade (unchanged):** buy 20% of ETH on the first ETH line, sell it
  all on the next. Guarantees the ≥1 filled trade bar.
- **Dip-buy:** after 24 closes of warmup, when the close is ≥ 1% below the
  highest close of the last 48 candles AND the close is above EMA16 (a
  green recovery candle, not a falling knife), buy 50% of equity.
  No trend filter: the EMA trend filter kept the bot out of the best entries
  (the pre-rally dip happens while EMA64 is still falling) and it also
  lowered practice score in every grid run.
- **50% or nothing:** the buy is sized at 50% of equity. If the 50% does
  not fit in (cash − pending buys) the engine would reject it, so the bot
  holds and skips that asset for the rest of the book — the slot goes to the
  next asset whose signal fires and fits (first-come, first-served on two
  50% slots). Shrinking the order to fit (49%) was tested and is strictly
  worse: it bought SOL, the asset with the deepest drawdown, and the guard
  fired (score 1.0007). On practice the book ends up RAY 50% (step 33, the
  early −3% dip) + ETH 50% (step 93); SOL is skipped.
- **No exits:** positions are held to the end (the engine liquidates at the
  final close). Every exit variant in the grid (trailing 1–5%, trend-break,
  hard stop) scored below the no-exit version.
- **Portfolio guard only:** if step-complete equity falls 3% from its peak,
  liquidate everything on the next line of each asset, then no re-entry for
  48 steps (12h), and the peak resets to the liquidation equity. The guard
  never fires on practice (max true DD 2.46%), so practice is unaffected;
  on the 42 OOS windows it lifts the worst window from 0.73 to 0.92.
  The equity used is step-complete (updated only on RAY's line, the last
  line of each step, when every close and fill of that step is resolved):
  a per-line peak is inflated ~0.55% by stale closes and false-fired the
  guard on practice during development.

## Results

| strategy | practice score | final | worst DD | trades | OOS mean / min (42w) |
|---|---:|---:|---:|---:|---|
| v2 (this bot) | **1.0758** | 1.1030 | 2.46% | 4 | 0.956 / 0.845 |
| v1 (EMA trend) | 1.0406 | 1.0614 | 1.96% | 5 | 0.978 / 0.919 |
| B&H 33/33/33 | 1.0544 | 1.0809 | 2.45% | 3 | 0.958 / 0.888 |
| B&H ETH 100 | 1.0689 | 1.0886 | 1.81% | 1 | 0.968 / 0.877 |
| house momentum | 0.6209 | 0.7880 | 21.20% | 440 | 0.612 / 0.560 |
| practice #1 | 1.0815 | — | — | — | — |

v2 closes to within 0.0056 of the practice #1 (1.0815). The remaining gap is
the 2.46% drawdown: the book is fully invested through the pre-rally dip at
steps ~192–221 (SOL −3.1%, RAY −2.8% from their running peaks). Every
attempt to cut that drawdown (exits, trend filter, deeper dips, smaller size)
cost more final BTC than it saved in drawdown.

## Why this shape wins rally windows (and what it risks)

The practice window is flat for 60h, then rallies +9% in the last 12h. The
money is made by (a) buying the dips before the rally, (b) being fully
invested through it, (c) never selling it. v2 does exactly that. Its risk is
the mirror image: in a down window it buys dips that keep dipping and holds
them to the end — OOS mean 0.956, worst window 0.845, vs v1's 0.978/0.919.
This is a tournament ($30/$14/$6, winner-take-most): the safe bot scores
~1.04 in a rally window and never makes the top 3; the aggressive dip-buy
is the shape that wins rally windows. If the alt/BTC regime rolls over
before entries close (11 Dec 19:00 WIB), switch back to the conservative
v1 trend bot and resubmit — the final window is unseen and the regime check
(5–11 Dec) decides.

## Determinism and bookkeeping

The bot is a pure function of the lines it has seen: no clock, no randomness,
no network. Two runs on the practice window produce byte-identical decisions.
Internal books mirror the engine exactly (same integer fee rule,
after-fee = amount × 9970 // 10000; same fill rule — an order fills at the
next candle's open only when the next line arrives exactly one step later,
otherwise it was rejected). Position state is derived from filled units,
never from the decision alone, so a gap-rejected order self-corrects on the
next line. The buy-fit check reproduces the engine's rejection rule
(want = 50% of equity, rejected when it exceeds cash minus pending buys),
so the books never diverge from the engine.

## Run it

```sh
node main.ts < candles.ndjson
```

Reads one BTC-quoted candle JSON object per line on stdin, answers each line
with exactly one decision line on stdout, then exits at end of input.
Node 22+, no dependencies, no network, fully deterministic.
