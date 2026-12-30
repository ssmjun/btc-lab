'use strict'
// Chart-only history. The overview retains its own live or replay clock and
// candle arrays. Never send indices from a paged chart to the replay slider.
const Exploration = (() => {
  const $ = id => document.getElementById(id)
  const nav = $('historyNav')
  nav.innerHTML = `
    <button id="historyYears" type="button">5년 전</button>
    <form id="historyForm">
      <input id="historyDate" type="date" required aria-label="차트 날짜 선택 (한국시간)">
      <button type="submit">이동</button>
    </form>
    <span id="historyStatus" role="status"></span>
    <button id="historyRetry" type="button" hidden>다시 시도</button>`
  const date = $('historyDate'), years = $('historyYears'), status = $('historyStatus')
  const retry = $('historyRetry')
  const day = 86400000, korea = 32400000
  const localDate = ms => new Date(ms + korea).toISOString().slice(0, 10)
  const midnight = str => Date.parse(str + 'T00:00:00+09:00')
  function fiveYearsEarlier(ms) {
    const d = new Date(ms + korea), month = d.getUTCMonth()
    d.setUTCFullYear(d.getUTCFullYear() - 5)
    if (month !== d.getUTCMonth()) d.setUTCDate(0) // Feb 29 → Feb 28
    return localDate(d.getTime() - korea)
  }

  // A jump costs one Binance request or five small OKX requests. Keep enough
  // preceding candles for MA240, RSI and UTC-session VWAP even at the 5y edge.
  const page = 1500, warmup = 600, keep = 4800, maxSpan = 2400, margin = 120
  const pausedUntil = new Map()
  let context, archive, position, pending, failed, paintedArchive, paintedOptions

  function cancel() {
    pending?.controller.abort()
    pending = failed = null
  }
  function isFiveYears() {
    if (!context?.long || !position?.atLatest) return false
    const days = position.width * context.minutes / 1440
    return days >= 1825 && days <= 1834
  }
  function message() {
    const active = position && !position.atLatest
    const fitted = isFiveYears()
    const partial = context?.long && date.min > fiveYearsEarlier(context.opts.asOf ?? context.through)
    const label = fitted ? '최근 보기' : context?.long ? (partial ? '전체 보기' : '5년 전체') : '5년 전'
    if (years.textContent !== label) years.textContent = label
    years.title = fitted ? '최근 봉으로 배율과 날짜 복원' : context?.long ? '기간 전체를 한 화면에 표시' : '5년 전 첫 구간으로 이동'
    const text = pending ? '과거 봉 불러오는 중…' : failed?.reason ||
      (active ? '차트만 이동 · 분석 시점 유지' : fitted ? '5년 · 확대해서 세부 봉 보기' : '한국시간 · 차트만 이동')
    if (status.textContent !== text) status.textContent = text
    retry.hidden = !failed
    nav.classList.toggle('readingHistory', !!active || !!pending || !!failed)
  }

  function setArchive(raw) {
    const bars = Indicators.native(raw, context.minutes, {type:context.type}).slice(warmup)
    archive = {raw, bars, type:context.type}
  }

  function draw(seek) {
    const {opts, long, through, key} = context
    const bars = archive?.bars ?? opts.bars
    const detached = bars.at(-1)?.closeTime < through
    // Incoming quotes can be frequent. While inspecting an unrelated year
    // only redraw for changes to the selected data, overlays or analysis clock.
    const flags = detached && [opts.asOf, opts.span, ...opts.visible].join('/')
    if (!seek && detached && paintedArchive === archive && flags === paintedOptions) return
    paintedArchive = detached ? archive : null
    paintedOptions = flags
    IndicatorChart.show({
      ...opts, key, bars, seek,
      maxSpan: long ? undefined : maxSpan,
      jump: archive ? null : opts.jump,
      live: detached ? null : opts.live,
      projected: detached ? null : opts.projected,
      guides: detached ? [] : opts.guides,
      onReset: reset, onLatest: latest,
      onViewport(info) {
        position = detached ? {...info, atLatest:false, canPanRight:true} : info
        opts.onViewport?.(position)
        message()
        if (pending || failed || long || opts.replay) return
        // Trigger before the edge so dragging can continue through the seam.
        const before = info.from - bars[0].closeTime
        const after = bars.at(-1).closeTime - info.to
        if (bars[0].time > context.floor && before <= margin * context.step &&
            (!info.atLatest || !info.canZoomOut || detached)) {
          const follow = info.atLatest && !detached && seek?.time === null && seek.width > info.width
          load({direction:-1, follow:follow ? seek.width : null})
        }
        else if (detached && after <= margin * context.step) load({direction:1})
      }
    })
    message()
  }

  function latest(width = position?.width) {
    if (!context) return width === null ? IndicatorChart.reset() : IndicatorChart.latest()
    cancel()
    if (width <= context.opts.bars.length || archive?.bars.at(-1).closeTime !== context.through) archive = null
    date.value = date.max
    draw({time:null, width})
  }
  function reset() { latest(null) }

  async function load(job) {
    const {venue, symbol, minutes, floor, through, step, opts} = context
    const controller = new AbortController()
    pending = {controller}
    failed = null
    message()
    try {
      const raw = archive?.raw ?? opts.bars
      let end, limit
      if (job.direction === -1) {
        end = raw[0].time
        limit = Math.min(page, (end - floor) / step + warmup)
      } else if (job.direction === 1) {
        limit = Math.min(page, (through - raw.at(-1).closeTime) / step)
        end = raw.at(-1).closeTime + limit * step
      } else {
        // Centre the selected KST day inside the usable portion of this page.
        limit = page
        end = Math.min(through, Math.max(floor + (page - warmup)*step,
          job.target + (page - warmup)/2*step))
      }
      if (pausedUntil.get(venue) > Date.now()) throw Error('rate limit')
      const batch = await Deep.fetch(venue, symbol, minutes, {end, limit, signal:controller.signal})
      if (controller.signal.aborted) return
      // A drag may have moved again during the fetch. Use its latest time,
      // not the position at request start. Never snap back to a previous page.
      const seek = job.follow && position.atLatest ? {time:null, width:job.follow} :
        job.direction ? {time:position.leftTime, width:position.width} : job.seek
      const joined = job.direction === -1 ? batch.concat(raw).slice(0, keep) :
        job.direction === 1 ? raw.concat(batch).slice(-keep) : batch
      if (job.direction && seek.time !== null && (seek.time < joined[warmup].time ||
          seek.time + seek.width * step > joined.at(-1).closeTime)) {
        pending = null
        message()
        return
      }
      setArchive(joined)
      pending = null
      draw(seek)
    } catch (error) {
      if (controller.signal.aborted) return
      if (error.retryMs) pausedUntil.set(venue, Date.now() + error.retryMs)
      const delay = (pausedUntil.get(venue) - Date.now()) / 1000
      const reason = delay > 0 ? '요청 한도 · ' + Math.ceil(delay) + '초 후 재시도' :
        [403,451].includes(error.status) ? '과거 봉 접근 제한 · 다른 거래소를 선택하세요' :
        '과거 봉 조회 실패 · 기존 차트 유지'
      failed = {job, reason}
      pending = null
      message()
    }
  }

  function go(str, fit = false) {
    if (!context || context.opts.replay || !str) return
    const {opts, long, step, through} = context
    const at = midnight(str)
    if (!Number.isFinite(at) || str < date.min || str > date.max) return
    cancel()
    date.value = str
    // Resolve relative to an actual exchange boundary. Weekly candles begin
    // Monday 00:00 UTC, and 4h candles are offset from midnight in Korea.
    const anchor = fit ? at : at + day/2
    const target = through + Math.floor((anchor - through)/step) * step
    const width = fit ? Math.min(opts.bars.length, (through-target)/step) :
      Math.min(position?.width ?? opts.span, opts.span)
    const seek = {time:fit ? target : target - width/2*step, width}
    if (long || seek.time >= opts.bars[0].time + 240*step) {
      archive = null
      draw(seek)
    } else {
      load({target, seek})
    }
  }
  years.onclick = () => isFiveYears() ? reset() : go(context.long ? context.preset : date.min, context.long)
  $('historyForm').onsubmit = event => { event.preventDefault(); go(date.value) }
  retry.onclick = () => { if (failed) load(failed.job) }

  function show(opts, venue, symbol, minutes) {
    const long = minutes >= 1440, step = minutes * 60000
    const key = [opts.key, venue, symbol, minutes, !!opts.jump, !!opts.replay].join('/')
    const changed = context?.key !== key
    if (changed || !opts.bars.length) {
      cancel()
      paintedArchive = archive = position = null
    }
    const through = opts.bars.at(-1)?.closeTime, clock = opts.asOf ?? through
    nav.hidden = !!opts.replay || !opts.bars.length
    if (nav.hidden) {
      context = null
      IndicatorChart.show({...opts, key})
      return
    }
    const preset = fiveYearsEarlier(clock)
    const floor = through + Math.floor((midnight(preset)-through)/step) * step
    const type = opts.type ?? opts.bars.at(-1).type ?? 'sma'
    const min = long ? localDate(opts.bars[0].time) : preset
    const max = localDate(clock)
    const partial = long && min > preset
    context = {opts, key, venue, symbol, minutes, step, long, through, floor, type,
      preset:partial ? min : preset}
    if (changed || date.min !== min || date.max !== max) {
      const atMax = date.value === date.max
      date.min = min
      date.max = max
      if (changed || atMax) date.value = max
    }
    if (archive) {
      // If a right-edge window touches the live feed, extend it with newly
      // closed local bars. Don't poll the historical endpoint for live ticks.
      const end = archive.raw.at(-1).closeTime
      if (end < through && end >= opts.bars[0].time) {
        const tail = opts.bars.slice((end - opts.bars[0].time)/step)
        setArchive(archive.raw.concat(tail).slice(-keep))
      } else if (archive.type !== type) setArchive(archive.raw)
    }
    draw()
  }

  return {show, latest:() => latest(), reset}
})()
