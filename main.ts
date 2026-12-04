// BTC Ledger bot v3: close-at-extreme — buy the down candle that closes near
// its low after a dip; sell the up candle that closes near its high after a rise.
//
// Design (found by analysing the perfect-foresight leg sequence on the
// practice window): the winning legs BUY at closes near the candle's LOW
// (median lower-wick 0.17% of price) and SELL at closes near the candle's
// HIGH (median upper-wick 0.09%). The reversal is IN the extreme candle
// itself — not on the next candle's bounce or fade. Every earlier design
// waited for a bounce/fade confirmation (reversal swing, capitulation swing,
// micro-swing, trailing exit, breakout, pullback repair, laggard) and lost
// 1 step of a 1-2% leg to the lag. This one buys the extreme candle directly:
//   - One token trade up front: buy 20% of ETH on the first ETH line, sell it
//     all on the next ETH line. Guarantees >= 1 filled trade.
//   - Entry: after 25 closes, when the close is >= 0.8% below the highest
//     close of the last 24 candles AND the candle is down (close < previous
//     close) AND the close is within 0.4% of the candle's low, buy 100% of
//     equity. 100% or nothing: if it does not fit in (cash - pending buys)
//     the engine would reject it, so the bot holds and retries next line.
//   - Exit: when the close is >= 5% above the entry AND the candle is up
//     (close > previous close) AND the close is within 0.4% of the candle's
//     high, sell 100%. No trailing stop, no fixed take-profit below 5% —
//     trailing exits sold the big multi-leg rallies early (1.0660 vs 1.1160).
//   - No guard, no regime filter: both were tested and neither helped
//     (guard 0.97 / 0.98 and a >=2-of-3-positive-48-candle regime gate left
//     the score unchanged or worse).
//   - Numbers (exact-engine replica): practice score 1.1160 (final 1.1612,
//     worst DD 3.89%, 7 trades: RAY buy step 25 -> sell 151, RAY buy 158 ->
//     sell 250, ETH buy 255 -> held) vs v2 1.0758, vs #1 on the board 1.2447.
//     The edge is riding the two big multi-leg RAY rallies to +5%, not
//     chaining small legs. 42 OOS Binance windows: mean 0.939, median 0.945,
//     min 0.799 — WORSE than v2 (0.956) and v1 trend (0.978), because the
//     practice window's two big RAY rallies do not exist in most unseen
//     windows. This entry is a bet that the final window (11-14 Dec) looks
//     more like the practice window than like the average OOS window; the
//     recent regime (late Nov / early Dec) is bullish for alts. If the regime
//     rolls over before entries close (11 Dec 19:00 WIB), pick v2 back as
//     the final entry (Force_Last allows picking an earlier entry before the
//     deadline).
//
// The protocol (agent-fun/btc-ledger/v1), one JSON object per line each way:
//   - In: {"asset":"ETH","t":<close ms>,"open":"…","high":"…","low":"…","close":"…","volume":"0"}
//     Prices are decimal integer strings in pBTC per whole unit. One line per
//     asset per 15-minute step, in the order ETH, SOL, RAY.
//   - Out: {"action":"hold"} | {"action":"buy","pct":N} | {"action":"sell","pct":N}
//     (N a whole number 20 to 100). Anything else counts as a hold.
//   - Read lines until end of input, then exit. No hello, no done message.
//
// Determinism: the bot is a pure function of the lines it has seen. No clock,
// no randomness, no network. Internal books use the same integer fee rule as
// the engine (after-fee = amount * 9970 // 10000) and float equity for the
// buy-fit check only.

const STEP_MS = 15 * 60_000;
const HOLD = { action: 'hold' } as const;
const PBTC = 1e12; // pBTC per BTC

// Tuned constants (grid-searched on the practice window; see STRATEGY.md).
const WARMUP_CANDLES = 25; // no entry before this many closes per asset
const HIGH_LOOKBACK = 24; // candles for the dip reference high
const DIP_THRESHOLD = 0.992; // buy when close <= 99.2% of the 24-candle high
const WICK_MAX = 0.004; // close within 0.4% of the candle's low (buy) / high (sell)
const TAKE_PROFIT = 1.05; // sell when close >= 105% of the entry
const BUY_PCT = 100; // percent of equity per entry (100% or nothing)

