/* Binance USD-M historical snapshots. Never substitute current OI or a projected funding rate. */
(function (root, build) {
  if (typeof module === 'object' && module.exports) module.exports = build()
  else root.Flow = build()
})(globalThis, function () {
  'use strict'
  const endpoint = 'https://fapi.binance.com/'
  const step = 900000, hour = 3600000
  const validTime = t => Number.isSafeInteger(t) && t >= 0
  const supported = new Set(['BTCUSDT', 'ETHUSDT', 'SOLUSDT'])
  let blockedUntil = 0

  async function get(path) {
    if (Date.now() < blockedUntil) return []
    const ctl = new AbortController()
    const timer = setTimeout(() => ctl.abort(), 10000)
    try {
      const res = await globalThis.fetch(endpoint + path, {
        credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: ctl.signal
      })
      if (!res.ok) {
        if (res.status === 429 || res.status === 418) {
          const seconds = Math.max(120, Number(res.headers?.get('Retry-After')) || 0)
          blockedUntil = Math.max(blockedUntil, Date.now() + seconds * 1000)
        }
        return []
      }
      const rows = await res.json()
      return Array.isArray(rows) ? rows : []
    } catch {
      return []
    } finally {
      clearTimeout(timer)
    }
  }

  function points(rows, symbol, end, timeKey, valueKey) {
    const output = new Map()
    for (const row of rows) {
      const time = row?.[timeKey], raw = row?.[valueKey]
      if (row?.symbol !== symbol || !validTime(time) || time > end) continue
      const value = typeof raw === 'number' || (typeof raw === 'string' && raw.trim()) ? Number(raw) : NaN
      if (!Number.isFinite(value) || (timeKey === 'timestamp' && (time % step || value < 0))) continue
      // Conflicting duplicate samples are missing evidence.
      if (output.has(time) && output.get(time) !== value) output.set(time, null)
      else output.set(time, value)
    }
    return [...output].filter(([, v]) => v !== null).sort((a, b) => a[0] - b[0])
  }

  async function fetchFlow(symbol, asOf, { oiPages = 1 } = {}) {
    if (!supported.has(symbol) || !validTime(asOf) || asOf % step ||
        !Number.isInteger(oiPages) || oiPages < 1 || oiPages > 4) {
      throw new RangeError('종목과 15분 마감 시각을 확인하세요.')
    }
    const fundingRequest = get('fapi/v1/fundingRate?symbol=' + symbol + '&limit=120&endTime=' + asOf)
    const oi = []
    let end = asOf
    for (let i = 0; i < oiPages && end >= 0; i++) {
      const rows = await get('futures/data/openInterestHist?symbol=' + symbol + '&period=15m&limit=500&endTime=' + end)
      const page = points(rows, symbol, end, 'timestamp', 'sumOpenInterest')
      if (!page.length) break
      oi.unshift(...page)
      end = page[0][0] - step
    }
    const funding = points(await fundingRequest, symbol, asOf, 'fundingTime', 'fundingRate')
    return { oi, funding }
  }

  // Series are sorted ascending. Only observations at or before the requested bar are visible.
  function latest(series, time) {
    if (!Array.isArray(series)) return null
    let low = 0, high = series.length
    while (low < high) {
      const mid = Math.floor((low + high) / 2)
      if (series[mid]?.[0] <= time) low = mid + 1
      else high = mid
    }
    const row = series[low - 1]
    return row && validTime(row[0]) && Number.isFinite(row[1]) ? row : null
  }

  function read(flow, closeTime) {
    const result = { oi: null, oiChange1h: null, fundingPct: null, fundingTime: null }
    if (!flow || !validTime(closeTime) || closeTime % step) return result
    const at = latest(flow.oi, closeTime)
    const prev = latest(flow.oi, closeTime - hour)
    if (at && at[0] === closeTime && at[1] >= 0) {
      result.oi = at[1]
      if (prev && prev[0] === closeTime - hour && prev[1] > 0) {
        const change = (at[1] - prev[1]) / prev[1] * 100
        if (Number.isFinite(change)) result.oiChange1h = change
      }
    }
    const settled = latest(flow.funding, closeTime)
    if (settled && closeTime - settled[0] < 8 * hour && Number.isFinite(settled[1] * 100)) {
      result.fundingTime = settled[0]
      result.fundingPct = settled[1] * 100
    }
    return result
  }

  return Object.freeze({ fetch: fetchFlow, read })
})
