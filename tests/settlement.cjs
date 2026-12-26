/*
 * From the repository root:
 *   node tests/settlement.cjs ../intraday-data.json
 *
 * Reconstruct each UTC settlement with a 1,000-bar window. Only when the
 * previous position is uncertain, retry with up to 2,000 and 3,000 bars.
 * Use at most 32 rates with publication times known at the simulated time.
 * The Python ledger supplies expected positions and fills. The open bar
 * supplies only its first traded price and whether a trade occurred.
 * Without a snapshot argument, only the synthetic edge tests run.
 */
'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const {read} = require('../settlement.js');
const STEP = 300000, SLOT = 8 * 3600000, DAY = SLOT * 3;
const WAITS = {'5m': STEP, '15m': 3 * STEP, '1h': 12 * STEP};
const T = Date.UTC(2025, 0, 1);
const HIT = -0.00002001, LIMIT = -0.00002;

function fixture(now, qualifies = t => t === T, size = 1000) {
  const current = Math.floor(now / STEP) * STEP;
  const rows = Array.from({length: size}, (_, i) => {
    const t = current - (size - 1 - i) * STEP;
    // A red candle after T must not veto a qualifying prior 8h move.
    return [t, 100, 103, 96, t < T ? 102 : 97, 1, 0.5];
  });
  const funding = [];
  for (let t = T - 31 * SLOT; t <= T; t += SLOT)
    funding.push([t + 7, qualifies(t) ? HIT : LIMIT, 100]);
  return {now, received: now, confirmedThrough: current, rows, funding};
}

function paused(input, tf = '5m') {
  const s = read(input, tf);
  assert.equal(s.status, 'paused');
  assert.ok(s.reason);
  assert.ok(!s.position);
}

for (const [tf, delay] of Object.entries(WAITS)) {
  test(tf + ' waits one full candle, then uses its successor open exactly once', () => {
    const at = T + delay;
    const before = read(fixture(at - 1), tf);
    assert.equal(before.status, 'waiting');
    assert.equal(before.entry, at);
    assert.equal(before.met, 2);
    assert.equal(before.position, null);
    for (const now of [at, at + 1, at + STEP]) {
      const input = fixture(now);
      input.rows.find(r => r[0] === at)[1] = 101;
      const s = read(input, tf);
      assert.equal(s.status, 'holding');
      assert.deepEqual(s.position, {time: T, entry: at, price: 101, exit: T + DAY});
    }
    const equal = fixture(at, () => false);
    assert.equal(read(equal, tf).status, 'flat');
    const doji = fixture(at);
    doji.rows.find(r => r[0] === T - STEP)[4] = 100;
    assert.equal(read(doji, tf).status, 'flat');
    assert.equal(read(doji, tf).met, 1);
  });

  test(tf + ' blocks overlapping setups, expires before re-entry, needs a known flat state', () => {
    const at = T + delay;
    for (const age of [1, 2, 3]) {
      const input = fixture(at, t => t === T || t === T - age * SLOT);
      const s = read(input, tf);
      assert.equal(s.status, 'holding');
      assert.equal(s.position.entry, at - (age === 3 ? 0 : age * SLOT));
    }
    const noReset = fixture(at, () => true);
    paused(noReset, tf);
    const oneMiss = fixture(at, t => t !== T - SLOT);
    paused(oneMiss, tf);
    const reset = fixture(at, t => t < T - 2 * SLOT || t === T);
    assert.equal(read(reset, tf).position.entry, at);
  });

  test(tf + ' distinguishes an untraded entry open from a missed one', () => {
    const at = T + delay;
    const pending = fixture(at);
    pending.rows.at(-1)[5] = 0;
    paused(pending, tf);
    const missed = fixture(at + STEP);
    missed.rows.at(-2)[5] = 0;
    assert.equal(read(missed, tf).status, 'missed');
    assert.equal(read(missed, tf).position, null);
    const blockedExit = fixture(at, t => t === T - DAY || t === T);
    blockedExit.rows.find(r => r[0] === T)[5] = 0;
    paused(blockedExit, tf);
  });
}

