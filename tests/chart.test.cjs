'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const source = fs.readFileSync(require.resolve('../indicator-chart.js'),'utf8')
const STEP = 900000
const ma = ['ma20','ma60','ma120','ma240']
const visible = new Set([...ma, 'volume', 'range', 'vwap', 'rsi', 'divergence'])
const bar = i => ({
  time:i*STEP, closeTime:(i+1)*STEP, open:100, high:105, low:95, close:101,
  volume:345, ma20:99, ma60:100, ma120:101, ma240:102, type:'sma', rsi:40+i,
  vwap:102, priorLow:94, priorHigh:107
})
const data = () => Array.from({length:24},(_,i)=>bar(i))
function harness(width = 740, height = 480) {
  const handlers = {}, labels = [], lines = [], jumps = [], tip = {style:{}}
  const ctx = {
    setTransform(){}, clearRect(){labels.length=lines.length=0}, setLineDash(){},
    fillText(text,x,y) {labels.push({text,x,y})},
    measureText(text) {return {width:text.length*7}},
    fillRect(){}, beginPath(){this.path=[]},
    moveTo(x,y){this.path.push([x,y])}, lineTo(x,y){this.path.push([x,y])},
    stroke(){lines.push({color:this.strokeStyle,width:this.lineWidth,path:this.path})}
  }
  const canvas = {clientWidth:width,clientHeight:height,getContext:()=>ctx,
    addEventListener(type,cb){handlers[type]=cb}}
  const chart = vm.runInNewContext(source+'\n;IndicatorChart', {
    window:{devicePixelRatio:1,addEventListener(){}},
    document:{querySelector:s=>s.includes('canvas')?canvas:tip},
    requestAnimationFrame:fn=>{fn()}
  })
  const show = (bars,opts={}) => chart.show({bars,span:24,minutes:15,price:x=>x.toFixed(2),
    visible,jump:i=>jumps.push(i), ...opts})
  function point(x) {
    const e={offsetX:x,offsetY:90,detail:1}
    handlers.pointermove(e)
    handlers.click(e)
  }
  return {show,labels,lines,point,tip,jumps,has:s=>labels.some(l=>l.text===s)}
}

test('MA and RSI stop at the last confirmed candle while a separate live quote is shown',()=>{
  const h=harness(), bars=data(), live=bar(24)
  live.close=104
  live.rsi=98
  live.ma20=2e7
  h.show(bars,{live})
  assert.ok(h.has('진행')&&h.has('종가')&&h.has('104.00')&&h.has('101.00'))
  for (const t of ['70','50','30','RSI 14','63.0'])assert.ok(h.has(t))
  for(const color of ['#ffb752','#72a8ff','#be98fc','#f472b6','#d2b1ff','#5bd7e9']) {
    const layer = h.lines.find(l=>l.color===color)
    assert.equal(layer.path.length,bars.length)
    assert.ok(layer.path.every(([x,y])=>x>0&&x<740&&y>0&&y<480))
  }
  const maLine=h.lines.find(l=>l.color==='#ffb752').path
  const lastX=maLine.at(-1)[0], liveX=lastX+lastX-maLine.at(-2)[0]
  h.point(liveX)
  assert.equal(h.jumps.length,0)
  assert.match(h.tip.textContent,/진행 중/)
  assert.doesNotMatch(h.tip.textContent,/RSI|MA20/)
  h.point(lastX)
  assert.deepEqual(h.jumps,[23])
  assert.match(h.tip.textContent,/RSI 14/)
  assert.equal(bars.length,24)
})

test('Stale, missing or malformed live data never extends the series',()=>{
  const h=harness()
  for(const live of [bar(23),bar(25),{...bar(24),closeTime:29*STEP},{...bar(24),low:999},{...bar(24),volume:NaN},null]){
    h.show(data(),{live})
    assert.ok(!h.has('진행')&&h.has('종가'))
  }
})

test('Regular divergence appears once upon confirmation on both panels, with a timestamp in the tooltip',()=>{
  for(const [kind,label,color] of [['bullish','상승 다이버전스','#34d3ae'],['bearish','하락 다이버전스','#ff7082']]){
    const h=harness(), bars=data()
    const endpoint=i=>({time:bars[i].time,price:kind==='bullish'?bars[i].low:bars[i].high,rsi:bars[i].rsi})
    const d={kind,label,from:endpoint(7),to:endpoint(18),confirmedAt:bars[20].closeTime,age:0}
    bars[20].divergence=d
    bars[21].divergence={...d,age:1}
    const marks=()=>h.lines.filter(l=>l.color===color&&l.width===2.1)
    h.show(bars.slice(0,20))
    assert.equal(marks().length,0)
    h.show(bars)
    assert.equal(marks().length,2)
    assert.ok(h.has(label))
    h.point(marks()[0].path[1][0])
    assert.match(h.tip.textContent,/다이버전스.*확정/)
    h.show(bars,{visible:new Set(['divergence'])})
    assert.equal(marks().length,1)
    assert.ok(!h.has('RSI 14'))
    h.show(bars,{visible:new Set(['rsi'])})
    assert.equal(marks().length,0)
    assert.ok(!h.has(label))
    bars[20].divergence={...d,confirmedAt:bars[23].closeTime}
    h.show(bars)
    assert.equal(marks().length,0)
  }
})

test('Coincident reference labels remain apart on narrow and wide screens',()=>{
  for(const [width,height] of [[270,265],[350,380],[800,480],[1450,640]]){
    const h=harness(width,height), bars=data()
    bars.at(-1).priorHigh=bars.at(-1).priorLow=101
    h.show(bars,{live:bar(24)})
    const tags=h.labels.filter(l=>['진행','종가','상단','하단'].includes(l.text)).sort((a,b)=>a.y-b.y)
    assert.equal(tags.length,4)
    assert.ok(tags.every((l,i)=>!i || l.y-tags[i-1].y>=24))
    assert.ok(h.labels.every(l=>l.x>=0&&l.x<=width&&l.y>=0&&l.y<=height))
    h.show([])
    assert.ok(h.has('마감 봉을 기다리고 있습니다'))
  }
})

test('A separate provisional line follows the live bar, without revising the confirmed path',()=>{
  const h=harness(), bars=data(), live=bar(24)
  const projected={close:live.close,rsi:64.77,ma20:102,vwap:101}
  h.show(bars,{live,projected})
  assert.ok(h.has('진행 RSI')&&h.has('64.77'))
  const lines=h.lines.filter(l=>l.color==='#ffb752')
  assert.deepEqual(lines.map(l=>l.path.length),[bars.length,2])
  h.point(lines[1].path.at(-1)[0])
  assert.match(h.tip.textContent,/진행 RSI 14 +64.77/)
  assert.equal(bars.at(-1).rsi,63)
  h.show(bars,{live,projected:{...projected,close:live.close+1}})
  assert.ok(h.has('63.0')&&!h.has('진행 RSI'))
})
