'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { fit, features, settle, plan } = require(process.env.BTC_MODEL || '../model.js');

const hour = 3600000;
const epoch = Date.UTC(2025, 0, 1);
const auxiliary = ['oi', 'funding', 'chain'];

function near(actual, expected, tolerance = 1e-9) {
  assert.ok(Number.isFinite(actual) && Math.abs(actual - expected) <= tolerance,
    'expected ' + expected + ', got ' + actual);
}

// Deterministic synthetic bars to test execution and timing, not profitability.
function fixture(n = 357) {
  const rows = [], oi = [], funding = [], chain = [];
  for (let i = 0; i < n; ++i) {
    const close = 25000 + 350 * Math.sin(i / 7) + 75 * Math.cos(i / 2)
      + 16 * Math.sin(i / 1.7) + 1.1 * i;
    const open = i ? rows[i-1][4] : close - 5;
    const volume = 190 + i % 29 + (i % 9 === 1 ? 280 : 0);
    const time = epoch + i * hour;
    rows.push([time, open, Math.max(open, close) + 26, Math.min(open, close) - 18,
      close, volume, volume * (.5 + .13 * Math.sin(i / 8))]);
    oi.push([time, 15100 + 78 * Math.cos(i / 4)]);
    if (!(i % 8)) funding.push([time, .00014 * Math.sin(i / 23)]);
    if (!(i % 24)) chain.push([time, 500000 + i * 17]);
  }
  const asof = epoch + n * hour;
  oi.push([asof, 15100 + 78 * Math.cos(n / 4)]);
  return { rows, step: hour, asof, oi, funding, chain };
}

function prefix(input, n) {
  const asof = input.rows[n-1][0] + input.step;
  const cut = { ...input, rows: input.rows.slice(0, n), asof };
  for (const key of auxiliary) cut[key] = input[key].filter(([t]) => t <= asof);
  return cut;
}

test('the same prefix produces the same features despite later bars and timestamps', () => {
  const full = fixture();
  const cut = prefix(full, 265);
  const n = cut.rows.length;
  assert.deepEqual(features(full).slice(0, n), features(cut));
  const poisoned = { ...cut };
  for (const key of auxiliary) poisoned[key] = [...cut[key], [cut.asof + 1, 987654321]];
  const a = fit(cut), b = fit(poisoned);
  assert.deepEqual(features(cut), features(poisoned));
  assert.deepEqual(a.signal, b.signal);
  assert.deepEqual(a.evaluate(), b.evaluate());
  const pending = full.rows[n];
  assert.deepEqual(a.preview(pending), b.preview(pending));
  for (const neighbor of a.signal.nearest) {
    assert.ok(neighbor.time + 3 * hour < cut.asof, 'unresolved label used in prediction');
  }
});

test('only aligned OI, settled funding and comparable weekly data enter features', () => {
  const x = fixture();
  const end = x.asof;
  x.oi = [[end-hour, 2000], [end, 2050]];
  x.funding = [[end-hour, -.000125]];
  x.chain = [[end-7*24*hour, 1000], [end, 1060]];
  for (const b of x.rows.slice(-3)) b[6] = .6 * b[5];
  const f = features(x).at(-1);
  near(f.oiPct, 2.5);
  near(f.fundPct, -.0125);
  near(f.chainPct, 6);
  near(f.taker, 20);
  const shifted = [[end - hour, 2000], [end - 1, 2050]];
  assert.equal(features({ ...x, oi: shifted }).at(-1).oiPct, null);
  assert.equal(features({ ...x, oi: [[end-hour+1, 2000], [end, 2050]] }).at(-1).oiPct, null);
  const sparse = { ...x, oi: [[end-hour, 0], [end, 2050]],
    funding: [[end-10*hour, .000125]], chain: [[end, 1060]] };
  sparse.rows.at(-1)[6] = undefined;
  const absent = features(sparse).at(-1);
  for (const key of ['oiPct','taker','fundPct','chainPct']) assert.equal(absent[key], null);
  const barsOnly = fit({ rows: x.rows.map(b=>b.slice(0,6)), asof:end, step:hour });
  assert.deepEqual(barsOnly.signal.overlap, [0,0,0,0]);
  assert.ok(Number.isFinite(barsOnly.signal.short.edge));
});

test('invalid auxiliary values are not interpreted as real percent changes', () => {
  const x = fixture();
  const malformed = { ...x, oi: [[x.asof-hour, 500], [x.asof, null]],
    funding: [[x.asof, NaN]], chain: [[x.asof-168*hour, 50],[x.asof,-1]] };
  const f = features(malformed).at(-1);
  for (const key of ['oiPct', 'fundPct', 'chainPct']) assert.equal(f[key], null, key);
});

test('invalid market data and invalid transaction costs are rejected', () => {
  const x = fixture(180);
  assert.throws(() => fit(fixture(119)));
  for (const step of [0, -1, NaN]) assert.throws(() => fit({ ...x, step }));
  for (const asof of [x.asof-1, NaN]) assert.throws(() => fit({ ...x, asof }));
  for (const [col, value] of [[0, epoch], [0, x.rows[20][0]+hour], [1, NaN], [2, 0],
    [3, -1], [4, Infinity], [5, -10]]) {
    const bad = fixture(180);
    bad.rows[20][col] = value;
    assert.throws(() => fit(bad));
  }
  for (const cost of [{ fee: -1 }, { slip: Infinity }, { fee: NaN }, { slip: 1000 }])
    assert.throws(() => fit(x, cost));
});