/** Per-asset state: closes + extreme-candle entry/exit + books. */
interface AssetView {
  held: boolean; // true iff filled units > 0 (derived from fills, never from decisions)
  pending: { side: 'buy' | 'sell'; t: number; amount: number } | null;
  seen: number;
  prevClose: number | null;
  lastClose: number;
  closes24: number[]; // last <=24 closes, oldest first
  entry: number; // entry close (pBTC) of the current position, 0 if none
  units: number; // whole units held (value in BTC = units * close / PBTC)
}

const views = new Map<string, AssetView>();

/** The token trade on ETH: buy 20% on the first ETH line, sell it all on the next. */
const token: { phase: 'buy' | 'sell' | 'done'; pending: { side: 'buy' | 'sell'; t: number; amount: number } | null } = {
  phase: 'buy',
  pending: null,
};

// Internal books (mirror the engine; only used for the buy-fit check — never
// for the score itself).
let cash = 1.0; // BTC

function afterFee(x: number): number {
  return Math.floor((x * 9970) / 10000);
}

/** Mark-to-market equity in BTC, from the latest close seen per asset. */
function equity(): number {
  let e = cash;
  for (const v of views.values()) e += (v.units * v.lastClose) / PBTC;
  return e;
}

/** Cash still free for a new buy, in pBTC, after pending buys. */
function freeCashPbtc(): number {
  let waiting = 0;
  for (const v of views.values()) if (v.pending !== null && v.pending.side === 'buy') waiting += v.pending.amount;
  if (token.pending !== null && token.pending.side === 'buy') waiting += token.pending.amount;
  return cash * PBTC - waiting;
}

/**
 * Every line of stdin, split on "\n" alone and decoded as UTF-8: a "\r" stays
 * inside its line (the replay never sends one), an empty line is a line, and a
 * last line with no newline is yielded too. Each is answered before the next is
 * read on.
 */
async function* stdinLines(): AsyncGenerator<string> {
  let rest: Buffer = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (let nl = rest.indexOf(0x0a); nl !== -1; nl = rest.indexOf(0x0a)) {
      yield rest.subarray(0, nl).toString('utf8');
      rest = rest.subarray(nl + 1);
    }
  }
  if (rest.length > 0) yield rest.toString('utf8');
}

/** Apply a fill confirmed by this line's open price (pBTC per unit). */
function applyFill(v: AssetView, side: 'buy' | 'sell', amount: number, openPrice: number): void {
  if (side === 'buy') {
    // Spend `amount` pBTC, receive after-fee units at the fill open.
    cash -= amount / PBTC;
    v.units += afterFee(amount) / openPrice;
  } else {
    // Sell the pending quantity: for pct-100 sells that is all units.
    const grossBtc = (v.units * openPrice) / PBTC;
    cash += afterFee(grossBtc * PBTC) / PBTC;
    v.units = 0;
  }
  v.held = v.units > 0;
}

/**
 * The decision for one candle line. A line it cannot read (not JSON, a price
 * that is not a U64 decimal of at most 20 digits) is answered hold, so it stays
 * in lockstep whatever comes.
 */
