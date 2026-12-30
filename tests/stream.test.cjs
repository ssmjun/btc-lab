'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const Stream = require('../stream.js')
const Flow = require('../flow.js')
require('../observation.js')
const saved = globalThis.OBSERVATION
const symbols = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT']
const frames = [15, 60, 240]
const quarter = 900000
const midnight = Date.UTC(2026, 11, 30)
const pairs = symbols.flatMap(symbol => frames.map(minutes => [symbol, minutes]))
const boundary = (ms, minutes) => ms - ms % (minutes * 60000)

function mockBinance(t, time = midnight + 5500) {
  const state = { time, calls: [], currentPrice: 110, incomplete: false, missing: false }
  t.mock.method(Date, 'now', () => state.time)
  const ok = body => ({ ok: true, json: async () => body })
  t.mock.method(globalThis, 'fetch', async (href, options) => {
    const url = new URL(href)
    state.calls.push(url)
    assert.equal(url.origin, 'https://fapi.binance.com')
    assert.equal(options.credentials, 'omit')
    if (url.pathname === '/fapi/v1/time') return ok({ serverTime: state.time })
    const q = url.searchParams, symbol = q.get('symbol')
    assert.ok(symbols.includes(symbol))
    if (url.pathname === '/fapi/v1/klines') {
      const minutes = { '15m': 15, '1h': 60, '4h': 240 }[q.get('interval')]
      const n = Number(q.get('limit'))
      assert.ok(minutes && [4, 1001].includes(n))
      const rows = Array.from({ length: n }, (_, i) => {
        const step = minutes * 60000
        const time = boundary(state.time, minutes) + (i - n + 1) * step
        const last = i === n - 1
        const close = last ? state.currentPrice : 105
        return [time, '100', '132', '99', String(close), '52', time + step - 1, '5000', 12, '31']
      })
      if (state.missing && symbol === 'ETHUSDT' && minutes === 60) rows.splice(1, 1)
      if (state.incomplete && symbol === 'BTCUSDT' && minutes === 15) rows.pop()
      return ok(rows)
    }
    const at = boundary(state.time, 15)
    assert.equal(Number(q.get('endTime')), at)
    if (url.pathname === '/futures/data/openInterestHist') {
      return ok([at - 4 * quarter, at, at + quarter].map((timestamp, i) =>
        ({ symbol, timestamp, sumOpenInterest: String(100 + i * 5) })))
    }
    if (url.pathname === '/fapi/v1/fundingRate') {
      return ok([{ symbol, fundingTime: at - 1000, fundingRate: '0.00005' },
        { symbol, fundingTime: at + 1, fundingRate: '0.3' }])
    }
    throw new Error('Unexpected market endpoint')
  })
  return state
}

test('saved observation has BTC, ETH and SOL native, complete, ordered bars, without running candles', () => {
  assert.deepEqual(Stream.symbols, symbols)
  assert.deepEqual(Stream.frames, frames)
  assert.deepEqual(Object.keys(saved.raw).sort(), symbols)
  assert.deepEqual(Object.keys(saved.flows).sort(), symbols)
  assert.ok(Number.isSafeInteger(saved.asOf))
  const initial = Stream.merge(saved)
  assert.equal(initial.asOf, saved.asOf)
  for (const symbol of symbols) {
    assert.deepEqual(Object.keys(saved.raw[symbol]), frames.map(String))
    for (const key of ['oi', 'funding']) {
      const samples = saved.flows[symbol][key]
      assert.ok(Array.isArray(samples))
      for (const [i, [time, value]] of samples.entries()) {
        assert.ok(Number.isSafeInteger(time) && time <= saved.asOf)
        if (i) assert.ok(samples[i - 1][0] < time)
        assert.ok(Number.isFinite(value))
      }
    }
  }
  for (const [symbol, m] of pairs) {
    const rows = saved.raw[symbol][m]
    const edge = boundary(saved.asOf, m)
    assert.equal(rows.length, 1000)
    assert.equal(initial.active[symbol][m], null)
    for (const [i, row] of rows.entries()) {
      assert.equal(row.length, 7)
      const [time, open, high, low, close, volume, buy] = row
      assert.equal(time, edge - (rows.length - i) * m * 60000)
      assert.ok([open, high, low, close, volume].every(Number.isFinite))
      assert.ok(high >= Math.max(open, close) && low <= Math.min(open, close) && low > 0 && volume >= 0)
      assert.ok(buy === null || (Number.isFinite(buy) && buy >= 0 && buy <= volume))
      assert.deepEqual(initial.bars[symbol][m][i], { time, open, high, low, close, volume, buy })
    }
  }
})