test('stale data vetoes an otherwise directional signal and blocks a live preview', () => {
  const x = fixture();
  const trade = fit(x).evaluate().strategies.ai.trades[0];
  assert.ok(trade, 'fixture must exercise an active position');
  const cut = prefix(x, (trade.signalTime - epoch) / hour);
  assert.equal(fit(cut).signal.signal, trade.side);
  for (const stale of [{...cut, stale:true}, {...cut, asof:cut.asof+hour}]) {
    const m = fit(stale);
    assert.equal(m.signal.signal, 0);
    assert.ok(m.signal.rejects.includes('stale'));
    assert.equal(m.preview(x.rows[cut.rows.length]), null);
  }
});

const f = { price: 90, longRisk: 2, shortRisk: 2 };
function path(...future) {
  return [[90, 91, 89, 90], ...future].map((b,i) => [epoch + i*hour, ...b, 1]);
}

test('next-open entries, mirrored long/short P&L, time exits and two-sided costs', () => {
  const bars = path([100,101,99,100], [100,101,99,100], [100,101,99,101]);
  for (const side of [1, -1]) {
    const t = settle(bars, 0, f, side, 7);
    assert.equal(t.entry, 100);
    assert.equal(t.entryTime, bars[1][0]);
    assert.equal(t.exitBar, bars[3][0]);
    assert.equal(t.reason, 'time');
    near(t.stop, 100-side*2);
    near(t.target, 100+side*3.3);
    near(t.gross, side*1);
    near(t.cost, .07*(1+101/100));
    near(t.net, t.gross-t.cost);
    near(settle(bars,0,f,side,0).net, t.gross);
    near(settle(bars,0,f,side,14).net, t.net-t.cost);
    assert.equal(plan(f,side).entry, 90);
  }
});

test('same-bar ambiguity takes the stop first, adverse gaps fill at the open', () => {
  for (const side of [1,-1]) {
    const first = [100,101,99,100], both = [100,107,93,100];
    const stop = settle(path(first,both,first),0,f,side,0);
    assert.equal(stop.reason,'stop');
    near(stop.exit,100-2*side);
    const badOpen=100-side*5, goodOpen=100+side*5;
    const gap = settle(path(first,[badOpen,107,93,100],first),0,f,side,0);
    assert.equal(gap.reason,'gap');
    near(gap.exit,badOpen);
    const take = settle(path(first,[goodOpen,107,93,100],first),0,f,side,0);
    assert.equal(take.reason,'target');
    near(take.exit,100+3.3*side);
  }
});

test('walk-forward scores are causal, chronological, non-overlapping and reconciled', () => {
  const x=fixture(), evaluation=fit(x).evaluate();
  const start=Math.floor(x.rows.length*.7);
  assert.equal(evaluation.from,x.rows[start][0]);
  assert.equal(evaluation.to,x.asof);
  assert.equal(evaluation.bars,x.rows.length-start);
  const ai=evaluation.strategies.ai;
  assert.ok(ai.long.count>0 && ai.short.count>0, 'fixture exercises both sides');
  for (const [name,s] of Object.entries(evaluation.strategies)) {
    assert.equal(s.count,s.long.count+s.short.count);
    assert.equal(s.count,s.trades.length);
    let prevExit=-Infinity, nav=1;
    for(const t of s.trades) {
      const n=(t.signalTime-epoch)/hour;
      assert.ok(t.signalTime>=evaluation.from);
      assert.equal(t.entryTime,t.signalTime);
      assert.equal(t.entry,x.rows[n][1]);
      assert.ok(t.entryTime>prevExit && t.exitBar>=t.entryTime);
      assert.ok(t.exitBar<evaluation.to && t.exitBar<t.entryTime+3*hour);
      if(name==='ai') assert.equal(fit(prefix(x,n)).signal.signal,t.side);
      nav*=1+t.net/100;
      prevExit=t.exitBar;
    }
    near(s.returnPct,(nav-1)*100,1e-6);
    if(!s.count) assert.equal(s.win,null);
    assert.ok(s.drawdown<=0);
  }
});

test('preview is isolated, ignores unfinished volume, and rejects bad prices and wrong times', () => {
  const x=fixture(), m=fit(x), before=JSON.stringify({input:x,signal:m.signal,eval:m.evaluate()});
  const p=x.rows.at(-1)[4], b=[x.asof,p,p+75,p-40,p+10,123,12];
  const a=m.preview(b);
  assert.ok(a && [1,0,-1].includes(a.signal));
  assert.deepEqual(a,m.preview([...b.slice(0,5),9999999,9999999]));
  assert.equal(m.preview([x.asof-hour,...b.slice(1)]),null);
  assert.equal(m.preview([x.asof+hour,...b.slice(1)]),null);
  assert.equal(m.preview(null),null);
  for (const bad of [NaN,Infinity,-5,p+100]) {
    const z=b.slice();z[4]=bad;
    assert.equal(m.preview(z),null);
  }
  assert.equal(JSON.stringify({input:x,signal:m.signal,eval:m.evaluate()}),before);
});
