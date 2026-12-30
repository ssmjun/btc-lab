'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const Indicators = require('../indicators')
const LongBars = require('../longbars')
const script = ['indicator-chart', 'exploration'].map(name =>
  fs.readFileSync(require.resolve('../'+name), 'utf8')).join('\n;\n')
const DAY = 86400000, KST = 9*3600000, now = Date.UTC(2026, 11, 29, 18)
const done = () => new Promise(resolve => setImmediate(resolve))
const dateOf = t => new Date(t+KST).toISOString().slice(0, 10)
function rows(end, minutes, count) {
  const step = minutes*60000
  return Array.from({length:count}, (_,i) => {
    const time = end - (count-i)*step
    return {time, closeTime:time+step, open:102, high:110, low:98,
      close:100+((time/step)%6), volume:300, buy:180}
  })
}

function harness(mock) {
  const elements = {}, handlers = {}, seen = [], requests = [], labels = [], tip = {style:{}}
  const ctx = new Proxy({
    clearRect() { labels.length = 0 },
    fillText(s) { labels.push(s) },
    measureText(s) { return {width:s.length*7} }
  }, {get:(object,key) => object[key] ?? (() => {})})
  const canvas = {clientWidth:680,clientHeight:420,getContext:()=>ctx,
    addEventListener(name, handler) {handlers[name]=handler}}
  const {chart, history} = vm.runInNewContext(script+'\n;({chart:IndicatorChart,history:Exploration})',{
    window:{devicePixelRatio:1,addEventListener(){}}, AbortController, Indicators,
    document:{
      querySelector:s=>s.includes('canvas')?canvas:tip,
      getElementById:id=>elements[id]??={classList:{toggle(){}}}
    },
    requestAnimationFrame:fn=>fn(),
    Deep:{async fetch(venue,symbol,minutes,opts) {
      const args = {venue,symbol,minutes,...opts}
      requests.push(args)
      return mock ? mock(args) : rows(opts.end,minutes,opts.limit)
    }}
  })
  function show(minutes=15, asOf=now, extra={}) {
    const through=LongBars.boundary(asOf,minutes)
    const count=minutes===1440 ? 2150 : minutes===10080 ? 365 : 1000
    const bars=Indicators.native(rows(through,minutes,count),minutes,{type:extra.type})
    const options={minutes, key:'k', span:96, bars, asOf, price:x=>x.toFixed(2),
      visible:new Set(['ma240','rsi','volume']),
      guides:[{name:'오늘 시가',value:106,day:true,color:'#abc'}],
      live:rows(through+minutes*60000,minutes,1)[0], onViewport:v=>seen.push(v), ...extra}
    history.show(options,'binance',extra.symbol??'BTCUSDT',minutes)
    return options
  }
  const emit=(name,extra={})=>handlers[name]({button:0,pointerId:1,offsetX:200,offsetY:80,
    preventDefault(){},...extra})
  function go(date) {
    elements.historyDate.value=date
    elements.historyForm.onsubmit({preventDefault(){}})
  }
  return {show,go,emit,chart,history,elements,requests,labels,tip,view:()=>seen.at(-1),
    preset:()=>elements.historyYears.onclick()}
}

test('KST 5y jumps cover all intraday frames, preserve indicators, and never expose live guides',async()=>{
  for(const m of [15,60,240]) {
    const h=harness(), opt=h.show(m)
    assert.equal(h.requests.length,0)
    assert.equal(h.elements.historyDate.min,'2021-12-30')
    assert.equal(h.elements.historyDate.max,'2026-12-30')
    h.preset()
    await done()
    assert.equal(h.requests.length,1)
    const req=h.requests[0]
    assert.equal(req.minutes,m)
    assert.equal(req.limit,1500)
    assert.equal(dateOf(h.view().from),'2021-12-30')
    assert.equal(h.view().canPanLeft,false)
    assert.equal(h.view().atLatest,false)
    assert.equal(h.view().asOf,now)
    assert.ok(!h.labels.includes('진행')&&!h.labels.includes('오늘 시가'))
    h.emit('pointermove')
    assert.match(h.tip.textContent,/202[12]\/.*KST 마감/)
    assert.match(h.tip.textContent,/MA240/)
    assert.equal(opt.bars.length,1000)
    const frozen=h.view()
    h.show(m,now+m*60000,{type:'ema'})
    assert.equal(h.view().from,frozen.from)
    assert.equal(h.view().asOf,now+m*60000)
    assert.equal(h.requests.length,1)
    h.emit('keydown',{key:'End'})
    assert.ok(h.view().atLatest)
    assert.ok(h.labels.includes('진행')&&h.labels.includes('오늘 시가'))
  }
})

test('date jumps and lazy paging keep the viewport fixed in both directions',async()=>{
  const h=harness()
  h.show()
  h.go('2023-08-10')
  await done()
  assert.equal(h.requests.length,1)
  assert.equal(dateOf(h.view().from),'2023-08-10')
  for(const dx of [-99999,99999,-99999,99999]){
    const count=h.requests.length
    h.emit('wheel',{deltaX:dx})
    const at=h.view()
    await done()
    assert.equal(h.requests.length,count+1)
    assert.equal(h.view().from,at.from)
    assert.equal(h.view().leftTime,at.leftTime)
    assert.equal(h.view().width,at.width)
    assert.ok(h.view().canPanLeft&&h.view().canPanRight)
    assert.equal(h.view().atLatest,false)
    assert.ok(!h.labels.includes('진행')&&!h.labels.includes('오늘 시가'))
  }
  h.chart.zoom(1)
  const zoomed=h.view().span
  h.history.latest()
  assert.equal(h.view().span,zoomed)
  assert.ok(h.view().atLatest)
  h.history.reset()
  assert.equal(h.view().span,96)
})