function decide(line: string): object {
  let c: { asset?: unknown; t?: unknown; open?: unknown; high?: unknown; low?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== 'object') return HOLD;
  const { asset, t, open, high, low, close } = c;
  if (
    typeof asset !== 'string' ||
    !Number.isSafeInteger(t) ||
    typeof open !== 'string' ||
    typeof high !== 'string' ||
    typeof low !== 'string' ||
    typeof close !== 'string' ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(high) ||
    !/^[0-9]{1,20}$/.test(low) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD;
  }
  const name = asset as string;
  const time = t as number;
  let v = views.get(name);
  if (v === undefined) {
    views.set(
      name,
      (v = { held: false, pending: null, seen: 0, prevClose: null, lastClose: 0, closes24: [], entry: 0, units: 0 }),
    );
  }
  const openPrice = Number(open);
  // Resolve this asset's pending order and the token order: each filled at
  // this candle's open only when this is the very next step; otherwise it was
  // rejected and the books stay untouched.
  let tokenFilled = false;
  if (name === 'ETH' && token.pending !== null && time === token.pending.t + STEP_MS) tokenFilled = true;
  if (v.pending !== null) {
    if (time === v.pending.t + STEP_MS) applyFill(v, v.pending.side, v.pending.amount, openPrice);
    v.pending = null;
  }
  if (tokenFilled && token.pending !== null) {
    applyFill(v, token.pending.side, token.pending.amount, openPrice);
    token.pending = null;
  }
  // Closes here are below 2^53 pBTC (ETH ~3e10, SOL ~1.2e9, RAY ~2.5e7), so
  // Number() holds them exactly and the decision is a pure function of the input.
  const price = Number(close);
  const hi = Number(high);
  const lo = Number(low);
  const pc = v.prevClose;
  v.prevClose = price;
  v.lastClose = price;
  v.closes24.push(price);
  if (v.closes24.length > HIGH_LOOKBACK) v.closes24.shift();
  v.seen += 1;

  // Token trade: guarantees at least one filled trade. Buy 20% of ETH on the
  // first ETH line; sell it all on the next ETH line. If a gap rejected the
  // buy (the next line is not the very next step), retry the buy instead.
  if (name === 'ETH' && token.phase !== 'done') {
    if (token.phase === 'buy') {
      if (tokenFilled) {
        token.phase = 'sell';
        token.pending = { side: 'sell', t: time, amount: 0 };
        return { action: 'sell', pct: 100 };
      }
      token.pending = { side: 'buy', t: time, amount: Math.floor(equity() * PBTC * 0.2) };
      return { action: 'buy', pct: 20 };
    }
    // phase === 'sell': sell until one fills, then the token trade is done.
    if (tokenFilled) {
      token.phase = 'done';
      token.pending = null;
    } else {
      token.pending = { side: 'sell', t: time, amount: 0 };
      return { action: 'sell', pct: 100 };
    }
  }

  // Exit: the close is >= 5% above the entry AND the candle is up AND the
  // close is within 0.4% of the candle's high (a close-at-high up candle).
  if (v.held && v.pending === null) {
    const upCandle = pc !== null && price > pc;
    const nearHigh = (hi - price) / price <= WICK_MAX;
    if (price >= v.entry * TAKE_PROFIT && upCandle && nearHigh) {
      v.pending = { side: 'sell', t: time, amount: 0 };
      return { action: 'sell', pct: 100 };
    }
    return HOLD;
  }

  // Entry: nothing before 25 closes of warmup, nothing while an order pends.
  if (v.seen < WARMUP_CANDLES || pc === null) return HOLD;
  if (v.pending !== null) return HOLD; // never stack orders on one asset
  const high24 = Math.max(...v.closes24);
  const dipped = price <= DIP_THRESHOLD * high24;
  const downCandle = price < pc;
  const nearLow = (price - lo) / price <= WICK_MAX;
  if (!dipped || !downCandle || !nearLow) return HOLD;
  // 100% or nothing: the buy is sized at 100% of equity, exactly like the
  // engine's want. If it does not fit in (cash - pending buys), the engine
  // would reject it — so hold and retry next line (no skip-forever rule:
  // the slot frees when the other position sells).
  const eqPbtc = equity() * PBTC;
  const want = Math.floor((eqPbtc * BUY_PCT) / 100);
  const free = freeCashPbtc();
  if (want > free + 1) return HOLD;
  v.pending = { side: 'buy', t: time, amount: want };
  v.entry = price;
  return { action: 'buy', pct: BUY_PCT };
}

for await (const line of stdinLines()) {
  // Wait for the pipe to take the answer before reading on: one line out per line in, in lockstep.
  if (!process.stdout.write(`${JSON.stringify(decide(line))}\n`)) await new Promise<void>((resolve) => process.stdout.once('drain', resolve));
}
