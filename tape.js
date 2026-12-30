/* Native Binance USD-M bars. UTC opening times and exclusive closing boundaries use ms. */
(function (root, build) {
  if (typeof module === 'object' && module.exports) module.exports = build()
  else root.Tape = build()
})(globalThis, function () {
  'use strict'
  const symbols = Object.freeze(['BTCUSDT', 'ETHUSDT', 'SOLUSDT'])
  const frames = new Map([[15, '15m'], [60, '1h'], [240, '4h']])
  const endpoint = 'https://fapi.binance.com/fapi/v1/'
  const stale = message => Object.assign(new Error(message), { stale: true })
  const number = raw => typeof raw === 'number' || (typeof raw === 'string' && raw.trim()) ? Number(raw) : NaN

  async function request(path, fetchFn) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 12000)
    try {
      const response = await fetchFn(endpoint + path, {
        credentials: 'omit', cache: 'no-store', referrerPolicy: 'no-referrer', signal: controller.signal
      })
      if (!response.ok) {
        const error = new Error('바이낸스 시세 응답 오류 (' + response.status + ')')
        error.status = response.status
        if (response.status === 429 || response.status === 418) {
          error.retryMs = Math.max(120, Number(response.headers?.get('Retry-After')) || 0) * 1000
        }
        throw error
      }
      return await response.json()
    } catch (error) {
      if (controller.signal.aborted) throw new Error('시세 응답 지연 · 12초 초과')
      throw error
    } finally {
      clearTimeout(timer)
    }
  }

  async function clock({ fetchFn = globalThis.fetch } = {}) {
    const data = await request('time', fetchFn)
    const t = data?.serverTime
    if (!Number.isSafeInteger(t) || t <= 0 || Math.abs(t - Date.now()) > 120000) {
      throw stale('거래소 시각 불일치 · 기기 시각 및 시세 연결 확인')
    }
    return t
  }

  function parse(row, step) {
    if (!Array.isArray(row) || row.length < 7) throw stale('캔들 응답 형식 오류')
    const time = row[0]
    if (!Number.isSafeInteger(time) || time < 0 || time % step !== 0 ||
        !Number.isSafeInteger(time + step) || row[6] !== time + step - 1) {
      throw stale('캔들 시작 또는 마감 시각 불일치')
    }
    const [open, high, low, close, volume] = row.slice(1, 6).map(number)
    if (![open, high, low, close, volume].every(Number.isFinite) || low <= 0 ||
        high < Math.max(open, close) || low > Math.min(open, close) || volume < 0) {
      throw stale('시세 또는 거래량 범위 오류')
    }
    const qty = number(row[9])
    const buy = Number.isFinite(qty) && qty >= 0 && qty <= volume ? qty : null
    return { time, open, high, low, close, volume, buy }
  }

  // asOf accepts a recent shared exchange-clock sample, never a historical replay time.
  // Query the exchange's latest rows so even a delayed batch can detect a newer bar.
  async function fetchFrame(symbol, minutes, { limit = 1000, asOf, fetchFn = globalThis.fetch } = {}) {
    if (!symbols.includes(symbol) || !frames.has(minutes)) throw new RangeError('지원하지 않는 종목 또는 시간봉')
    if (!Number.isInteger(limit) || limit < 1 || limit > 1499) throw new RangeError('1~1,499개 마감 봉을 요청하세요.')
    const serverTime = asOf === undefined ? await clock({ fetchFn }) : asOf
    const started = Date.now()
    const step = minutes * 60000
    if (!Number.isSafeInteger(serverTime) || serverTime < step * limit ||
        !Number.isSafeInteger(serverTime + step)) throw stale('거래소 시각 오류')
    const boundary = serverTime - serverTime % step
    const start = boundary - step * limit
    const url = 'klines?symbol=' + symbol + '&interval=' + frames.get(minutes) + '&limit=' + (limit + 1)
    const rows = await request(url, fetchFn)
    const elapsed = Math.max(0, Date.now() - started)
    if (serverTime + elapsed >= boundary + step) throw stale('조회 중 마감 시각 변경 · 다시 확인하세요.')
    if (!Array.isArray(rows) || rows.length < limit || rows.length > limit + 1) throw stale('마감 캔들 수 불일치')
    const all = rows.map(row => parse(row, step))
    if (all.some((bar, i) => bar.time !== all[0].time + i * step)) throw stale('캔들 누락·중복·순서 오류')
    if (all[all.length - 1].time > boundary) throw stale('새 시간봉 시작 · 거래소 시각을 다시 확인하세요.')
    const current = all[all.length - 1].time === boundary ? all.pop() : null
    const bars = all.slice(-limit)
    if (bars.length !== limit || bars[0].time !== start || bars[limit - 1].time + step !== boundary) {
      throw stale('최신 마감 봉 누락 또는 시세 지연')
    }
    const live = current ? { ...current, closeTime: boundary + step } : null
    return { symbol, minutes, serverTime, bars, live }
  }

  function tick(symbol, minutes, options = {}) {
    return fetchFrame(symbol, minutes, { ...options, limit: 3 })
  }

  return Object.freeze({ symbols, clock, fetchFrame, tick })
})
