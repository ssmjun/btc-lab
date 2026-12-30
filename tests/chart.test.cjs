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
  const captured = new Set(), positions = []
  const ctx = {
    setTransform(){}, clearRect(){labels.length=lines.length=0}, setLineDash(){},
    fillText(text,x,y) {labels.push({text,x,y})},
    measureText(text) {return {width:text.length*7}},
    fillRect(){}, beginPath(){this.path=[]},
    moveTo(x,y){this.path.push([x,y])}, lineTo(x,y){this.path.push([x,y])},
    stroke(){lines.push({color:this.strokeStyle,width:this.lineWidth,path:this.path})}
  }
  const canvas = {clientWidth:width,clientHeight:height,getContext:()=>ctx,
    setPointerCapture:id=>captured.add(id), hasPointerCapture:id=>captured.has(id),
    releasePointerCapture:id=>captured.delete(id),
    addEventListener(type,cb){handlers[type]=cb}}
  const chart = vm.runInNewContext(source+'\n;IndicatorChart', {
    window:{devicePixelRatio:1,addEventListener(){}},
    document:{querySelector:s=>s.includes('canvas')?canvas:tip},
    requestAnimationFrame:fn=>{fn()}
  })
  const show = (bars,opts={}) => chart.show({bars,span:24,minutes:15,price:x=>x.toFixed(2),
    visible,jump:i=>jumps.push(i),onViewport:v=>positions.push(v), ...opts})
  function point(x) {
    const e={offsetX:x,offsetY:90,detail:1}
    handlers.pointermove(e)
    handlers.click(e)
  }
  function emit(type, x, extra = {}) {
    let prevented = false
    handlers[type]({button:0, pointerId:1, pointerType:'mouse', offsetX:x, offsetY:90,
      detail:1, preventDefault:()=>{prevented=true}, ...extra})
    return prevented
  }
  return {show,labels,lines,point,tip,jumps,emit,chart,captured,
    window:()=>positions.at(-1),has:s=>labels.some(l=>l.text===s)}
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

const history = () => Array.from({length:180}, (_,i) => ({...bar(i), rsi:50}))
const linePath = h => h.lines.find(l=>l.color==='#ffb752').path
const approx = (a,b) => assert.ok(Math.abs(a-b)<0.0001, a+' vs '+b)

test('Mouse panning is sub-candle smooth, clamps both ends and never jumps replay on release',()=>{
  const h=harness(), bars=history()
  h.show(bars)
  const initial=h.window(), first=linePath(h)[0][0]
  assert.equal(initial.atLatest,true)
  h.emit('pointerdown',200)
  assert.ok(h.captured.has(1))
  h.emit('pointermove',206.5)
  approx(linePath(h)[0][0]-first,6.5)
  h.emit('pointermove',369)
  assert.ok(h.window().to<bars.at(-1).closeTime)
  assert.ok(h.window().canPanRight)
  h.emit('pointermove',5000)
  assert.equal(h.window().from,bars[0].closeTime)
  assert.equal(h.window().canPanLeft,false)
  h.emit('pointermove',4900)
  assert.ok(h.window().canPanLeft,'reversing at a boundary should move immediately')
  h.emit('pointerup',4900)
  h.emit('click',4900)
  assert.equal(h.captured.size,0)
  assert.deepEqual(h.jumps,[])
  const {from}=h.window(), x=linePath(h)[2][0]
  h.emit('pointerdown',x)
  h.emit('pointerup',x)
  h.emit('click',x)
  assert.deepEqual(h.jumps,[from/STEP+1])
  h.emit('pointerdown',300)
  h.emit('pointermove',-5000)
  h.emit('pointercancel',-5000)
  assert.equal(h.captured.size,0)
  assert.deepEqual(h.window(),initial)
})

test('Wheel zoom keeps the candle under the cursor fixed, horizontal wheel pans, and latest preserves magnification',()=>{
  const h=harness(), bars=history()
  h.show(bars,{span:96,live:bar(180),jump:null})
  const cursor=linePath(h)[35][0]
  h.point(cursor)
  const barAtCursor=h.tip.textContent
  assert.ok(h.emit('wheel',cursor,{deltaY:-95}))
  assert.ok(h.window().span<96)
  h.point(cursor)
  assert.equal(h.tip.textContent,barAtCursor)
  const index=(bars.length-96)+35-(h.window().from/STEP-1)
  approx(linePath(h)[index][0],cursor)
  const zoomed=h.window()
  assert.ok(h.emit('wheel',cursor,{deltaX:-100,deltaY:3}))
  assert.ok(h.window().from<zoomed.from)
  assert.equal(h.window().span,zoomed.span)
  h.chart.latest()
  assert.equal(h.window().atLatest,true)
  assert.equal(h.window().span,zoomed.span)
  assert.ok(h.has('진행'))
  h.emit('wheel',cursor,{deltaY:3,deltaMode:1})
  assert.ok(h.window().span>zoomed.span)
  h.emit('dblclick',cursor)
  assert.equal(h.window().span,96)
  assert.equal(h.window().atLatest,true)
})

