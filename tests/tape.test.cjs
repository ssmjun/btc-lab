'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const Tape = require('../tape.js')
const ok = data => ({ ok: true, json: async () => data })
const asOf = Date.UTC(2026, 11, 29, 23, 51, 32, 95)
const row = (t, step, buy = '6.4') => [t, '10', '11', '9', '10.3', '15.5', t + step - 1, '200', 99, buy, 73]
const batch = (minutes, limit, t = asOf) => {
  const step = minutes * 60000, end = t - t % step
  return Array.from({ length: limit + 1 }, (_, i) => row(end - (limit - i) * step, step))
}

test('three USD-M contracts, three native frames, exactly 1000 confirmed bars and a separate current bar', async () => {
  assert.deepEqual(Tape.symbols, ['BTCUSDT', 'ETHUSDT', 'SOLUSDT'])
  for (const symbol of Tape.symbols) for (const [minutes, interval] of [[15, '15m'], [60, '1h'], [240, '4h']]) {
    const calls = []
    const fetchFn = async (url, opt) => {
      calls.push([new URL(url), opt])
      return ok(batch(minutes, 1000))
    }
    const result = await Tape.fetchFrame(symbol, minutes, { asOf, fetchFn })
    assert.equal(calls.length, 1)
    const [[url, options]] = calls
    assert.equal(url.origin + url.pathname, 'https://fapi.binance.com/fapi/v1/klines')
    assert.equal(url.searchParams.get('interval'), interval)
    assert.equal(url.searchParams.get('symbol'), symbol)
    assert.equal(url.searchParams.get('limit'), '1001')
    assert.equal(options.credentials, 'omit')
    assert.equal(options.cache, 'no-store')
    assert.equal(options.signal.aborted, false)
    assert.equal(result.serverTime, asOf)
    assert.equal(result.symbol, symbol)
    assert.equal(result.minutes, minutes)
    assert.equal(result.bars.length, 1000)
    const step = minutes * 60000, boundary = asOf - asOf % step
    const expected = { open: 10, high: 11, low: 9, close: 10.3, volume: 15.5, buy: 6.4 }
    assert.deepEqual(result.bars[0], { time: boundary - 1000 * step, ...expected })
    assert.deepEqual(result.bars.at(-1), { time: boundary - step, ...expected })
    assert.deepEqual(result.live, { time: boundary, closeTime: boundary + step, ...expected })
  }
})

test('tick requires three recent closes, preserves true zero and does not guess invalid taker amounts', async () => {
  const rows = batch(60, 3)
  rows[0][9] = '0'
  rows[1][9] = null
  rows[2][9] = -1
  rows[3][9] = '17.5'
  const { bars, live } = await Tape.tick('BTCUSDT', 60, {
    asOf, limit: 100, fetchFn: async url => {
      assert.equal(new URL(url).searchParams.get('limit'), '4')
      return ok(rows)
    }
  })
  assert.deepEqual(bars.map(x => x.buy), [0, null, null])
  assert.equal(live.buy, null)
})

test('if the initial running candle has not arrived no confirmed candle is labeled live', async () => {
  for (const count of [3, 4]) {
    const rows = batch(15, count).slice(0, count)
    const { bars, live } = await Tape.tick('ETHUSDT', 15, { asOf, fetchFn: async () => ok(rows) })
    assert.equal(live, null)
    assert.equal(bars.length, 3)
    assert.equal(bars.at(-1).time + 900000, asOf - asOf % 900000)
  }
})

test('gaps, late responses, future rows, bad time boundaries or OHLCV invalidate the frame', async () => {
  for (const mutate of [
    a => a.splice(1, 1), a => a.reverse(), a => { a[1] = a[0] },
    a => { a[2][6]-- }, a => { a[1][0]++ }, a => { a[3][5] = -1 }, a => { a[3][2] = 8 },
    a => { a[1][1] = null }, a => { a[0][4] = 'NaN' }, a => { a[2][3] = 0 },
    a => a.splice(0, 4, ...batch(15, 3, asOf + 900000)),
    a => a.splice(0, 4, ...batch(15, 3, asOf - 2 * 900000))
  ]) {
    const rows = batch(15, 3)
    mutate(rows)
    await assert.rejects(Tape.tick('ETHUSDT', 15, { asOf, fetchFn: async () => ok(rows) }), { stale: true })
  }
})

test('clock handles skew and shares an exchange boundary with the data request', async t => {
  let now = asOf
  t.mock.method(Date, 'now', () => now)
  const fetchFn = async url => url.endsWith('/time') ? ok({ serverTime: asOf }) : ok(batch(15, 3))
  assert.equal(await Tape.clock({ fetchFn }), asOf)
  const result = await Tape.tick('BTCUSDT', 15, { fetchFn })
  assert.equal(result.serverTime, asOf)
  now += 120001
  await assert.rejects(Tape.clock({ fetchFn }), { stale: true })
  await assert.rejects(Tape.tick('ETHUSDT', 60, { fetchFn }), { stale: true })
})

test('a REST request that straddles a boundary reports stale, even if its rows look complete', async t => {
  const end = asOf - asOf % 900000
  let now = end - 1
  t.mock.method(Date, 'now', () => now)
  await assert.rejects(Tape.tick('BTCUSDT', 15, { asOf: now, fetchFn: async () => {
    now = end + 1
    return ok(batch(15, 3, end - 1))
  }}), { stale: true })
})

test('invalid windows fail before fetch; exchange quota errors include a usable retry delay', async () => {
  let calls = 0
  const fetchFn = async () => {
    calls++
    return { ok: false, status: 429, headers: { get: () => '234' } }
  }
  for (const [s, m, n] of [['ETHUSDT', 30, 1], ['BTCUSDT', 15, 0], ['BTCUSDT', 15, 1500], ['LTCUSDT', 60, 5]]) {
    await assert.rejects(Tape.fetchFrame(s, m, { limit: n, fetchFn }), RangeError)
  }
  assert.equal(calls, 0)
  await assert.rejects(Tape.clock({ fetchFn }), { status: 429, retryMs: 234000 })
  await assert.rejects(Tape.tick('BTCUSDT', 15, { asOf, fetchFn }), { status: 429, retryMs: 234000 })
})
