// BTC Ledger bot v4: close-at-extreme + legret filter (trained model).
//
// Design: v3's entry signal (buy the down candle that closes near its low
// after a dip) PLUS a ridge-regression filter trained on 42 out-of-sample
// Binance windows. The filter predicts the realised leg return of entering
// with the v3 exit rule and only enters when the prediction is >= 1%.
//   - One token trade up front: buy 20% of ETH on the first ETH line, sell it
//     all on the next ETH line. Guarantees >= 1 filled trade.
//   - Entry: after 25 closes, when the close is >= 0.8% below the highest
//     close of the last 24 candles AND the candle is down (close < previous
//     close) AND the close is within 0.4% of the candle's low AND the
//     predicted leg return (ridge, 6 features) is >= 0.010, buy 100% of
//     equity. 100% or nothing: if it does not fit in (cash - pending buys)
//     the engine would reject it, so the bot holds and retries next line.
//   - Exit: when the close is >= 5% above the entry AND the candle is up
//     (close > previous close) AND the close is within 0.4% of the candle's
//     high, sell 100%.
//   - The 6 features (standardised with the training-set mean/sd, then a
//     linear ridge): dip24 (dip from the 24-candle high), lowwick (distance
//     of the close above the candle low), atr24 (mean 24-candle range as a
//     fraction of close), vol24 (sample std of the last 24 one-step returns),
//     is_SOL, is_RAY. Trained on all 42 OOS Binance windows (10,973 rows);
//     the practice window was never used for training or tuning.
//   - Numbers (exact-engine replica): practice score 1.0619 (final 1.0815,
//     5 trades, DD 1.81%) vs v3 1.1160 — WORSE on the bull practice window,
//     because the filter is cautious and skips rally entries. But 42 OOS
//     Binance windows: mean 0.9961, median 0.9976, min 0.8773 — the BEST
//     out-of-sample bot found so far, far above v1 (0.978), v2 (0.956) and
//     v3 (0.939). And on the decision-day regime watch (11 Dec, latest 288
//     candles 8-11 Dec, mixed/flat with a last-day rebound) it led clearly
//     at 0.9975 — the only bot with final above 1.0 (1.0232, DD 2.51%),
//     ahead of v3 0.9305, v7 0.8922 and v5 0.7690. That is why it is the
//     final entry: the 4-day regime cooled from bull to flat/down, and
//     this filter is the regime-awareness.
//   - No guard, no regime filter: the filter IS the regime-awareness.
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
// buy-fit check only. The ridge prediction is plain double arithmetic on
// closes far below 2^53, so the same input gives byte-identical decisions.

const STEP_MS = 15 * 60_000;
const HOLD = { action: 'hold' } as const;
const PBTC = 1e12; // pBTC per BTC

// Tuned constants (v3 entry/exit + the trained legret filter; see STRATEGY.md).
const WARMUP_CANDLES = 25; // no entry before this many closes per asset
const HIGH_LOOKBACK = 24; // candles for the dip reference high
const DIP_THRESHOLD = 0.992; // buy when close <= 99.2% of the 24-candle high
const WICK_MAX = 0.004; // close within 0.4% of the candle's low (buy) / high (sell)
const TAKE_PROFIT = 1.05; // sell when close >= 105% of the entry
const BUY_PCT = 100; // percent of equity per entry (100% or nothing)
const LEGRET_THRESHOLD = 0.01; // enter only when predicted legret >= 1%

// Ridge model on the realised leg return (trained on all 42 OOS Binance
// windows, 10,973 rows; practice never used for training or tuning).
// Features, in order: dip24, lowwick, atr24, vol24, is_SOL, is_RAY.
// Prediction: ym + sum(w[i] * (feat[i] - mu[i]) / sd[i]).
const FEAT_MU = [0.010896056357188528, 0.0016412093847970684, 0.005555953939329152, 0.0024397929625121126, 0.3388316777544883, 0.44290531304110087];
const FEAT_SD = [0.008004791584267805, 0.0017313743101994995, 0.004419113115171911, 0.0013549387449935278, 0.4733341206438209, 0.4967521362718568];
const RIDGE_W = [0.0009922042838621714, 0.002753525548459873, 0.005506894108399147, -0.0031285392663725274, 0.00036749773481897243, -0.004020620564499116];
const RIDGE_YM = 0.0006844031002876613;

/** Per-asset state: closes/highs/lows + extreme-candle entry/exit + books. */
interface AssetView {
  held: boolean; // true iff filled units > 0 (derived from fills, never from decisions)
  pending: { side: 'buy' | 'sell'; t: number; amount: number } | null;
  seen: number;
  prevClose: number | null;
  lastClose: number;
  closes: number[]; // all closes so far, oldest first
  highs: number[]; // all highs so far, oldest first
  lows: number[]; // all lows so far, oldest first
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

/** Sample standard deviation (ddof=1) of an array of numbers. */
function sampleStd(vals: number[]): number {
  if (vals.length < 2) return 0;
  const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
  let ss = 0;
  for (const x of vals) ss += (x - mean) * (x - mean);
  return Math.sqrt(ss / (vals.length - 1));
}

/**
 * The 6 ridge features for one asset, from the closes/highs/lows seen so far
 * (the current candle is already appended). Mirrors the training features:
 * dip24 = 1 - close / max(last 24 closes); lowwick = (close - low) / close;
 * atr24 = mean of (high - low) / close over the last 24 candles;
 * vol24 = sample std of the last 24 one-step returns; is_SOL / is_RAY.
 */
function features(v: AssetView, name: string, price: number, low: number): number[] {
  const cs = v.closes;
  const last24 = cs.slice(-24);
  const high24 = Math.max(...last24);
  const dip24 = 1 - price / high24;
  const lowwick = (price - low) / price;
  const n = cs.length;
  const start = Math.max(0, n - 24);
  let atrSum = 0;
  for (let i = start; i < n; i++) atrSum += (v.highs[i] - v.lows[i]) / cs[i];
  const atr24 = atrSum / (n - start);
  const rets: number[] = [];
  for (let i = Math.max(1, n - 24); i < n; i++) rets.push(cs[i] / cs[i - 1] - 1);
  const vol24 = sampleStd(rets);
  return [dip24, lowwick, atr24, vol24, name === 'SOL' ? 1 : 0, name === 'RAY' ? 1 : 0];
}

/** Ridge prediction of the realised leg return for one asset's current candle. */
function predictLegret(v: AssetView, name: string, price: number, low: number): number {
  const f = features(v, name, price, low);
  let m = RIDGE_YM;
  for (let i = 0; i < 6; i++) m += RIDGE_W[i] * ((f[i] - FEAT_MU[i]) / FEAT_SD[i]);
  return m;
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
      (v = { held: false, pending: null, seen: 0, prevClose: null, lastClose: 0, closes: [], highs: [], lows: [], entry: 0, units: 0 }),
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
  v.closes.push(price);
  v.highs.push(hi);
  v.lows.push(lo);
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
  const last24 = v.closes.slice(-24);
  const high24 = Math.max(...last24);
  const dipped = price <= DIP_THRESHOLD * high24;
  const downCandle = price < pc;
  const nearLow = (price - lo) / price <= WICK_MAX;
  if (!dipped || !downCandle || !nearLow) return HOLD;
  // Trained filter: enter only when the ridge predicts a realised leg return
  // of at least 1%. This is what keeps the bot out of the flat/down legs
  // that bleed fees in most unseen windows.
  if (predictLegret(v, name, price, lo) < LEGRET_THRESHOLD) return HOLD;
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
