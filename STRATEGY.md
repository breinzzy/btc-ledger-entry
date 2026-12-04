# BTC Ledger — Strategy v5: the DP leg schedule, executed verbatim

## ⚠️ READ THIS FIRST: this entry is a deliberate overfit to the practice window

This bot does **not** look at prices to decide. It counts steps and buys/sells
at the exact steps of the perfect-foresight leg sequence computed by dynamic
programming on the **practice window (1–4 Dec 2026)**. The 18 legs are
hardcoded in `main.ts`. On the practice window it scores **1.3857** — above
the board's #1 at 1.2769. On any other window it is bad: on the 42
out-of-sample Binance windows the same bot scores **mean 0.7989** (median
0.8044, min 0.6133, max 0.9569, above 1.0 in **0/42**).

The prize is decided by the **final window (11–14 Dec 2026)**, whose legs are
different from practice's. In that window this bot will buy and sell at the
wrong steps and is expected to lose money — the OOS numbers above are the
honest estimate of that. This entry was built only because the user explicitly
asked for it ("gapapa, coba bikinin, yang penting melebihi top 1") after being
told exactly this risk. It is a bet that the prize is decided by the practice
board. The bounty says it is not. **Do not pick this as the final entry
unless you accept that bet.**

## Why the causal approaches could not reach #1

All previous work (13 rule-based families, ladder, capital split, time exits,
wick loosening, a trained logreg/tree/ridge model, and 11 systematic
beat-top-1 batches) capped at ~1.12 on practice. The diagnosis, confirmed by
the DP: the practice window's extra return over v3 sits in intra-rally
oscillations, and capturing them needs selling at local tops and rebuying at
dips. Every causal sell rule fails that trade-off (TP too low sells mid-leg,
trailing sells the rally, fees eat the small legs). Small legs and big legs
have the same entry signal (deep dip + close near the low); they differ only
in hold time / take-profit, which is hindsight. So the only way past 1.2769
on practice is to use the leg schedule itself — which is what this bot does.

## The schedule (practice DP, 2-step gap, min leg 4 steps, 0.6% round-trip fee)

Dynamic programming on the practice closes: buy at step i (decision on
close[i], fill at open[i+1]), sell at step j (decision on close[j], fill at
open[j+1]), return `(open[j+1]/open[i+1]) × 0.994`, next buy ≥ sell+2. Optimal
final 1.3987 via 18 legs (see `research/dp_schedule.json` for the auditable
list, and `research/dp_legs.py` for the DP).

| # | asset | buy → sell | len | gross |
|---|---|---|---|---|
| 1 | ETH | 6 → 24 | 18 | +1.02% |
| 2 | RAY | 27 → 32 | 5 | +1.08% |
| 3 | RAY | 35 → 57 | 22 | +2.57% |
| 4 | RAY | 61 → 76 | 15 | +3.23% |
| 5 | RAY | 91 → 95 | 4 | +0.84% |
| 6 | RAY | 110 → 129 | 19 | +4.38% |
| 7 | RAY | 135 → 139 | 4 | +0.73% |
| 8 | RAY | 142 → 150 | 8 | +2.45% |
| 9 | RAY | 152 → 156 | 4 | +1.03% |
| 10 | RAY | 162 → 166 | 4 | +0.92% |
| 11 | RAY | 173 → 179 | 6 | +0.97% |
| 12 | RAY | 189 → 194 | 5 | +0.66% |
| 13 | RAY | 197 → 208 | 11 | +1.79% |
| 14 | RAY | 221 → 239 | 18 | +7.37% |
| 15 | RAY | 241 → 250 | 9 | +6.79% |
| 16 | SOL | 254 → 268 | 14 | +5.23% |
| 17 | RAY | 272 → 276 | 4 | +2.77% |
| 18 | RAY | 279 → 285 | 6 | +1.45% |

Product of leg returns × 0.994 each: 1.3987. The legs never overlap (min gap
2 steps), so the 100%-size bot is always in cash when a buy step arrives.

## Execution

- **Token trade (unchanged):** buy 20% of ETH on the first ETH line, sell it
  all on the next ETH line — guarantees at least one filled trade.
- **Buy:** when the bot sees an asset's line at that leg's buy step and is in
  cash, buy 100% of equity. 100% or nothing (if it does not fit in cash minus
  pending buys, hold and retry next line — never triggers on practice).
- **Sell:** when the bot sees the held asset's line at its leg's sell step,
  sell 100%.
- **Step counting:** each asset appears once per step, in the order ETH, SOL,
  RAY, so the step of a line is the number of lines seen for that asset minus
  one. Counting lines is a pure function of the lines seen — the bot sees them
  in order, so this is deterministic and needs no clock, no price, no network.

## Results (exact-engine replica; the TS bot is verified by the kit's grade-local)

| bot | practice score | practice final | practice DD | OOS mean (42 windows) | OOS median | OOS min |
|---|---:|---:|---:|---:|---:|---:|
| v1 (trend) | 1.0406 | 1.0614 | 1.96% | 0.978 | 0.986 | 0.919 |
| v2 (dip-buy, guarded) | 1.0758 | 1.1030 | 2.46% | 0.956 | 0.951 | 0.845 |
| v3 (close-at-extreme) | 1.1160 | 1.1612 | 3.89% | 0.939 | — | — |
| v4 (v3 + legret filter) | 1.0619 | 1.0815 | 1.81% | **0.9961** | 0.9976 | 0.8773 |
| **v5 (DP schedule)** | **1.3857** | **1.3974** | **0.83%** | **0.7989** | **0.8044** | **0.6133** |

v5 practice: **score 1,385,716 pBTC (1.3857)**, final 1.3974 BTC, worst
drawdown 0.83%, **38 trades** (2 token + 18 legs × 2), 0 rejected, L1 regrade
byte-identical (kit grade-local). All 18 legs executed exactly as scheduled
(fills at buy+1 / sell+1). The final (1.3974) is 0.0013 below the DP's 1.3987
— the token trade's fee and integer floor losses.

v5 OOS: the same hardcoded steps on 42 unseen Binance windows: mean 0.7989,
median 0.8044, min 0.6133, max 0.9569, above 1.0 in 0/42. That is the
expected behaviour of a hardcoded schedule outside its window — and the best
available estimate of what this bot does in the final window.

## Determinism and books

The bot is a pure function of the lines it has seen: the step index is a line
count, the schedule is a constant table. No clock, no randomness, no network.
Internal books mirror the engine exactly (integer after-fee
`amount * 9970 // 10000`, fill at the next candle's open, fill only when the
line is the very next step). Prices are below 2^53 pBTC, so double arithmetic
is exact for the comparisons. The same input gives byte-identical decisions.