test('Pinned history survives live ticks, candle close and rolling history without future levels',()=>{
  const h=harness(), bars=history(), guides=[{name:'당일 시가',value:115,day:true,color:'#cde'}]
  const opts={key:'BTC',live:bar(180),guides,span:48}
  h.show(bars,opts)
  assert.ok(h.has('당일 시가')&&h.has('진행'))
  h.chart.pan(-1)
  assert.ok(!h.has('당일 시가')&&!h.has('진행'))
  const window=h.window()
  const xs=linePath(h).map(p=>p[0])
  h.show(bars,{...opts,live:{...bar(180),close:104}})
  assert.deepEqual(h.window(),window)
  h.show([...bars,bar(180)],{...opts,live:bar(181)})
  assert.deepEqual(h.window(),window)
  h.show([...bars.slice(1),bar(180)],{...opts,live:bar(181)})
  assert.deepEqual(h.window(),window)
  assert.deepEqual(linePath(h).map(p=>p[0]),xs)
  h.show(bars,{...opts,key:'ETH'})
  assert.ok(h.window().atLatest&&h.has('당일 시가')&&h.has('진행'))
  h.chart.pan(-1)
  h.show(bars.slice(0,30),{...opts,key:'ETH/30'})
  assert.equal(h.window().to,30*STEP)
  assert.ok(h.window().atLatest&&!h.has('진행'))
})

test('Pinch zoom handles two contacts and a continuing one-finger swipe without activating a replay tap',()=>{
  const h=harness(390,390), bars=history()
  h.show(bars,{span:48})
  const touch=(kind,x,id)=>h.emit('pointer'+kind,x,{pointerId:id,pointerType:'touch'})
  touch('down',90,1);touch('down',190,2)
  touch('move',250,2)
  assert.equal(h.window().span,30)
  touch('up',250,2)
  const {from}=h.window()
  touch('move',160,1)
  assert.ok(h.window().from<from)
  touch('up',160,1)
  h.emit('click',160)
  assert.equal(h.captured.size,0)
  assert.deepEqual(h.jumps,[])
  touch('down',80,1);touch('down',280,2);touch('move',180,2)
  assert.equal(h.window().span,60)
  touch('cancel',180,2);touch('cancel',80,1)
  assert.equal(h.captured.size,0)
})

test('Keyboard and toolbar can reach both bounds, zoom to full history and reset',()=>{
  const h=harness(), bars=history()
  h.show(bars)
  const key=(key,opts)=>h.emit('keydown',0,{key,...opts})
  assert.equal(key('+',{ctrlKey:true}),false)
  assert.ok(key('ArrowLeft')&&!h.window().atLatest)
  assert.ok(key('ArrowRight')&&h.window().atLatest)
  assert.ok(key('Home')&&!h.window().canPanLeft)
  assert.ok(key('End')&&h.window().atLatest)
  assert.ok(key('+')&&h.window().span<24)
  for(let i=0;i<20;i++)h.chart.zoom(1)
  assert.equal(h.window().span,8)
  assert.equal(h.window().canZoomIn,false)
  assert.ok(key('-')&&h.window().span>8)
  for(let i=0;i<20;i++)h.chart.zoom(-1)
  assert.equal(h.window().span,bars.length)
  assert.equal(h.window().canZoomOut,false)
  assert.ok(key('0')&&h.window().span===24)
  assert.deepEqual(h.jumps,[])
})

test('A quarter-hour evidence refresh updates the panned chart label but never its time window',()=>{
  const h=harness(),bars=history()
  const t=bars.at(-1).closeTime
  h.show(bars,{key:'BTC',asOf:t})
  h.chart.pan(-1)
  const frozen=h.window()
  assert.equal(frozen.asOf,t)
  assert.equal(frozen.atLatest,false)
  for(const later of [bars,bars.concat(bar(180))]){
    h.show(later,{key:'BTC',asOf:t+STEP})
    assert.equal(h.window().asOf,t+STEP)
    assert.equal(h.window().from,frozen.from)
    assert.equal(h.window().to,frozen.to)
    assert.equal(h.window().atLatest,false)
  }
})

test('compressed history omits wide divergence tags while keeping confirmation details available',()=>{
 const h=harness(),bars=Array.from({length:1800},(_,i)=>({...bar(i),rsi:50}))
 const from=bars[780],to=bars[800]
 bars[802].divergence={kind:'bullish',label:'상승 다이버전스',from:{time:from.time,price:95,rsi:40},
   to:{time:to.time,price:94,rsi:48},confirmedAt:bars[802].closeTime,age:0}
 h.show(bars,{span:1800})
 assert.ok(!h.has('상승 다이버전스'))
 assert.equal(h.lines.filter(l=>l.width===2.1).length,0)
 h.show(bars,{span:100,seek:{time:bars[750].time,width:100}})
 assert.ok(h.has('상승 다이버전스'))
})
