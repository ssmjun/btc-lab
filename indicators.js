/* The input consists of consecutive CLOSED bars at the indicated source interval. All timestamps
   are UTC milliseconds, with inclusive opens and exclusive closing boundaries. */
(function (root, factory) {
  'use strict'
  if (typeof module === 'object' && module.exports) module.exports = factory()
  else root.Indicators = factory()
})(globalThis, function () {
  'use strict'
  const DAY = 86400000, WINDOWS = [20, 60, 120, 240], FRAMES = [15, 60, 240, 1440, 10080]
  // The first Monday after the Unix epoch began at 1970-01-05 00:00 UTC.
  const aligned = (time, width) => (time - (width === 7 * DAY ? 4 * DAY : 0)) % width === 0
  // Keep the terminal rolling state off the public candles and out of JSON exports.
  const projections = new WeakMap()

  function validate(b, i, previous, step) {
    const { time, open, high, low, close, volume } = b || {}
    if (!Number.isSafeInteger(time) || time < 0 || !Number.isSafeInteger(time + step) ||
        !aligned(time, step) || (i && time !== previous.time + step))
      throw new RangeError((i + 1) + '번째 봉의 시작 시각 또는 봉 간격을 확인하세요.')
    if (![open, high, low, close, volume].every(Number.isFinite) ||
        low <= 0 || low > Math.min(open, close) || high < Math.max(open, close) || volume < 0)
      throw new RangeError((i + 1) + '번째 봉의 가격과 거래량을 확인하세요.')
  }

  // Initial value is the arithmetic mean of the first n observations.
  function average(n, weight) {
    let value = 0, count = 0
    return (x, commit = true) => {
      const size = count + 1
      let next = size <= n ? value + x : value + weight * (x - value)
      if (size === n) next /= n
      if (commit) { value = next; count = size }
      return size < n ? null : next
    }
  }

  function rsiValue(gain, loss, delta, commit) {
    const g = gain(Math.max(delta, 0), commit), l = loss(Math.max(-delta, 0), commit)
    return g === null ? null : g + l > 0 ? 100 * (g / (g + l)) : 50
  }

  // A pivot's RSI is measured on the price-extreme bar. The event itself
  // belongs only to the close two bars later. Never mutate historical bars.
  function divergenceDetector() {
    const previous = {low: null, high: null}
    let active = null
    return a => {
      const n = a.length - 1, i = n - 2, b = a[n]
      if (active) {
        const broken = active.kind === 'bullish' ? b.close < active.to.price : b.close > active.to.price
        active = broken || active.age >= 10 ? null : {...active, age: active.age + 1}
      }
      if (i < 2 || !Number.isFinite(a[i].rsi)) return active
      const swing = a[i], events = []
      for (const field of ['low', 'high']) {
        const sign = field === 'low' ? 1 : -1
        if (![-2,-1,1,2].every(offset => sign * (a[i + offset][field] - swing[field]) > 0))
          continue
        const to = {time: swing.time, closeTime: swing.closeTime, price: swing[field], rsi: swing.rsi}
        const last = previous[field]
        previous[field] = {i, point: to}
        if (!last || i - last.i < 4 || i - last.i > 40) continue
        const from = last.point
        if (sign * (to.price - from.price) >= 0 || sign * (to.rsi - from.rsi) <= 0) continue
        events.push({
          kind: sign === 1 ? 'bullish' : 'bearish',
          label: sign === 1 ? '상승 다이버전스' : '하락 다이버전스',
          from, to, confirmedAt: b.closeTime, age: 0
        })
      }
      if (events.length) active = events.length === 1 ? events[0] : null
      return active
    }
  }

  function movingAverages(type) {
    const filters = WINDOWS.map(n => average(n, 2 / (n + 1)))
    const sums = WINDOWS.map(() => 0)
    return (past, close, commit = true) => {
      const fields = commit ? { type } : {}
      WINDOWS.forEach((period, j) => {
        let value = null
        if (type === 'ema') value = filters[j](close, commit)
        else {
          let sum = sums[j]
          if (past.length >= period) sum -= past[past.length - period].close
          sum += close
          if (commit) sums[j] = sum
          if (past.length + 1 >= period) value = sum / period
        }
        fields['ma' + period] = value
        fields['gap' + period] = value === null ? null : 100 * (close / value - 1)
      })
      return fields
    }
  }

  function calculate(bars, inputMinutes, minutes, legacy, {type = 'sma', asOf} = {}) {
    if (!Array.isArray(bars)) throw new TypeError('마감된 봉 배열이 필요합니다.')
    if (!FRAMES.includes(minutes)) throw new RangeError('주기는 15분, 1시간, 4시간, 일봉, 주봉 중에서 선택하세요.')
    if (!['sma', 'ema'].includes(type)) throw new RangeError('이동평균 방식은 sma 또는 ema로 선택하세요.')
    if (asOf !== undefined && (!Number.isSafeInteger(asOf) || asOf < 0))
      throw new RangeError('마감 기준 시각을 확인하세요.')
    const width = minutes * 60000, step = inputMinutes * 60000, result = []
    const averages = movingAverages(type), divergence = divergenceDetector()
    const fast = average(9, 2 / 10), mid = average(21, 2 / 22), slow = average(50, 2 / 51)
    const tr = average(14, 1 / 14), gain = average(14, 1 / 14), loss = average(14, 1 / 14)
    let sessionStart = false, dayPV = 0, dayVolume = 0, group = null
    for (let i = 0; i < bars.length; i++) {
      const b = bars[i]
      if (b && (b.closed === false || b.confirmed === false || b.isClosed === false)) {
        if (i < bars.length - 1) throw new RangeError('미완성 봉 뒤에 다른 봉이 있습니다.')
        break
      }
      validate(b, i, bars[i - 1], step)
      if (asOf !== undefined && b.time + step > asOf) break

      // Preserve source interval price-volume even when rendering a larger frame.
      // A session is usable only if we actually observed its UTC midnight.
      // A day-reset VWAP has no comparable intraday path on a daily or weekly bar.
      if (width < DAY) {
        if (b.time % DAY === 0) {
          sessionStart = true
          dayPV = dayVolume = 0
        }
        dayPV += (b.high + b.low + b.close) / 3 * b.volume
        dayVolume += b.volume
      }
      if (aligned(b.time, width)) {
        group = { time: b.time, closeTime: b.time + width, open: b.open, high: b.high,
          low: b.low, close: b.close, volume: 0, buy: 0 }
      }
      if (!group) continue // partial leading group
      group.high = Math.max(group.high, b.high)
      group.low = Math.min(group.low, b.low)
      group.close = b.close
      group.volume += b.volume
      if (group.buy !== null && Number.isFinite(b.buy) && b.buy >= 0 && b.buy <= b.volume)
        group.buy += b.buy
      else group.buy = null
      if (b.time + step !== group.closeTime) continue // partial trailing group

      const { open, high, low, close, volume, buy } = group
      const n = result.length, prev = n ? result[n - 1].close : null
      const atr = tr(prev === null ? high - low : Math.max(high, prev) - Math.min(low, prev))
      const rsi = prev === null ? null : rsiValue(gain, loss, close - prev, true)
      let priorHigh = null, priorLow = null, relativeVolume = null
      if (n >= 20) {
        let sum = 0
        priorHigh = -Infinity
        priorLow = Infinity
        for (let j = n - 20; j < n; j++) {
          priorHigh = Math.max(priorHigh, result[j].high)
          priorLow = Math.min(priorLow, result[j].low)
          sum += result[j].volume
        }
        if (sum > 0) relativeVolume = volume / (sum / 20)
      }
      const range = high - low
      result.push({
        ...group, ...averages(result, close),
        ...(legacy ? {ema9: fast(close), ema21: mid(close), ema50: slow(close)} : {}),
        rsi, atr, relativeVolume, priorHigh, priorLow,
        vwap: sessionStart && dayVolume > 0 ? dayPV / dayVolume : null,
        buyPct: volume > 0 && buy !== null ? 100 * (buy / volume) : null,
        bodyRatio: range ? Math.abs(close - open) / range : 0,
        upperWickRatio: range ? (high - Math.max(open, close)) / range : 0,
        lowerWickRatio: range ? (Math.min(open, close) - low) / range : 0
      })
      result[n].divergence = divergence(result)
      group = null
    }
    if (!legacy && result.length) {
      projections.set(result, {
        type, count:result.length, last:result.at(-1), averages, gain, loss, sessionStart, dayPV, dayVolume
      })
    }
    return result
  }

  function series(bars, minutes = 15, options) {
    return calculate(bars, 15, minutes, true, options)
  }

  function native(bars, minutes = 15, options) {
    return calculate(bars, minutes, minutes, false, options)
  }

  // Each tick is a replacement for the same unconfirmed candle, never an extra observation.
  function project(bars, live, type) {
    const last = Array.isArray(bars) && bars.at(-1)
    if (!last || !live || live.time !== last.closeTime ||
        live.closed === true || live.confirmed === true || live.isClosed === true) return null
    const step = last.closeTime - last.time, minutes = step / 60000
    if (!FRAMES.includes(minutes) ||
        (live.closeTime !== undefined && live.closeTime !== live.time + step)) return null
    type = type ?? last.type ?? 'sma'
    if (type !== 'sma' && type !== 'ema') return null
    let state = projections.get(bars)
    try {
      validate(live, bars.length, last, step)
      // Flow enrichment or deserialization may give us a new array. Rebuild once for that array.
      if (!state || state.type !== type || state.count !== bars.length || state.last !== last) {
        const rebuilt = native(bars, minutes, {type})
        if (rebuilt.length !== bars.length) return null
        state = {...projections.get(rebuilt), last}
        projections.set(bars, state)
      }
    } catch (e) {
      if (e instanceof RangeError) return null
      throw e
    }
    const {close, high, low, volume} = live
    const fields = state.averages(bars, close, false)
    const rsi = rsiValue(state.gain, state.loss, close - last.close, false)
    const reset = live.time % DAY === 0
    const total = (reset ? 0 : state.dayVolume) + volume
    const pv = (reset ? 0 : state.dayPV) + (high + low + close) / 3 * volume
    const vwap = step < DAY && (reset || state.sessionStart) && total > 0 ? pv / total : null
    return {...fields, rsi, vwap, close}
  }

  return Object.freeze({ series, native, project })
})
