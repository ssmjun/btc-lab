'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { series } = require('../indicators')
const step = 900000
const bar = (i, patch = {}) => ({
  time: i * step, open: 100 + i, high: 103 + i, low: 99 + i, close: 101 + i,
  volume: 10, buy: 6, ...patch
})
const input = (n, start = 0) => Array.from({length: n}, (_, i) => bar(i + start))
const near = (x, y) => assert.ok(Math.abs(x - y) < 1e-10, x + ' vs ' + y)

test('UTC aggregation drops incomplete edge groups and preserves taker quantities', () => {
  const sample = input(10, 1)
  const a = series(sample, 60)
  assert.equal(a.length, 1)
  const b = a[0]
  assert.deepEqual([b.time,b.closeTime,b.open,b.high,b.low,b.close,b.volume,b.buy,b.buyPct],
    [4*step,8*step,104,110,103,108,40,24,60])
  near(b.bodyRatio, 4/7)
  near(b.upperWickRatio, 2/7)
  near(b.lowerWickRatio, 1/7)
  delete sample[5].buy
  assert.equal(series(sample, 60)[0].buyPct, null)
  assert.equal(series(input(15), 240).length, 0)
  assert.equal(series(input(16), 240)[0].closeTime, 16*step)
})

test('SMA-seeded EMA, Wilder ATR and RSI have independent warmup windows', () => {
  const a = series(input(60))
  for (const n of [9,21,50]) {
    assert.equal(a[n-2]['ema'+n], null)
    near(a[n-1]['ema'+n], 100 + (n+1)/2)
    near(a[59]['ema'+n], 160 - (n-1)/2)
  }
  assert.equal(a[12].atr, null)
  assert.equal(a[13].atr, 4)
  assert.equal(a[13].rsi, null)
  assert.equal(a[14].rsi, 100)
  const gap = series(input(15).concat(bar(15, {open: 103, close: 101, low:100, high:106})))[15]
  near(gap.rsi, 100 * 13/27)
  near(gap.atr, (13*4+15)/14)
})

test('Current candle excluded from prior range and volume baseline', () => {
  const a = series(input(20).concat(bar(20,{high:500,low:1,volume:25})))
  assert.equal(a[19].relativeVolume, null)
  assert.deepEqual([a[20].priorHigh,a[20].priorLow,a[20].relativeVolume], [122,99,2.5])
})

test('VWAP uses native HLC3 even when aggregated, resets daily and skips truncated sessions', () => {
  const sample = input(100)
  sample[0].volume = 90
  const vwap = (a, b) => sample.slice(a,b).reduce((n,t)=>n+(t.high+t.low+t.close)/3*t.volume,0)
    / sample.slice(a,b).reduce((n,t)=>n+t.volume,0)
  near(series(sample, 240)[0].vwap, vwap(0,16))
  near(series(sample, 60)[0].vwap, vwap(0,4))
  const partial = series(sample.slice(1), 60)
  assert.equal(partial.at(-2).vwap, null)
  near(partial.at(-1).vwap, vwap(96,100))
})

test('Flat and empty markets yield finite or null values', () => {
  const a = series(input(60).map(({time})=>({time,open:1,high:1,low:1,close:1,volume:0,buy:0}))).at(-1)
  assert.deepEqual([a.rsi,a.atr,a.vwap,a.buyPct,a.relativeVolume,a.bodyRatio],[50,0,null,null,null,0])
})

test('No repaint across supported frames and no gap interpolation', () => {
  const sample = input(1100)
  for (const m of [15,60,240]) {
    const prefix = series(sample.slice(0,1007), m)
    assert.deepEqual(prefix, series(sample, m).slice(0,prefix.length))
  }
  assert.throws(()=>series([bar(0),bar(2)],240),RangeError)
  assert.throws(()=>series([bar(0),bar(0)]),RangeError)
  assert.throws(()=>series([bar(0,{low:102})]),RangeError)
  assert.throws(()=>series(input(300),30),RangeError)
})

const { native } = require('../indicators')
test('Native 15m, 1h and 4h means use full windows, correct type and signed percentage gaps', () => {
  for (const m of [15,60,240]) {
    const source = input(260).map((b,i) => ({...b, time: i*m*60000}))
    Object.assign(source[259], {close: 300, low:290})
    const sma = native(source, m)
    const ema = native(source, m, {type:'ema'})
    assert.equal(sma[259].closeTime, 260*m*60000)
    for (const n of [20,60,120,240]) {
      for (const a of [sma,ema]) {
        assert.equal(a[n-2]['ma'+n], null)
        assert.equal(a[n-2]['gap'+n], null)
        near(a[n-1]['ma'+n], 100 + (n+1)/2)
        near(a[259]['gap'+n], 100*(300/a[259]['ma'+n] - 1))
      }
      near(sma[259]['ma'+n], source.slice(-n).reduce((s,b)=>s+b.close,0)/n)
      const previous = ema[258]['ma'+n]
      near(ema[259]['ma'+n], previous + (300-previous)*2/(n+1))
    }
    assert.ok(sma[259].gap20 < 0 && sma[259].gap240 > 0)
    assert.deepEqual(native(source, m, {asOf:259*m*60000+123}), sma.slice(0,259))
    assert.deepEqual(native(source.concat({...source.at(-1), confirmed:false}),m), sma)
    assert.throws(()=>native(source.slice(1).concat(source.slice(0,1)),m))
  }
  assert.throws(()=>native(input(10),15,{type:'unknown'}))
  assert.throws(()=>native(input(10),60))
})

// A quick fall exhausts RSI, a bounce follows, then a lower low on a smaller RSI move.
// Reflecting prices around 100 gives the inverse without changing the pivot timing.
const swing = (sign = 1) => {
  const closes = [...Array(16).fill(100),98,90,94,98,97,94,89,93,95,...Array(13).fill(95)]
  return closes.map((v,i) => {
    const close = 100 + sign*(v - 100)
    return bar(i, {open:close,high:close+1,low:close-1,close})
  })
}
test('Both regular divergences appear only after two right-hand closed neighbors', () => {
  for (const sign of [1,-1]) {
    const raw = swing(sign)
    const a = native(raw,15)
    const d = a[24].divergence
    assert.ok(a.slice(0,24).every(b => b.divergence === null))
    assert.equal(d.kind,sign === 1 ? 'bullish' : 'bearish')
    assert.equal(d.from.time,17*step)
    assert.equal(d.to.time,22*step)
    assert.equal(d.confirmedAt,25*step)
    assert.equal(d.age,0)
    assert.ok(sign*(d.from.price-d.to.price)>0 && sign*(d.to.rsi-d.from.rsi)>0)
    assert.deepEqual(native(raw,15,{asOf:25*step-1}),a.slice(0,24))
    assert.equal(a[34].divergence.age,10)
    assert.equal(a[35].divergence,null)
    const broken = 100 - sign*14
    raw[25] = bar(25,{open:broken,high:broken+1,low:broken-1,close:broken})
    const second = native(raw,15)
    assert.deepEqual(second[24].divergence,d)
    assert.equal(second[25].divergence,null)
  }
})
test('Equal pivot lows and highs are not a confirmed divergence', () => {
  const input = swing()
  input[21].low=input[22].low
  assert.equal(native(input,15)[24].divergence,null)
})
