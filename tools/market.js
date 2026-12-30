/* Binance USDⓈ-M public data only. No credentials or trading endpoints. */
(function (root, build) {
  if (typeof module === 'object' && module.exports) module.exports = build()
  else root.Market = build()
})(globalThis, function () {
  'use strict'

  const symbols = Object.freeze(['BTCUSDT', 'ETHUSDT'])
  const interval = 900000
  const boundary = time => time - time % interval
  const stream = symbol => symbol.toLowerCase() + '@kline_15m'
  const rest = 'https://fapi.binance.com/fapi/v1/'
  const ws = 'wss://fstream.binance.com/market/stream?streams=' + symbols.map(stream).join('/')
  const stale = message => Object.assign(new Error(message), { stale: true })

  function validateLimit(limit) {
    if (!Number.isInteger(limit) || limit < 1 || limit > 1500) {
      throw new RangeError('한 번에 1~1,500개 마감 봉을 조회할 수 있습니다.')
    }
  }

  async function request(path, signal) {
    const controller = new AbortController()
    const abort = () => controller.abort()
    if (signal?.aborted) throw new Error('요청 중단')
    signal?.addEventListener('abort', abort, { once: true })
    const timeout = setTimeout(abort, 8000)
    try {
      const res = await fetch(rest + path, {
        signal: controller.signal, cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer'
      })
      if (!res.ok) {
        const error = new Error('바이낸스 응답 오류 (' + res.status + ')')
        if (res.status === 429 || res.status === 418) {
          error.retryMs = Math.max(120, Number(res.headers?.get('Retry-After')) || 0) * 1000
        }
        throw error
      }
      return await res.json()
    } catch (error) {
      if (controller.signal.aborted) throw new Error('요청 중단 또는 8초 초과')
      if (error instanceof TypeError) throw new Error('시세 연결 실패 · 네트워크와 지역 제한 확인')
      throw error
    } finally {
      clearTimeout(timeout)
      signal?.removeEventListener('abort', abort)
    }
  }

  async function clock(signal) {
    const before = Date.now()
    const data = await request('time', signal)
    const after = Date.now()
    const serverTime = data?.serverTime
    if (!Number.isSafeInteger(serverTime) || serverTime < 1 || Math.abs(serverTime - after) > 120000) {
      throw stale('거래소 시각을 확인할 수 없습니다. 기기 시각을 확인하세요.')
    }
    return { serverTime, offset: serverTime - Math.round((before + after) / 2) }
  }

  function parseBar(row) {
    if (!Array.isArray(row) || row.length < 7) throw stale('봉 형식 오류')
    const time = row[0]
    if (!Number.isSafeInteger(time) || time < 0 || time % interval || row[6] !== time + interval - 1) {
      throw stale('15분봉 시각 오류')
    }
    const values = row.slice(1, 6).map(value =>
      typeof value === 'number' || (typeof value === 'string' && value.trim()) ? Number(value) : NaN)
    const [open, high, low, close, volume] = values
    if (!values.every(Number.isFinite) || low <= 0 || high < Math.max(open, close)
        || low > Math.min(open, close) || volume < 0) throw stale('가격 또는 거래량 오류')
    // A missing taker field is not evidence of zero aggressive buying.
    const field = row[9]
    const amount = typeof field === 'number' || (typeof field === 'string' && field.trim())
      ? Number(field) : NaN
    const buy = Number.isFinite(amount) && amount >= 0 && amount <= volume ? amount : null
    return { time, open, high, low, close, volume, buy }
  }

  async function history(symbol, limit, stamp, signal) {
    const { serverTime, offset } = stamp
    const end = boundary(serverTime)
    const start = end - interval * limit
    const rows = await request('klines?symbol=' + symbol + '&interval=15m&limit=' + limit
      + '&startTime=' + start + '&endTime=' + (end - 1), signal)
    if (!Array.isArray(rows)) throw stale('시세 응답 형식 오류')
    const bars = rows.map(parseBar).filter(bar => bar.time < end)
    if (bars.length !== limit || bars.some((bar, i) => bar.time !== start + i * interval)) {
      throw stale('마감 봉 누락·중복 또는 지연')
    }
    // If the quarter changed during the request, never label this snapshot as current.
    if (boundary(Math.max(serverTime, Date.now() + offset)) !== end) {
      throw stale('마감 경계 통과 · 새 봉 확인 필요')
    }
    return { bars, serverTime }
  }

  async function fetchClosed(symbol, { limit = 700, signal } = {}) {
    if (!symbols.includes(symbol)) throw new RangeError('지원하지 않는 종목')
    validateLimit(limit)
    return history(symbol, limit, await clock(signal), signal)
  }

  // For saved observations all contracts must use exactly the same server clock.
  async function fetchBatch({ limit = 1500, signal } = {}) {
    validateLimit(limit)
    const stamp = await clock(signal)
    const results = await Promise.all(symbols.map(s => history(s, limit, stamp, signal)))
    return {
      asOf: boundary(stamp.serverTime),
      bars: Object.fromEntries(results.map((entry, i) => [symbols[i], entry.bars]))
    }
  }

  function watch({ onUpdate, onStatus = () => {}, limit = 700 } = {}) {
    validateLimit(limit)
    if (typeof onUpdate !== 'function' || typeof onStatus !== 'function') {
      throw new TypeError('onUpdate와 onStatus에는 함수를 지정하세요.')
    }
    const controller = new AbortController()
    const { signal } = controller
    const records = symbols.map(symbol => ({ symbol, bars: [], next: 0 }))
    const lastEnd = rec => rec.bars.length ? rec.bars[rec.bars.length - 1].time + interval : 0
    let offset = 0, busy = false, retryAt = 0, transportAt = 0
    let socket, heartbeat, backoff = 2000
    const now = () => Date.now() + offset

    function status(rec, state, message) {
      if (signal.aborted || (rec.state === state && rec.message === message)) return
      rec.state = state
      rec.message = message
      onStatus(rec.symbol, state, message)
    }

    function publish(rec, batch, time, source) {
      if (signal.aborted || !batch.length) return
      const end = lastEnd(rec)
      const added = batch.filter(bar => bar.time >= end)
      if (!added.length || (end && added[0].time !== end)) return
      rec.bars.push(...added)
      rec.next = 0
      onUpdate(rec.symbol, rec.bars.map(bar => ({ ...bar })), time)
      status(rec, 'ready', source)
    }

    function failed(rec, error) {
      if (signal.aborted) return
      if (error.retryMs) retryAt = Date.now() + error.retryMs
      // A final WS message may have repaired this symbol while REST was in flight.
      if (lastEnd(rec) && lastEnd(rec) >= boundary(now()) && rec.state === 'ready') return
      rec.next = Date.now() + (error.stale ? 5000 : 20000)
      status(rec, rec.bars.length || error.stale ? 'stale' : 'error', error.message)
    }

    async function sync(due) {
      busy = true
      try {
        const stamp = await clock(signal)
        if (signal.aborted) return
        offset = stamp.offset
        await Promise.all(due.map(async rec => {
          const end = lastEnd(rec)
          const count = end ? (boundary(stamp.serverTime) - end) / interval : limit
          if (count === 0) return status(rec, 'ready', 'REST')
          if (count > 1500 || count < 0) {
            rec.next = Infinity
            return status(rec, 'stale', '복구 범위 초과 · 실시간 연결을 다시 시작하세요.')
          }
          try {
            const { bars, serverTime } = await history(rec.symbol, count, stamp, signal)
            publish(rec, bars, serverTime, 'REST')
          } catch (error) {
            failed(rec, error)
          }
        }))
      } catch (error) {
        for (const rec of due) failed(rec, error)
      } finally {
        busy = false
      }
    }

    function receive(raw) {
      let data, frame
      try { frame = JSON.parse(raw) } catch { return }
      data = frame?.data
      const k = data?.k
      if (data?.e !== 'kline' || k?.i !== '15m' || k.s !== data.s || !symbols.includes(data.s)
          || frame.stream !== stream(data.s) || (data.st != null && data.st !== 1)) return
      heartbeat = Date.now()
      backoff = 2000
      if (k.x !== true || !Number.isSafeInteger(data.E) || Math.abs(data.E - now()) > 30000) return
      const rec = records.find(r => r.symbol === data.s)
      if (!rec.bars.length || k.t !== lastEnd(rec) || k.t + interval !== boundary(data.E)
          || k.t + 2 * interval <= now()) return
      let bar
      try { bar = parseBar([k.t, k.o, k.h, k.l, k.c, k.v, k.T, k.q, k.n, k.V]) } catch { return }
      publish(rec, [bar], data.E, 'WebSocket')
    }

    function disconnect() {
      if (socket) {
        const old = socket
        socket = null
        old.onmessage = old.onerror = old.onclose = null
        old.close()
      }
      transportAt = Date.now() + backoff
      backoff = Math.min(60000, backoff * 2)
    }

    function tick() {
      if (signal.aborted) return
      const time = Date.now()
      if (socket && time - heartbeat > 60000) disconnect()
      if (!socket && time >= transportAt && typeof WebSocket === 'function') {
        try {
          socket = new WebSocket(ws)
          heartbeat = time
          socket.onmessage = event => receive(event.data)
          socket.onclose = socket.onerror = disconnect
        } catch { disconnect() }
      }
      const end = boundary(now())
      const due = []
      for (const rec of records) {
        const prev = lastEnd(rec)
        if (prev >= end) continue
        if (prev && rec.state === 'ready') status(rec, 'stale', '새 마감 봉 확인 중')
        if (time >= rec.next && (!prev || now() - prev >= 1500)) due.push(rec)
      }
      if (due.length && !busy && time >= retryAt) void sync(due)
    }

    for (const rec of records) status(rec, 'loading', '마감 봉 조회 중')
    const timer = setInterval(tick, 1000)
    globalThis.document?.addEventListener('visibilitychange', tick)
    tick()
    return function stop() {
      if (signal.aborted) return
      controller.abort()
      clearInterval(timer)
      globalThis.document?.removeEventListener('visibilitychange', tick)
      disconnect()
    }
  }

  return Object.freeze({ symbols, fetchClosed, fetchBatch, watch })
})
