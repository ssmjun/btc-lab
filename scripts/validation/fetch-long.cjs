#!/usr/bin/env node
// Binance USD-M daily/weekly candles from listing. Node 20+, no dependencies.
// node fetch-long.cjs [output directory] [YYYY-MM-DD exclusive UTC end date]
// Each output is [[openMs, open, high, low, close, volume, takerBuyBase], ...].
// We keep the exchange's first listing week but exclude unfinished candles.
'use strict'

const fs = require('node:fs')
const path = require('node:path')
const crypto = require('node:crypto')
const assert = require('node:assert/strict')
const delay = require('node:timers/promises').setTimeout
const start = Date.parse('2019-01-01')
const end = Date.parse(process.argv[3] || '2026-12-30')
const day = 86400000
const root = process.argv[2] || '.'
const cache = path.join(root, 'macro-cache')
assert(end > start && end % day === 0 && end <= Date.now(), 'Provide a past UTC day boundary')
fs.mkdirSync(cache, {recursive:true})
const sha = value => crypto.createHash('sha256').update(value).digest('hex')
const iso = ts => new Date(ts).toISOString()
function save(file, text) {
  const tmp = file + '.' + process.pid + '.tmp'
  fs.writeFileSync(tmp, text)
  fs.renameSync(tmp, file)
}

async function getPage(symbol, interval, cursor) {
  const name = [symbol, interval, cursor, end].join('-') + '.json'
  const file = path.join(cache, name)
  const query = new URLSearchParams({symbol, interval, limit:1000, startTime:cursor, endTime:end-1})
  const url = 'https://fapi.binance.com/fapi/v1/klines?' + query
  if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'))
  for (let attempt = 1; attempt <= 3; attempt++) {
    try {
      const response = await fetch(url, {signal:AbortSignal.timeout(30000)})
      if (!response.ok) throw Object.assign(new Error('HTTP ' + response.status), {status:response.status})
      const rows = await response.json()
      assert(Array.isArray(rows) && rows.length > 0, 'Empty Binance page')
      save(file, JSON.stringify(rows))
      return rows
    } catch (err) {
      if (attempt === 3 || err.status < 500) throw err
      await delay(1000 * attempt)
    }
  }
}

async function download(symbol, interval) {
  const step = interval === '1w' ? 7 * day : day
  let cursor = start
  const rows = []
  while (cursor + step <= end) {
    const page = await getPage(symbol, interval, cursor)
    const previous = cursor
    for (const row of page) {
      const [t, open, high, low, close, volume, last, , , buy] = row.map(Number)
      assert(t >= cursor && t % day === 0 && last === t + step - 1, 'Bad exchange timestamp')
      if (interval === '1w') assert.equal(new Date(t).getUTCDay(), 1, 'Week must start Monday')
      if (rows.length) assert.equal(t, cursor, 'Missing bar at ' + iso(cursor))
      if (last >= end) break
      assert(0 < low && low <= Math.min(open, close) && Math.max(open, close) <= high && isFinite(high))
      assert(0 <= buy && buy <= volume && isFinite(volume))
      rows.push([t,open,high,low,close,volume,buy])
      cursor = last + 1
    }
    assert(cursor > previous, 'No progress at ' + iso(cursor))
  }
  assert(rows.length && cursor <= end && cursor + step > end)
  const name = symbol + '-' + interval + '.json'
  const text = JSON.stringify(rows)
  save(path.join(root, name), text)
  console.log(name, rows.length, iso(rows[0][0]), iso(cursor), sha(text))
  return {file:name, bars:rows.length, start:iso(rows[0][0]), endExclusive:iso(cursor), sha256:sha(text)}
}

async function main() {
  const files = []
  for (const symbol of ['BTCUSDT', 'ETHUSDT']) {
    for (const interval of ['1d','1w']) files.push(await download(symbol, interval))
  }
  const manifest = {endpoint:'https://fapi.binance.com/fapi/v1/klines', endExclusive:iso(end), files}
  save(path.join(root, 'macro.audit.json'), JSON.stringify(manifest, null, 2))
}
main().catch(error => {console.error(error); process.exitCode = 1})
