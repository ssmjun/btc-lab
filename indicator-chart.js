'use strict'
const IndicatorChart = (() => {
  const canvas = document.querySelector('#plot canvas')
  const tip = document.querySelector('#plot .tooltip')
  const ctx = canvas.getContext('2d')
  const up = '#34d3ae', down = '#ff7082', neutral = '#afc3da', rsiColor = '#d2b1ff'
  const overlays = [
    ['ma20', '#ffb752'], ['ma60', '#72a8ff'], ['ma120', '#be98fc'],
    ['ma240', '#f472b6'], ['vwap', '#5bd7e9']
  ]
  const day = 86400000, korea = 9 * 3600000
  const clamp = (x, a, b) => Math.max(a, Math.min(b, x))
  const numeric = Number.isFinite
  const stamp = t => new Date(t + korea).toISOString().slice(5, 16).replace('-', '/').replace('T', ' ')
  const fullStamp = t => new Date(t + korea).getUTCFullYear() + '/' + stamp(t)
  const quantity = new Intl.NumberFormat('en-US', {maximumFractionDigits: 2})
  const compactVolume = new Intl.NumberFormat('en-US', {notation: 'compact', maximumFractionDigits: 2})
  let settings, hover, hitTest, pending
  // Null follows the newest candle. Otherwise pin the left edge by *time*
  // (including fractions of a candle) across appends and rolling REST windows.
  let pinned = null, zoomSpan = null, layout, lastViewport
  const pointers = new Map()
  let moved = false
  const gutter = 2.5 // permanent room for an optional live bar + breathing room

  function viewport() {
    const {bars, minutes, span} = settings
    const min = Math.min(8, bars.length), max = bars.length
    const widest = Math.min(max, settings.maxSpan ?? max)
    const width = clamp(zoomSpan ?? span, min, widest)
    const latest = max - width
    const origin = bars[0].time, step = minutes * 60000
    const first = pinned === null ? latest : clamp((pinned - origin) / step, 0, latest)
    return {min, max, widest, width, latest, first, origin, step}
  }

  // 'anchor' is a position within the plot. Shifting the left edge by the
  // change in width times this fraction keeps that point under the cursor.
  function navigate(factor, anchor, delta = 0) {
    if (!layout || !settings?.bars.length) return
    const v = viewport()
    const width = clamp(v.width * factor, v.min, v.widest)
    const first = clamp(v.first + (v.width - width) * (anchor ?? (pinned === null ? 1 : 0.5)) + delta,
      0, v.max - width)
    if (factor !== 1) zoomSpan = width
    pinned = first >= v.max - width - 1e-7 ? null : v.origin + first * v.step
    hover = null
    requestPaint()
  }

  function zoom(direction) { navigate(0.8 ** direction) }
  function pan(direction) {
    if (settings?.bars.length) navigate(1, 0, direction * viewport().width / 4)
  }
  function latest() { pinned = null; redraw() }
  function reset() { zoomSpan = null; latest() }

  function notifyViewport(v, from, to) {
    if (!settings.onViewport) return
    const info = {
      // The analysis clock advances independently from a pinned chart, even
      // when a longer chart period hasn't closed a new candle yet.
      asOf: settings.asOf, span: Math.round(v.width), from, to, atLatest: pinned === null,
      leftTime: v.origin + v.first * v.step, width: v.width,
      canZoomIn: v.width > v.min, canZoomOut: v.width < v.widest,
      canPanLeft: v.first > 0, canPanRight: pinned !== null
    }
    if (lastViewport && Object.keys(info).every(key => lastViewport[key] === info[key])) return
    lastViewport = info
    settings.onViewport(info)
  }

  function line(x1, y1, x2, y2, color, dash = [], width = 1) {
    ctx.beginPath()
    ctx.setLineDash(dash)
    ctx.lineWidth = width
    ctx.strokeStyle = color
    ctx.moveTo(x1, y1)
    ctx.lineTo(x2, y2)
    ctx.stroke()
    ctx.setLineDash([])
  }

  function label(str, x, y, color, align = 'center', weight = 450) {
    ctx.fillStyle = color
    ctx.textAlign = align
    ctx.textBaseline = 'middle'
    ctx.font = weight + ' 12px -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif'
    ctx.fillText(str, x, y)
  }

  function rectangle(x, y, w, h, color) {
    ctx.fillStyle = color
    if (!ctx.roundRect) return ctx.fillRect(x, y, w, h)
    ctx.beginPath()
    ctx.roundRect(x, y, w, h, 4)
    ctx.fill()
  }

  // Reserve space around all right-axis markers, including a breakout
  // where the close sits above the previous high or below the previous low.
  function arrange(items, top, bottom) {
    items.sort((a, b) => a.at - b.at)
    const gap = 25
    let previous = top - gap
    for (const item of items) {
      item.y = Math.max(item.at, previous + gap)
      previous = item.y
    }
    let next = bottom + gap
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i]
      item.y = Math.min(item.y, next - gap)
      next = item.y
    }
  }

  function tooltip(bar, price, rightHalf, inProgress, divergence, indicators, projected) {
    const rows = [
      fullStamp(bar.closeTime) + (inProgress ? ' KST 마감 예정 · 진행 중' : ' KST 마감'),
      '시 ' + price(bar.open) + '   고 ' + price(bar.high),
      '저 ' + price(bar.low) + (inProgress ? '   현재 ' : '   종 ') + price(bar.close),
      '거래량 ' + quantity.format(bar.volume) +
        (!inProgress && numeric(bar.relativeVolume) ? '  ·  ' + bar.relativeVolume.toFixed(2) + '배' : '')
    ]
    if (inProgress && projected) {
      if (numeric(projected.rsi)) rows.push('진행 RSI 14   ' + projected.rsi.toFixed(2))
      for (const [key] of indicators) {
        if (numeric(projected[key])) rows.push('진행 ' + key.toUpperCase() + '   ' + price(projected[key]))
      }
    }
    if (!inProgress) {
      if (numeric(bar.rsi)) rows.push('RSI 14   ' + bar.rsi.toFixed(1))
      if (numeric(bar.buyPct)) rows.push('매도호가 체결   ' + bar.buyPct.toFixed(1) + '%')
      for (const [key] of indicators) {
        if (numeric(bar[key])) rows.push(key.toUpperCase() + '   ' + price(bar[key]))
      }
      if (divergence) {
        rows.push(divergence.label + ' · ' + fullStamp(divergence.confirmedAt) + ' 확정')
        rows.push('RSI  ' + divergence.from.rsi.toFixed(1) + ' → ' + divergence.to.rsi.toFixed(1))
      }
    }
    tip.style.whiteSpace = 'pre-line'
    tip.style.pointerEvents = 'none'
    tip.style.left = rightHalf ? '6px' : 'auto'
    tip.style.right = rightHalf ? 'auto' : '6px'
    tip.textContent = rows.join('\n')
    tip.hidden = false
  }

  function plotSeries(bars, key, color, x, y, width) {
    ctx.beginPath()
    ctx.strokeStyle = color
    ctx.lineWidth = width
    let pen = false
    for (let i = 0; i < bars.length; i++) {
      const bar = bars[i]
      if (!numeric(bar[key])) { pen = false; continue }
      if (key === 'vwap' && bar.time % day === 0) pen = false
      if (pen) ctx.lineTo(x(i), y(bar[key]))
      else ctx.moveTo(x(i), y(bar[key]))
      pen = true
    }
    ctx.stroke()
  }

  // The endpoints are historical pivots. Only a confirmed observation can
  // make the segment visible; the same active divergence is not painted twice.
  function divergences(confirmed, x, y, rsiY, left, right, top, base, compact) {
    const indices = new Map(confirmed.map((b, i) => [b.time, i]))
    const notes = new Map(), tags = []
    // On compressed multi-year views retain the pivot and hover details
    // without spanning dozens of neighbouring candles with a text label.
    const dense = x(1) - x(0) < 1.8
    const events = []
    for (const b of confirmed) {
      const d = b.divergence
      if (!d || d.age !== 0 || d.confirmedAt !== b.closeTime ||
          ![d.from?.rsi, d.to?.rsi, d.from?.price, d.to?.price].every(numeric)) continue
      const first = indices.get(d.from.time), second = indices.get(d.to.time)
      notes.set(b.time, d)
      if (second == null || d.to.time > b.time || d.from.time >= d.to.time) continue
      notes.set(d.to.time, d)
      if (first == null) continue
      notes.set(d.from.time, d)
      events.push({d, first, second})
    }
    for (const {d, first, second} of events.reverse()) {
      const bullish = d.kind === 'bullish', color = bullish ? up : down
      const a = x(first), b = x(second)
      if (dense) {
        const yy = clamp(y(d.to.price) + (bullish ? 7 : -7), top + 3, base - 3)
        rectangle(b - 2.6, yy - 2.6, 5.2, 5.2, '#09111a')
        rectangle(b - 1.7, yy - 1.7, 3.4, 3.4, color)
        continue
      }
      function connect(ya, yb) {
        line(a, ya, b, yb, '#09111ae8', [], 4.4)
        line(a, ya, b, yb, color, [], 2.1)
        for (const [xx, yy] of [[a, ya], [b, yb]]) {
          rectangle(xx - 4, yy - 4, 8, 8, '#09111a')
          rectangle(xx - 2.6, yy - 2.6, 5.2, 5.2, color)
        }
      }
      connect(y(d.from.price), y(d.to.price))
      if (rsiY) connect(rsiY(d.from.rsi), rsiY(d.to.rsi))
      const text = (bullish ? '상승' : '하락') + (compact ? ' 괴리' : ' 다이버전스')
      const width = Math.ceil(ctx.measureText(text).width) + 14
      if (width > right - left) continue
      const xx = clamp(b, left + width / 2, right - width / 2)
      const yy = clamp(y(d.to.price) + (bullish ? 17 : -17), top, base - 6)
      if (tags.some(t => Math.abs(t.xx - xx) < width + 4 && Math.abs(t.yy - yy) < 22)) continue
      rectangle(xx - width / 2, yy - 10, width, 20, bullish ? '#10352ff5' : '#3c202cf5')
      label(text, xx, yy, color, 'center', 600)
      tags.push({xx, yy})
    }
    return notes
  }

  function paint() {
    hitTest = null
    layout = null
    tip.hidden = true
    const w = canvas.clientWidth, h = canvas.clientHeight
    if (!settings || w < 150 || h < 160 || !ctx) return
    const dpr = Math.min(window.devicePixelRatio || 1, 3)
    const px = Math.round(w * dpr), py = Math.round(h * dpr)
    if (canvas.width !== px || canvas.height !== py) {
      canvas.width = px
      canvas.height = py
    }
    ctx.setTransform(px / w, 0, 0, py / h, 0, 0)
    ctx.clearRect(0, 0, w, h)
    const {bars, visible, price, live} = settings
    if (!bars.length) {
      label('마감 봉을 기다리고 있습니다', w / 2, h / 2, neutral)
      return
    }
    const v = viewport(), step = v.step
    if (v.first >= v.latest - 1e-7) pinned = null
    const start = Math.max(0, Math.ceil(v.first - 0.5))
    const stop = Math.min(bars.length, Math.floor(v.first + v.width + gutter + 0.5))
    const confirmed = bars.slice(start, stop), end = confirmed.at(-1)
    notifyViewport(v, confirmed[0].closeTime, end.closeTime)
    // A quote from a previous frame or a missing interval must never
    // replace a confirmed candle, or join the indicator calculations.
    const current = pinned === null && stop === bars.length && bars.length + 0.5 <= v.first + v.width + gutter &&
      live && live.time === end.closeTime && live.closeTime === live.time + step &&
      [live.open, live.high, live.low, live.close, live.volume].every(numeric) &&
      live.volume >= 0 && live.low > 0 && live.low <= Math.min(live.open, live.close) &&
      live.high >= Math.max(live.open, live.close)
    const shown = current ? confirmed.concat(live) : confirmed
    const projected = current && settings.projected?.close === live.close ? settings.projected : null
    const n = shown.length
    const compact = w < 500
    const left = 7, top = 12, floor = h - 28
    const hasVolume = visible.has('volume'), hasRsi = visible.has('rsi')
    const rsiHeight = hasRsi ? clamp(h * 0.235, 78, 132) : 0
    const volumeBottom = floor - rsiHeight
    const base = volumeBottom - (hasVolume ? clamp(h * (hasRsi ? 0.125 : 0.18), 36, 74) : 0)
    const rsiY = hasRsi ? v => floor - 2 - (rsiHeight - 5) * v / 100 : null
    const indicators = overlays.filter(([name]) => visible.has(name))
    const levels = [{name: '종가', value: end.close, main: !current, color: current ? '#c6d3e5' : end.close >= end.open ? up : down}]
    if (current) levels.push({name: '진행', value: live.close, main: true, color: live.close >= live.open ? up : down})
    if (visible.has('range')) {
      if (numeric(end.priorHigh)) levels.push({name: '상단', value: end.priorHigh, color: neutral})
      if (numeric(end.priorLow)) levels.push({name: '하단', value: end.priorLow, color: neutral})
    }
    // The latest day's levels must not rescale or leak into a historical chart.
    const markers=pinned === null ? (settings.guides||[]).filter(l=>numeric(l.value)) : []
    const available=Math.max(0,Math.floor((base-top-9)/25)+1-levels.length)
    if(markers.length){
      const focus=current?live.close:end.close
      markers.sort((a,b)=>Math.abs(a.value-focus)-Math.abs(b.value-focus))
      for(const g of markers.slice(0,available))levels.push({...g})
    }
    ctx.font = '600 12px -apple-system, BlinkMacSystemFont, "Segoe UI", Arial, sans-serif'
    // Keep a stable plot width when the live quote or today's guides leave view.
    const axis = Math.min(w - 68, Math.max(compact ? 82 : 96,
      Math.ceil(ctx.measureText('진행  ' + price(bars.at(-1).close)).width) + 15,
      ...(settings.guides || []).filter(l=>numeric(l.value)).map(l =>
        Math.ceil(ctx.measureText(l.name + '  ' + price(l.value)).width) + 15)))
    const right = w - axis - 11
    layout = {left, right}
    const stride = (right - left) / (v.width + gutter)
    const x = i => left + (i + start + 0.5 - v.first) * stride
    hitTest = (a, b) => a >= left && a <= right && b >= top && b <= floor ?
      clamp(Math.floor(v.first + (a - left) / stride), start, start + n - 1) : null

    let min = Math.min(...levels.map(l => l.value))
    let max = Math.max(...levels.map(l => l.value))
    let maxVol = 0
    for (const bar of shown) {
      min = Math.min(min, bar.low)
      max = Math.max(max, bar.high)
      maxVol = Math.max(maxVol, bar.volume)
      const values = bar === live ? projected : bar
      if (!values) continue
      for (const [key] of indicators) {
        if (!numeric(values[key])) continue
        min = Math.min(min, values[key])
        max = Math.max(max, values[key])
      }
    }
    const padding = (max - min) * 0.075 || Math.max(max * 0.001, 1e-8)
    const y = value => top + (max + padding - value) / (max - min + 2 * padding) * (base - top)
    for (const l of levels) l.at = y(l.value)
    arrange(levels, top + 2, base - 3)

    // Use day or hour boundaries in KST. On a four-hour chart the first
    // available close of a new local day is at 01:00 KST.
    const target = step * Math.max(1, (n - 1) / Math.max(2, Math.floor((right - left) / 80)))
    const tick = [15, 30, 60, 120, 180, 240, 360, 480, 720, 1440, 2880, 4320, 5760, 10080, 20160, 43200]
      .map(t => t * 60000).find(t => t >= target) || Math.ceil(target / day) * day
    let priorTick = -Infinity
    for (let i = 0; i < n; i++) {
      const t = shown[i].closeTime
      const boundary = Math.floor((t + korea) / tick) !== Math.floor((t + korea - step) / tick)
      if (!boundary && n > 1) continue
      const at = x(i)
      if (at - priorTick < 52) continue
      const newDay = Math.floor((t + korea) / day) !== Math.floor((t + korea - step) / day)
      const str = tick >= 28 * day ? fullStamp(t).slice(0, 7) :
        tick >= day || newDay ? stamp(t).slice(0, 5) : stamp(t).slice(6)
      line(at, top, at, floor, '#202933')
      label(str, clamp(at, left + 22, right), floor + 15, '#99a9bc')
      priorTick = at
    }
    // Use round price ticks and leave a clear margin next to marker labels.
    const raw = (max - min + 2 * padding) / Math.max(3, Math.floor((base - top) / 53))
    const scale = 10 ** Math.floor(Math.log10(raw))
    const increment = scale * ([1, 2, 2.5, 5, 10].find(v => v >= raw / scale) || 10)
    let previousLabel
    for (let i = 0, first = Math.ceil((min - padding) / increment); i < 20; i++) {
      const value = (first + i) * increment
      if (value > max + padding) break
      const yy = y(value)
      line(left, yy, right, yy, '#26303c')
      const formatted = price(value)
      if (formatted !== previousLabel && levels.every(l => Math.abs(l.y - yy) >= 20)) {
        label(formatted, w - 10, yy, '#99a9bc', 'right')
        previousLabel = formatted
      }
    }

    if (current) {
      const strip = Math.max(6, stride)
      ctx.fillStyle = '#e7efff0c'
      ctx.fillRect(x(n - 1) - strip / 2, top, strip, volumeBottom - top)
    }
    // Reference area applies to the 20 bars preceding the last confirmed close.
    for (const l of levels) {
      if (l.main) continue
      const isClose = l.name === '종가'
      const begin = l.day?left:Math.max(left, x(Math.max(0, confirmed.length - (isClose ? 1 : 21))) - stride / 2)
      line(begin, l.at, right, l.at, l.day?l.color+'b8':isClose ? '#c6d3e5cc' : '#afc3daaf', isClose ? [2, 3] : [5, 4])
    }
    const width = clamp(stride * 0.68, 0.65, 16)
    if (hasVolume) line(left, base + 4, right, base + 4, '#26303c')
    for (let i = 0; i < n; i++) {
      const bar = shown[i], xx = x(i)
      const color = bar.close >= bar.open ? up : down
      line(xx, y(bar.low), xx, y(bar.high), color, [], Math.min(1.2, width))
      const bodyTop = y(Math.max(bar.open, bar.close)), bodyHeight = Math.max(1, Math.abs(y(bar.close) - y(bar.open)))
      ctx.fillStyle = color
      ctx.fillRect(xx - width / 2, bodyTop, width, bodyHeight)
      if (bar === live && width > 3 && bodyHeight > 3) {
        ctx.fillStyle = '#17212b'
        ctx.fillRect(xx - width / 2 + 1, bodyTop + 1, width - 2, bodyHeight - 2)
      }
      if (hasVolume && maxVol > 0) {
        ctx.fillStyle = color + (bar === live ? '54' : bar === end ? 'b0' : '78')
        ctx.fillRect(xx - width / 2, volumeBottom, width, -(volumeBottom - base - 10) * bar.volume / maxVol)
      }
    }
    if (hasVolume) {
      label(current ? '진행 거래량' : '거래량', w - 10, base + 12, '#98a8bb', 'right')
      label(compactVolume.format(current?live.volume:end.volume), w - 10, base + 28, '#cad5e5', 'right', 550)
    }
    // The dashed final segment is provisional. It is never part of the historical line.
    function preview(key, color, scale) {
      if (!numeric(projected?.[key])) return
      const px=x(n-1), py=scale(projected[key])
      if (numeric(end[key]) && !(key==='vwap' && live.time % day === 0))
        line(x(n-2),scale(end[key]),px,py,color,[2,2],1.6)
      ctx.fillStyle=color
      rectangle(px-2,py-2,4,4,color)
    }
    for (const [key, color] of indicators) {
      plotSeries(confirmed, key, color, x, y, compact ? 1.25 : 1.45)
      preview(key,color,y)
    }
    if (hasRsi) {
      line(left, volumeBottom + 1, right, volumeBottom + 1, '#303a49')
      ctx.fillStyle = '#b992f714'
      ctx.fillRect(left, rsiY(70), right - left, rsiY(30) - rsiY(70))
      for (const level of [70, 50, 30]) {
        line(left, rsiY(level), right, rsiY(level), level === 50 ? '#485467' : '#706683', [4, 4])
        label(String(level), right + 7, rsiY(level), '#adb6c9', 'left')
      }
      const liveRsi = numeric(projected?.rsi)
      label(liveRsi?'진행 RSI':'RSI 14', w - 8, rsiY(70), '#b9b1cc', 'right')
      label(liveRsi ? projected.rsi.toFixed(2) : numeric(end.rsi) ? end.rsi.toFixed(1) : '—', w - 8, rsiY(50), rsiColor, 'right', 600)
      plotSeries(confirmed, 'rsi', rsiColor, x, rsiY, compact ? 1.45 : 1.65)
      preview('rsi',rsiColor,rsiY)
    }
    const notes = visible.has('divergence') ?
      divergences(confirmed, x, y, rsiY, left, right, top, base, compact) : null
    for (const l of levels) {
      if (l.main) line(left, l.at, right, l.at, l.color + '94', [2, 4])
      line(right, l.at, right + 9, l.y, l.color)
      rectangle(right + 9, l.y - 11, axis, 22, l.main ? l.color : '#28384b')
      const ink = l.main ? '#08171a' : l.day?l.color:'#d1deed'
      label(l.name, right + 15, l.y, ink, 'left', 550)
      label(price(l.value), w - 8, l.y, ink, 'right', 600)
    }

    if (hover) {
      const index = hitTest(hover.x, hover.y)
      if (index == null) return
      const xx = x(index - start), bar = shown[index - start], inProgress = index === bars.length
      line(xx, top, xx, floor, '#9caabd', [4, 4])
      line(left, hover.y, right, hover.y, '#9caabd', [4, 4])
      const at = clamp(xx, 49, w - 49)
      rectangle(at - 46, floor + 2, 92, 24, '#354355')
      label(inProgress ? '진행 중' : stamp(bar.closeTime), at, floor + 14, '#f2f6fb')
      tooltip(bar, price, xx > w * 0.5, inProgress, notes?.get(bar.time), indicators, projected)
    }
  }

  function requestPaint() {
    if (pending) return
    pending = true
    requestAnimationFrame(() => { pending = false; paint() })
  }
  function redraw() {
    hover = null
    paint()
  }
  function point(e) { return {x: e.offsetX, y: e.offsetY} }
  function position(x) {
    return clamp((x - layout.left) / (layout.right - layout.left), 0, 1)
  }
  function gesture() {
    const [a, b] = pointers.values()
    return b ? {x: (a.x + b.x) / 2, distance: Math.max(8, Math.hypot(a.x - b.x, a.y - b.y))} :
      {x: a.x, distance: 1}
  }
  canvas.addEventListener('pointerdown', event => {
    if (!layout || event.button !== 0 || pointers.size >= 2) return
    moved = pointers.size > 0
    pointers.set(event.pointerId, point(event))
    canvas.setPointerCapture?.(event.pointerId)
    hover = null
    requestPaint()
  })
  canvas.addEventListener('pointermove', event => {
    const previous = pointers.get(event.pointerId)
    if (!previous) {
      if (!pointers.size && event.pointerType !== 'touch') {
        hover = point(event)
        requestPaint()
      }
      return
    }
    if (!layout) return
    const p = point(event)
    if (!moved && Math.hypot(p.x - previous.x, p.y - previous.y) < 3) return
    moved = true
    const before = gesture()
    pointers.set(event.pointerId, p)
    const after = gesture(), factor = before.distance / after.distance
    const v = viewport(), width = clamp(v.width * factor, v.min, v.widest)
    const stride = (layout.right - layout.left) / (width + gutter)
    navigate(factor, position(before.x), (before.x - after.x) / stride)
  })
  function release(event) {
    if (!pointers.delete(event.pointerId)) return
    if (canvas.hasPointerCapture?.(event.pointerId)) canvas.releasePointerCapture(event.pointerId)
  }
  for (const name of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    canvas.addEventListener(name, release)
  }
  canvas.addEventListener('pointerleave', () => { hover = null; requestPaint() })
  canvas.addEventListener('click', event => {
    // Browsers also synthesize a click at the end of a drag or pinch.
    if (!hitTest || moved || event.detail === 0) return
    if(!settings.jump){
      hover={x:event.offsetX,y:event.offsetY}
      requestPaint()
      return
    }
    const index = hitTest(event.offsetX, event.offsetY)
    if (index != null && index < settings.bars.length && settings.jump) settings.jump(index)
  })
  canvas.addEventListener('dblclick', () => {
    if (!moved && !settings?.jump) (settings?.onReset || reset)()
  })
  canvas.addEventListener('wheel', event => {
    if (!layout || pointers.size) return
    const v = viewport(), pixels = layout.right - layout.left
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? pixels : 1
    const dx = (event.deltaX || 0) * unit, dy = (event.deltaY || 0) * unit
    if (!dx && !dy) return
    event.preventDefault()
    if (event.shiftKey || Math.abs(dx) > Math.abs(dy)) {
      const distance = Math.abs(dx) > Math.abs(dy) ? dx : dy
      navigate(1, 0, distance * (v.width + gutter) / pixels)
    } else {
      // Trackpad pinch gestures arrive as tiny ctrl+wheel deltas.
      const factor = Math.exp(clamp(dy * (event.ctrlKey ? 0.011 : 0.0022), -0.5, 0.5))
      navigate(factor, position(event.offsetX))
    }
  }, {passive: false})
  canvas.addEventListener('keydown', event => {
    if (event.ctrlKey || event.metaKey || event.altKey) return
    switch (event.key) {
      case '+': case '=': zoom(1); break
      case '-': case '_': zoom(-1); break
      case 'ArrowLeft': pan(-1); break
      case 'ArrowRight': pan(1); break
      case 'Home': navigate(1, 0, -settings.bars.length); break
      case 'End': (settings?.onLatest || latest)(); break
      case '0': (settings?.onReset || reset)(); break
      default: return
    }
    event.preventDefault()
  })
  if (typeof ResizeObserver === 'function') new ResizeObserver(redraw).observe(canvas)
  else window.addEventListener('resize', redraw)
  return {show(options) {
    if (settings?.key !== options.key || settings?.minutes !== options.minutes ||
        settings?.span !== options.span) {
      if (settings?.span !== options.span || settings?.minutes !== options.minutes) zoomSpan = null
      hover = lastViewport = pinned = null
      if (pointers.size) { pointers.clear(); moved = true }
    }
    // A one-shot seek keeps the same fractional left edge when a page is
    // inserted, even if a drag reached the end of the previous page.
    if (options.seek) {
      pinned = options.seek.time
      zoomSpan = options.seek.width
      hover = lastViewport = null
    }
    if (pinned === null && settings?.bars.at(-1)?.closeTime !== options.bars.at(-1)?.closeTime) hover = null
    settings = options
    paint()
  }, redraw, zoom, pan, latest, reset}
})()