test('one clock and nine requests for a full snapshot, then a short tick updates only live data', async t => {
  const env = mockBinance(t)
  const data = await Stream.fetchMarket('full')
  const first = Stream.merge(data)
  assert.equal(env.calls.length, 1 + pairs.length)
  assert.equal(env.calls.filter(u => u.searchParams.get('limit') === '1001').length, pairs.length)
  env.time += 3000
  env.currentPrice = 125
  const tick = await Stream.fetchMarket('tick')
  assert.equal(env.calls.length, 2 * (1 + pairs.length))
  assert.equal(env.calls.filter(u => u.searchParams.get('limit') === '4').length, pairs.length)
  const next = Stream.merge(tick, first)
  assert.equal(next.asOf, env.time)
  for (const [s, m] of pairs) {
    assert.equal(data.raw[s][m].length, 1000)
    assert.equal(tick.raw[s][m].length, 3)
    assert.deepEqual(next.bars[s][m], first.bars[s][m])
    assert.equal(next.bars[s][m].at(-1).close, 105)
    assert.equal(first.active[s][m].close, 110)
    assert.equal(next.active[s][m].close, 125)
    assert.equal(next.active[s][m].time, midnight)
    assert.equal(next.active[s][m].closeTime, midnight + m * 60000)
  }
})

test('forced UTC rollover appends the confirmed close rather than the prior running quote', async t => {
  const env = mockBinance(t, midnight - 100)
  const prev = Stream.merge(await Stream.fetchMarket('full'))
  env.time = midnight + 1
  env.currentPrice = 119
  const tick = await Stream.fetchMarket('tick')
  const current = Stream.merge(tick, prev)
  const replay = Stream.merge(tick, current)
  for (const [s, m] of pairs) {
    const step = m * 60000
    const a = current.bars[s][m]
    assert.equal(prev.bars[s][m].length, 1000)
    assert.equal(a.length, 1001)
    assert.equal(prev.active[s][m].time, midnight - step)
    assert.equal(a.at(-1).time, prev.active[s][m].time)
    assert.equal(a.at(-1).close, 105)
    assert.notEqual(a.at(-1).close, prev.active[s][m].close)
    assert.equal(current.active[s][m].time, midnight)
    assert.equal(current.active[s][m].close, 119)
    assert.equal(replay.bars[s][m].length, 1001)
  }
})

test('a tick recovers up to three closes and forces a resync beyond the overlap window', async t => {
  const env = mockBinance(t)
  const initial = Stream.merge(await Stream.fetchMarket('full'))
  env.time += 3 * quarter
  const three = await Stream.fetchMarket('tick')
  assert.throws(() => Stream.merge(three), { resync: true })
  const recovered = Stream.merge(three, initial)
  for (const s of symbols) {
    assert.equal(recovered.bars[s][15].length, 1003)
    assert.equal(recovered.bars[s][60].length, 1000)
    assert.equal(recovered.bars[s][240].length, 1000)
  }
  env.time += quarter
  const four = await Stream.fetchMarket('tick')
  assert.throws(() => Stream.merge(four, initial), { resync: true })
  assert.equal(initial.bars.BTCUSDT[15].length, 1000)
  const resynced = Stream.merge(await Stream.fetchMarket('full'))
  assert.equal(resynced.bars.ETHUSDT[15].at(-1).time, midnight + 3 * quarter)
})

test('internal gaps and missing last bars are rejected; missing live marks never reuse stale prices', async t => {
  const env = mockBinance(t)
  const previous = Stream.merge(await Stream.fetchMarket('full'))
  env.incomplete = true
  const tick = await Stream.fetchMarket('tick')
  const merged = Stream.merge(tick, previous)
  assert.equal(merged.active.BTCUSDT[15], null)
  assert.equal(merged.bars.BTCUSDT[15].at(-1).close, 105)
  const gap = structuredClone(tick)
  gap.raw.ETHUSDT[60].splice(1, 1)
  assert.throws(() => Stream.merge(gap, previous))
  const behind = structuredClone(tick)
  behind.raw.BTCUSDT[240].pop()
  assert.throws(() => Stream.merge(behind, previous))
  env.missing = true
  await assert.rejects(Stream.fetchMarket('tick'), { stale: true })
})

test('supplementary history shares a 15-minute cutoff and excludes future funding and OI', async t => {
  const env = mockBinance(t, midnight + 2 * quarter + 25)
  const payload = await Stream.fetchMarket('flow')
  assert.equal(env.calls.length, 1 + symbols.length * 2)
  assert.equal(payload.asOf, env.time)
  assert.deepEqual(Object.keys(payload.flows).sort(), symbols)
  for (const s of symbols) {
    assert.deepEqual(Flow.read(payload.flows[s], midnight + 2 * quarter), {
      oi: 105, oiChange1h: 5, fundingTime: midnight + 2 * quarter - 1000, fundingPct: 0.005
    })
  }
})