test('left edge of live data loads earlier candles without changing the latest price clock',async()=>{
  const h=harness()
  const {bars}=h.show()
  h.emit('keydown',{key:'Home'})
  const original=h.view()
  await done()
  assert.equal(h.requests.length,1)
  assert.equal(h.requests[0].end,bars[0].time)
  assert.equal(h.view().from,original.from)
  assert.ok(h.view().canPanLeft)
  h.chart.pan(-1)
  assert.ok(h.view().from<bars[0].time)
  h.emit('wheel',{deltaX:999999})
  assert.ok(h.view().atLatest)
  h.show(15,now+15*60000)
  assert.equal(h.view().to,now+15*60000)
  assert.equal(h.requests.length,1)
  assert.ok(h.labels.includes('진행')&&h.labels.includes('오늘 시가'))
})

test('daily and weekly fit five years in one click, with older bars reachable by dragging',()=>{
  for(const minutes of [1440,10080]) {
    const h=harness()
    h.show(minutes)
    assert.equal(h.elements.historyYears.textContent,'5년 전체')
    h.preset()
    assert.ok(Math.abs(h.view().span*minutes/1440-1826)<8)
    assert.ok(h.labels.some(s=>/^202[2-6]\/[0-9]{2}$/.test(s)))
    assert.ok(h.view().canPanLeft)
    h.go('2023-07-21')
    const target=Date.parse('2023-07-21T12:00:00+09:00')
    assert.ok(h.view().from<target&&h.view().to>target)
    assert.ok(!h.view().atLatest)
    assert.ok(!h.labels.includes('진행')&&!h.labels.includes('오늘 시가'))
    assert.equal(h.requests.length,0)
    h.emit('dblclick')
    assert.ok(h.view().atLatest)
    assert.equal(h.view().span,96)
  }
})

test('superseded requests cannot overwrite another symbol or replay, and replay stays local',async()=>{
  let fulfil
  const h=harness(()=>new Promise(resolve=>{fulfil=resolve}))
  h.show()
  h.preset()
  h.show(15,now,{symbol:'ETHUSDT'})
  assert.ok(h.requests[0].signal.aborted)
  fulfil(rows(h.requests[0].end,15,1500))
  await done()
  assert.ok(h.view().atLatest)
  h.preset()
  h.show(15,now-DAY,{replay:true,jump(){}})
  assert.ok(h.requests[1].signal.aborted)
  assert.ok(h.elements.historyNav.hidden)
  fulfil(rows(h.requests[1].end,15,1500))
  await done()
  h.emit('keydown',{key:'Home'})
  assert.equal(h.requests.length,2)
  assert.ok(!h.view().atLatest)
  h.history.latest()
  assert.ok(h.view().atLatest)
  assert.equal(h.view().to,now-DAY)
})

test('a failed history jump leaves the prior chart intact and can be retried',async()=>{
  let first=true
  const h=harness(({end,limit,minutes})=>{
    if(first){first=false;throw Error('unavailable')}
    return rows(end,minutes,limit)
  })
  h.show(60,Date.UTC(2024,1,29,5))
  assert.equal(h.elements.historyDate.min,'2019-02-28')
  h.go('2023-06-01')
  await done()
  assert.match(h.elements.historyStatus.textContent,/실패/)
  assert.ok(!h.elements.historyRetry.hidden&&h.view().atLatest)
  h.elements.historyRetry.onclick()
  await done()
  assert.ok(h.elements.historyRetry.hidden)
  assert.equal(h.requests.length,2)
  assert.ok(!h.view().atLatest)
})

test('latest preserves a zoom wider than the local feed, and overlay changes redraw a detached chart',async()=>{
  const h=harness()
  h.show()
  h.preset()
  await done()
  h.emit('pointermove')
  assert.match(h.tip.textContent,/MA240/)
  h.show(15,now,{visible:new Set(['rsi'])})
  assert.doesNotMatch(h.tip.textContent,/MA240/)
  for(let i=0;i<17;i++){
    h.chart.zoom(-1)
    await done()
  }
  const wide=h.view().span
  assert.ok(wide>1000)
  assert.ok(!h.view().atLatest)
  h.history.latest()
  await done()
  assert.ok(h.view().atLatest)
  assert.equal(h.view().to,now)
  assert.equal(h.view().span,wide)
})

test('the five-year fit control doubles as a return to the recent view',()=>{
 for(const m of [1440,10080]){
   const h=harness()
   h.show(m);h.preset()
   assert.equal(h.elements.historyYears.textContent,'최근 보기')
   h.preset()
   assert.equal(h.view().span,96)
   assert.ok(h.view().atLatest)
   assert.equal(h.elements.historyDate.value,h.elements.historyDate.max)
   assert.equal(h.elements.historyYears.textContent,'5년 전체')
 }
})