test('stale, out-of-order, gapped or unconfirmed input cannot signal', () => {
  const now = T + STEP;
  const a = fixture(now);
  paused({...a, received: now - 20001});
  paused({...a, received: now + 1});
  paused({...a, confirmedThrough: now - STEP});
  paused({...a, rows: a.rows.slice(-288)});
  paused({...a, rows: a.rows.slice(0, -1)});
  paused({...a, rows: null});
  paused({...a, funding: null});
  paused(a, '4h');
  for (const change of [
    x => x.rows.splice(-40, 1),
    x => { x.rows[0] = null; },
    x => { x.rows[999] = undefined; },
    x => { x.funding[30] = null; },
    x => { x.funding[31] = {}; },
    x => { x.rows.at(-20)[0] -= STEP; },
    x => { x.rows.at(-1)[4] = NaN; },
    x => { x.funding.at(-1)[1] = NaN; },
    x => x.funding.splice(-3, 1),
    x => x.funding.pop(),
    x => x.funding.push([T + 8, HIT, 100]),
    x => { x.funding.at(-1)[0] = now; },
    x => { x.funding.at(-1)[0] = now + 1; }
  ]) {
    const x = fixture(now);
    change(x);
    paused(x);
  }
  paused(fixture(T + 6));
  assert.equal(read(fixture(T + 7)).status, 'waiting');
});

function ledger(tf) {
  const file = path.resolve(__dirname, '../research/event-trades.csv');
  const lines = fs.readFileSync(file, 'utf8').trim().split(/\r?\n/);
  assert.ok(lines.shift().startsWith('strategy,tf,side,entry_ms,exit_ms,entry,exit,'));
  const trades = [];
  for (const line of lines) {
    const [strategy, frame, side, enter, leave, price] = line.split(',');
    if (strategy !== 'settlement' || frame !== tf) continue;
    assert.equal(side, 'long');
    assert.ok(!trades.length || trades.at(-1).exit < +enter);
    trades.push({time: +enter - WAITS[tf], entry: +enter, price: +price, exit: +leave});
  }
  assert.ok(trades.length);
  return trades;
}

function quote(bars, now, funding, limit) {
  const current = Math.floor(now / STEP) * STEP;
  const i = (current - bars[0][0]) / STEP;
  const rows = bars.slice(Math.max(0, i - limit + 1), i);
  const [t, op, , , , volume] = bars[i];
  assert.equal(t, current);
  // Avoid leaking the final OHLC or total volume into a simulated first tick.
  rows.push([t, op, op, op, op, volume > 0 ? 0.001 : 0, 0]);
  assert.equal(rows.length, Math.min(limit, i + 1));
  assert.ok(funding.length <= 32 && funding.at(-1)[0] <= now);
  return {rows, now, received: now, confirmedThrough: current, funding};
}

function reconstruct(bars, now, funding, tf) {
  const initial = read(quote(bars, now, funding, 1000), tf);
  let state = initial, limit = 1000;
  while (limit < 3000 && state.status === 'paused' && state.needsHistory) {
    limit += 1000;
    state = read(quote(bars, now, funding, limit), tf);
  }
  return {initial, state, limit};
}

test('retry up to 3,000 bars only for uncertain history and never infer a missing settlement', () => {
  for (const [tf, delay] of Object.entries(WAITS)) {
    // Only the longest window includes the two missed setups before T−19 slots.
    const now = T + delay;
    const {rows, funding} = fixture(now, t => t >= T - 19 * SLOT, 3000);
    const result = reconstruct(rows, now, funding, tf);
    assert.equal(result.limit, 3000);
    assert.equal(result.initial.status, 'paused');
    assert.equal(result.initial.needsHistory, true);
    assert.equal(result.state.status, 'holding');
    assert.equal(result.state.position.entry, now - SLOT);
    const noReset = reconstruct(rows, now, fixture(now, () => true).funding, tf);
    assert.equal(noReset.limit, 3000);
    assert.equal(noReset.state.status, 'paused');
    const missing = reconstruct(rows, now, funding.slice(0, -1), tf);
    assert.equal(missing.limit, 1000);
    assert.equal(missing.state.status, 'paused');
    assert.ok(!missing.state.needsHistory);
  }
});

