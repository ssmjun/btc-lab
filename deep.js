// Historical intraday chart pages only. The live stream and its analysis clock
// never consume these bars. Both endpoints use open times in UTC milliseconds.
(function (root, build) {
  if (typeof module === 'object' && module.exports) module.exports = build()
  else root.Deep = build()
})(globalThis, function () {
  'use strict'
  const frames = new Map([[15, '15m'], [60, '1H'], [240, '4H']])
  const boundary = (ms, minutes) => Math.floor(ms / (minutes * 60000)) * minutes * 60000
  const number = v => typeof v === 'number' || (typeof v === 'string' && v.trim()) ? Number(v) : NaN
  const stale = () => Object.assign(Error('과거 봉의 시각이나 수량이 맞지 않습니다.'), {stale:true})
  const canceled = () => Object.assign(Error('과거 봉 조회 취소'), {name:'AbortError'})
  const caches = new WeakMap()

  // Keep only a few recent windows per market. Overlapping date jumps and
  // backward/forward swipes can reuse bars, without storing years up front.
  function getCache(fetchFn, key) {
    if (!caches.has(fetchFn)) caches.set(fetchFn, new Map())
    const markets = caches.get(fetchFn)
    if (!markets.has(key)) markets.set(key, new Map())
    return markets.get(key)
  }

  function parse(row, t, step, okx) {
    if (!Array.isArray(row) || number(row[0]) !== t ||
        (okx ? row[8] !== '1' : number(row[6]) !== t + step - 1)) throw stale()
    const [open, high, low, close] = row.slice(1, 5).map(number)
    // OKX column 5 counts contracts, column 6 gives volume in base coin.
    const volume = number(row[okx ? 6 : 5])
    if (![open, high, low, close, volume].every(Number.isFinite) ||
        low <= 0 || volume < 0 || high < Math.max(open, close) || low > Math.min(open, close)) throw stale()
    const qty = okx ? null : number(row[9])
    const buy = Number.isFinite(qty) && qty >= 0 && qty <= volume ? qty : null
    return {time:t, closeTime:t+step, open, high, low, close, volume, buy}
  }

  async function page(venue, symbol, minutes, start, count, fetchFn, signal) {
    if (signal.aborted) throw canceled()
    const okx = venue === 'okx', step = minutes * 60000
    const end = start + count * step, tf = frames.get(minutes)
    const url = okx ?
      'https://www.okx.com/api/v5/market/history-candles?instId=' + symbol.slice(0,3) +
      '-USDT-SWAP&bar=' + tf + '&limit=' + count + '&after=' + end :
      'https://fapi.binance.com/fapi/v1/klines?symbol=' + symbol + '&interval=' + tf.toLowerCase() +
      '&startTime=' + start + '&endTime=' + (end-1) + '&limit=' + count
    const controller = new AbortController(), abort = () => controller.abort()
    signal.addEventListener('abort', abort, {once:true})
    const timeout = setTimeout(abort, 15000)
    try {
      const response = await fetchFn(url, {
        credentials:'omit', cache:'no-store', referrerPolicy:'no-referrer', signal:controller.signal
      })
      const json = response.ok ? await response.json() : null
      if (signal.aborted) throw canceled()
      if (!response.ok || (okx && json?.code !== '0')) {
        const status = okx && json?.code === '50011' ? 429 : response.status
        const error = Object.assign(Error('과거 봉 조회 실패 (' + (json?.code || status) + ')'), {status})
        if (status === 429 || status === 418) {
          error.retryMs = Math.max(okx ? 30 : 120, Number(response.headers?.get('Retry-After')) || 0) * 1000
        }
        throw error
      }
      const rows = okx ? json.data : json
      if (!Array.isArray(rows) || rows.length !== count) throw stale()
      // Validate each position before making the result reusable. Do not fill
      // holes, deduplicate conflicting bars, or mix venues on data errors.
      return Array.from({length:count}, (_,i) =>
        parse(rows[okx ? count-1-i : i], start+i*step, step, okx))
    } catch (error) {
      if (signal.aborted) throw canceled()
      if (controller.signal.aborted) throw Error('과거 봉 조회가 지연되고 있습니다.')
      throw error
    } finally {
      clearTimeout(timeout)
      signal.removeEventListener('abort', abort)
    }
  }

  // [end - limit * interval, end). To request the previous page, pass
  // end=first.time; for the next, end=last.closeTime + limit * interval.
  async function fetchRange(venue, symbol, minutes, {end, limit=1000, fetchFn=globalThis.fetch, signal}={}) {
    if ((venue !== 'binance' && venue !== 'okx') ||
        !['BTCUSDT','ETHUSDT','SOLUSDT'].includes(symbol) || !frames.has(minutes)) {
      throw new RangeError('과거 차트의 거래소, 종목 또는 시간봉을 확인하세요.')
    }
    const step = minutes * 60000
    if (!Number.isInteger(limit) || limit < 1 || limit > 1500 ||
        !Number.isSafeInteger(end) || end % step || end < limit*step || end > boundary(Date.now(), minutes)) {
      throw new RangeError('과거 차트는 마감 시각 기준 1~1,500개 봉을 조회할 수 있습니다.')
    }
    if (signal?.aborted) throw canceled()
    const cache = getCache(fetchFn, venue+'/'+symbol+'/'+minutes)
    const start = end - limit*step, max = venue === 'okx' ? 300 : 1500
    const bars = Array.from({length:limit}, (_,i) => cache.get(start+i*step))
    const jobs = []
    for (let i=0; i<limit;) {
      if (bars[i]) { i++; continue }
      const first = i
      while (i<limit && i-first<max && !bars[i]) i++
      jobs.push([first, i-first])
    }
    const controller = new AbortController(), abort = () => controller.abort()
    signal?.addEventListener('abort', abort, {once:true})
    async function worker() {
      while (jobs.length) {
        const [i, n] = jobs.shift()
        const rows = await page(venue, symbol, minutes, start+i*step, n, fetchFn, controller.signal)
        for (let k=0; k<n; k++) bars[i+k] = rows[k]
      }
    }
    try {
      await Promise.all(Array.from({length:Math.min(2, jobs.length)}, worker))
      if (signal?.aborted) throw canceled()
      for (const bar of bars) {
        cache.delete(bar.time)
        cache.set(bar.time, bar)
      }
      while (cache.size > 4500) cache.delete(cache.keys().next().value)
      return bars.map(b=>({...b}))
    } finally {
      abort()
      signal?.removeEventListener('abort', abort)
    }
  }
  return Object.freeze({fetch:fetchRange, boundary})
})
