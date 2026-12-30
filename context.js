/* UTC market-day levels and volume momentum from confirmed bars only. */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory()
  else root.MarketContext = factory()
})(globalThis, function () {
  'use strict'
  const DAY = 86400000, QUARTER = 900000
  const positive = n => Number.isFinite(n) && n > 0
  const confirmed = b => b && b.closed !== false && b.confirmed !== false && b.isClosed !== false
  const aligned = (b, step) => confirmed(b) && Number.isSafeInteger(b.time) && b.time >= 0 &&
    b.time % step === 0 && Number.isSafeInteger(b.closeTime) && b.closeTime === b.time + step

  // The 09:00 KST close still belongs to the day in which the bar opened.
  function levels(bars, day, at, out) {
    const start = day - DAY
    let next = start, high = -Infinity, low = Infinity, complete = true
    for (const b of bars) {
      if (!b || b.time < start || b.time > day || b.closeTime > at) continue
      if (b.time === day) {
        if (aligned(b, QUARTER) && positive(b.open)) out.open = b.open
        continue
      }
      if (b.time !== next || !aligned(b, QUARTER) || !positive(b.low) ||
          !positive(b.high) || b.low > b.high) {
        complete = false
        continue
      }
      high = Math.max(high, b.high)
      low = Math.min(low, b.low)
      next += QUARTER
    }
    if (complete && next === day) {
      out.high = high
      out.low = low
    }
  }

  // EMA(12) and EMA(26) start at the first volume. Warm up for 26 consecutive bars.
  function volume(bars, end, step, out) {
    let fast = 0, slow = 0, count = 0, current = null, previous = null
    for (let i = 0; i <= end; i++) {
      const b = bars[i]
      if (!aligned(b, step) || !Number.isFinite(b.volume) || b.volume < 0 ||
          b.closeTime !== out.asOf - (end - i) * step) {
        count = 0
        current = null
        continue
      }
      const v = b.volume
      fast = count ? fast + (v - fast) * (2 / 13) : v
      slow = count ? slow + (v - slow) * (2 / 27) : v
      previous = current
      current = ++count >= 26 && slow > 0 ? (fast / slow - 1) * 100 : null
    }
    out.pvo = Number.isFinite(current) ? current : null
    out.pvoPrev = Number.isFinite(previous) ? previous : null
  }

  function describe(b, prev, high, low) {
    if (high === null || low === null || !positive(b.close) || !positive(b.low) ||
        !positive(b.high) || b.high < b.close || b.low > b.close) return null
    if (b.close > high) return prev <= high ? '전일 고가 돌파 마감' : null
    if (b.close < low) return prev >= low ? '전일 저가 이탈 마감' : null
    const rejected = (b.high > high || prev > high) && b.close < high
    const reclaimed = (b.low < low || prev < low) && b.close > low
    if (rejected && reclaimed) return '전일 고저 양쪽 이탈 후 복귀'
    if (rejected) return '전일 고가 아래로 복귀'
    if (reclaimed) return '전일 저가 이탈 후 회복'
    return null
  }

  function read(bars15, selectedBars, minutes) {
    const out = {open:null, high:null, low:null, asOf:null, atr:null, pvo:null, pvoPrev:null, event:null}
    if (![15, 60, 240].includes(minutes) || !Array.isArray(selectedBars)) return out
    const step = minutes * 60000
    let end = selectedBars.length - 1
    while (end >= 0 && !confirmed(selectedBars[end])) end--
    const b = selectedBars[end]
    if (!aligned(b, step)) return out
    out.asOf = b.closeTime
    out.atr = positive(b.atr) ? b.atr : null
    const day = b.time - b.time % DAY
    levels(Array.isArray(bars15) ? bars15 : [], day, out.asOf, out)
    if (out.open === null) {
      const first = selectedBars[end - (b.time - day) / step]
      if (aligned(first, step) && first.time === day && positive(first.open)) out.open = first.open
    }
    volume(selectedBars, end, step, out)
    const prior = selectedBars[end - 1]
    const prev = aligned(prior, step) && prior.closeTime === b.time && positive(prior.close) ? prior.close : b.open
    out.event = describe(b, prev, out.high, out.low)
    return out
  }
  return Object.freeze({read})
})