function compare(data, tf, delay) {
  const start = Date.UTC(2023, 0, 1);
  const trades = ledger(tf);
  const entries = new Map(trades.map(p => [p.entry, p]));
  const scheduled = trades.filter(p => p.entry >= start && p.entry < data.asof);
  const events = data.funding.map(([t, rate, mark], i) => {
    const raw = data.fundingRawTimes[i];
    assert.ok(t <= raw && raw < t + STEP);
    return [raw, rate, mark];
  });
  let activeIndex = 0, samples = 0, observed = 0, slots = 0;
  const initial = {pauses: 0, pausedEntries: 0, reasons: {}};
  const final = {pauses: 0, pausedEntries: 0, reasons: {}};
  let retried2000 = 0, retried3000 = 0;
  function recordPause(counter, s, now) {
    assert.ok(!s.position && s.reason, new Date(now).toISOString());
    counter.reasons[s.reason] = (counter.reasons[s.reason] || 0) + 1;
    counter.pauses++;
    if (entries.has(now)) counter.pausedEntries++;
  }
  for (let t = start; t < data.asof; t += SLOT) {
    const fi = (t - data.funding[0][0]) / SLOT;
    assert.equal(data.funding[fi][0], t);
    const i = (t - data.rows[0][0]) / STEP;
    const hit = data.funding[fi][1] < LIMIT && data.rows[i - 1][4] > data.rows[i - 96][1];
    const entry = t + delay;
    const history = events.slice(Math.max(0, fi - 31), fi + 1);
    slots++;
    for (const now of [entry - 1, entry, entry + 1]) {
      if (now >= data.asof) continue;
      samples++;
      assert.ok(history.at(-1)[0] <= now);
      const result = reconstruct(data.rows, now, history, tf);
      if (result.initial.status === 'paused') recordPause(initial, result.initial, now);
      if (result.limit >= 2000) retried2000++;
      if (result.limit >= 3000) retried3000++;
      const state = result.state;
      const where = tf + ' ' + new Date(now).toISOString();
      while (activeIndex < trades.length && trades[activeIndex].exit <= now) activeIndex++;
      const p = trades[activeIndex];
      const active = p && p.entry <= now ? p : null;
      if (state.status === 'paused') {
        recordPause(final, state, now);
        continue;
      }
      assert.equal(state.time, t, where);
      assert.equal(state.timeStamp, history.at(-1)[0], where);
      assert.equal(state.hit, hit, where);
      assert.equal(state.entry, entry, where);
      assert.equal(state.next, t + SLOT, where);
      assert.deepEqual(state.position, active, where);
      const status = active ? 'holding' : !hit ? 'flat' : now < entry ? 'waiting' : 'missed';
      assert.equal(state.status, status, where);
      if (entries.has(now)) observed++;
    }
  }
  assert.equal(observed + final.pausedEntries, scheduled.length);
  assert.ok(observed, 'No usable entries');
  assert.equal(slots * 3, samples);
  for (const m of [initial, final]) m.pausedPct = (100 * m.pauses / samples).toFixed(4);
  console.log(tf, {slots, samples, observed, initial, retried2000, retried3000, final});
  assert.equal(final.pauses, 0, 'Every checkpoint in the archived period is recoverable');
}

const snapshot = process.argv[2];
test('live windows with history fallback match the settlement ledger at every entry boundary',
     {skip: !snapshot && 'Pass the recent 5m JSON or JSON.gz snapshot for full replay'}, () => {
  const bytes = fs.readFileSync(snapshot);
  const data = JSON.parse(snapshot.endsWith('.gz') ? zlib.gunzipSync(bytes) : bytes);
  assert.equal(data.market, 'perp');
  assert.equal(data.step, STEP);
  assert.equal(data.rows.at(-1)[0] + STEP, data.asof);
  assert.equal(data.funding.length, data.fundingRawTimes.length);
  for (const [tf, delay] of Object.entries(WAITS)) compare(data, tf, delay);
});
