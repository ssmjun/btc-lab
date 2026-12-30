'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const Market = require('../tools/market.js')
const Flow = require('../flow.js')
const step = 900000
const end = Date.UTC(2026, 11, 29, 23, 30)
const empty = { oi: null, oiChange1h: null, fundingPct: null, fundingTime: null }
const response = body => ({ ok: true, json: async () => body })
function replace(t, object, name, value) {
  const previous = Object.getOwnPropertyDescriptor(object, name)
  Object.defineProperty(object, name, { value, writable: true, configurable: true })
  t.after(() => previous ? Object.defineProperty(object, name, previous) : delete object[name])
}

test('OI uses contracts at exact boundaries, funding excludes future and stale samples', () => {
  const flow = {
    oi: [[end - 4 * step, 1200], [end - step, 1800], [end, 1230], [end + step, 2000]],
    funding: [[end - 32 * step, 0.001], [end, -0.00012], [end + 1, 0.004]]
  }
  assert.deepEqual(Flow.read(flow, end), { oi: 1230, oiChange1h: 2.5, fundingPct: -0.012, fundingTime: end })
  assert.deepEqual(Flow.read(flow, end - step), { oi: 1800, oiChange1h: null, fundingPct: 0.1, fundingTime: end - 32 * step })
  assert.deepEqual(Flow.read({ funding: flow.funding.slice(0, 1) }, end), empty)
  assert.deepEqual(Flow.read({ oi: [[end - step, 500]] }, end), empty)
  assert.deepEqual(Flow.read({ oi: [[end - 4 * step, 0], [end, 420]] }, end), { ...empty, oi: 420 })
  assert.deepEqual(Flow.read(null, end), empty)
  assert.deepEqual(Flow.read(flow, end + 1), empty)
})

test('REST filters malformed, duplicate-conflicting, mismatched or late points', async t => {
  const symbol = 'ETHUSDT'
  const row = (timestamp, sumOpenInterest, override = symbol) => ({ symbol: override, timestamp, sumOpenInterest })
  const funding = (fundingTime, fundingRate) => ({ symbol, fundingTime, fundingRate })
  const requests = []
  replace(t, globalThis, 'fetch', async (url, options) => {
    requests.push([new URL(url), options])
    return response(url.includes('openInterestHist') ?
      [row(end + step, 777), row(end, '90'), row(end - step, 89, 'SOLUSDT'), row(end - 4 * step, '100'),
        row(end - 2 * step, -1), row(end - 3 * step, ''), row(end - 400, 85), row(end - 6 * step, 90), row(end - 6 * step, 999)]
        : [funding(end + 1, 0.1), funding(end, '0'), funding(end - step, null), funding(end - 10, 'NaN')])
  })
  const flow = await Flow.fetch(symbol, end)
  assert.deepEqual(flow, { oi: [[end - 4 * step, 100], [end, 90]], funding: [[end, 0]] })
  assert.deepEqual(Flow.read(flow, end), { oi: 90, oiChange1h: -10, fundingPct: 0, fundingTime: end })
  assert.equal(requests.length, 2)
  for (const [url, options] of requests) {
    assert.equal(url.origin, 'https://fapi.binance.com')
    assert.equal(url.searchParams.get('symbol'), symbol)
    assert.equal(url.searchParams.get('endTime'), String(end))
    assert.equal(options.credentials, 'omit')
  }
  await assert.rejects(Flow.fetch('OTHER', end))
  await assert.rejects(Flow.fetch(symbol, end + 1))
  await assert.rejects(Flow.fetch(symbol, end, { oiPages: 5 }))
  assert.equal(requests.length, 2)
})

test('Each supplementary series tolerates failure of the other', async t => {
  const symbol = 'BTCUSDT'
  let failOI = true
  replace(t, globalThis, 'fetch', async url => {
    if (url.includes('openInterestHist')) {
      if (failOI) throw new Error('offline OI')
      return response([{ symbol, timestamp: end, sumOpenInterest: '500' }])
    }
    if (!failOI) return { ok: false, status: 500 }
    return response([{ symbol, fundingTime: end - 100, fundingRate: '0.0001' }])
  })
  assert.deepEqual(Flow.read(await Flow.fetch(symbol, end), end), { ...empty, fundingTime: end - 100, fundingPct: 0.01 })
  failOI = false
  assert.deepEqual(Flow.read(await Flow.fetch(symbol, end), end), { ...empty, oi: 500 })
})

test('Snapshot uses one shared clock; absent, malformed & impossible buy quantities remain missing', async t => {
  const fields = ['4.5', '0', null, undefined, -1, '12.1', 'abc', '']
  let clocks = 0
  replace(t, Date, 'now', () => end + 400)
  replace(t, globalThis, 'fetch', async url => {
    if (url.endsWith('/time')) { clocks++; return response({ serverTime: end + 600 }) }
    return response(fields.map((value, i) => {
      const time = end - (fields.length - i) * step
      return [time, 10, 11, 9, 10, 12, time + step - 1, 120, 50, value]
    }))
  })
  const batch = await Market.fetchBatch({ limit: fields.length })
  assert.equal(clocks, 1)
  assert.equal(batch.asOf, end)
  for (const s of Market.symbols) {
    assert.deepEqual(batch.bars[s].map(b => b.buy), [4.5, 0, null, null, null, null, null, null])
  }
})

test('Final WebSocket k.V supplies base taker quantity with zero preserved', async t => {
  let now = end + 50, socket
  const received = []
  replace(t, Date, 'now', () => now)
  replace(t, globalThis, 'WebSocket', class { constructor() { socket = this } close() {} })
  replace(t, globalThis, 'fetch', async url => url.endsWith('/time') ? response({ serverTime: now })
    : response([[end - step, 10, 12, 9, 11, 20, end - 1, 200, 100, 10]]))
  const stop = Market.watch({ limit: 1, onUpdate(s, bars) { if (s === 'BTCUSDT') received.push(bars.at(-1).buy) } })
  t.after(stop)
  await new Promise(resolve => setImmediate(resolve))
  for (const [i, V] of ['15.5', '0', undefined, '1000'].entries()) {
    const time = end + i * step
    now = time + step + 50
    const k = { s: 'BTCUSDT', i: '15m', t: time, T: time + step - 1, x: true, o: 10, h: 12, l: 9, c: 11, v: 20, V, Q: 150 }
    socket.onmessage({ data: JSON.stringify({ stream: 'btcusdt@kline_15m', data: { s: k.s, e: 'kline', E: now, k } }) })
  }
  assert.deepEqual(received, [10, 15.5, 0, null, null])
})

test('Saved contracts share clocks, complete candles and valid OI/funding matches', () => {
  require('../observation.js')
  const { raw, flows } = globalThis.OBSERVATION
  const first = raw.BTCUSDT[15][0][0]
  for (const symbol of Market.symbols) {
    assert.equal(raw[symbol][15].length, 1000)
    for (const [i, [time, , , , , volume, buy]] of raw[symbol][15].entries()) {
      assert.equal(time, first + step * i)
      assert.ok(buy === null || (Number.isFinite(buy) && buy >= 0 && buy <= volume))
      const reading = Flow.read(flows[symbol], time + step)
      if (reading.fundingTime != null) assert.ok(reading.fundingTime <= time + step && reading.fundingTime > time + step - 8 * 3600000)
      if (reading.oiChange1h != null) assert.ok(Number.isFinite(reading.oi) && Number.isFinite(reading.oiChange1h))
    }
  }
})

test('Retry-After limits automatically suppress further requests across contracts', async t => {
  let calls = 0, now = end
  replace(t, Date, 'now', () => now)
  replace(t, globalThis, 'fetch', async () => { calls++; return { ok: false, status: 429, headers: { get: () => '240' } } })
  assert.deepEqual(await Flow.fetch('BTCUSDT', end), { oi: [], funding: [] })
  assert.equal(calls, 2)
  now += 180000
  assert.deepEqual(await Flow.fetch('ETHUSDT', end), { oi: [], funding: [] })
  assert.equal(calls, 2)
})
