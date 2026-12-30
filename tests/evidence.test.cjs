'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { read } = require('../evidence')
const { native } = require('../indicators')
const { merge } = require('../stream')
require('../observation')

const frames = [15, 60, 240]
const width = m => m * 60000
const anchor = Date.UTC(2026, 11, 30, 0, 45)
const from = anchor - width(60)
const grid = fn => Object.fromEntries(frames.map(m => [m, fn(m)]))
const factor = (out, id) => out.factors.find(f => f.id === id)
const points = (out, id) => factor(out,id).points
const oi = {oi:[[from,1000],[anchor,1020]],funding:[]}

// Use the native schema and valid timestamps. Override independent fields on
// the last sample to probe each contribution without changing all other inputs.
function market(d=1) {
  return grid(m => {
    const step = width(m), end = anchor - anchor%step
    const bars = native(Array.from({length:260},(_,i)=>{
      const close = 1000 + d*(i-259)*0.5
      return {time:end-(260-i)*step,open:close-d*0.5,high:close+1,low:close-1,
        close,volume:100,buy:50}
    }),m)
    Object.assign(bars.at(-1),{
      open:1000-d,high:1001,low:999,bodyRatio:0.5,atr:2,
      ma20:1000-d,ma60:1000-3*d,ma120:1000-6*d,ma240:1000-9*d,
      gap20:100*(1000/(1000-d)-1),vwap:1000-d,rsi:50+10*d,
      relativeVolume:1,priorLow:990,priorHigh:1010,divergence:null
    })
    return bars
  })
}

function divergence(b,m,d) {
  const t = b.closeTime, step = width(m)
  return {kind:d>0?'bullish':'bearish',confirmedAt:t,age:0,
    from:{time:t-9*step,closeTime:t-8*step,price:1000-6*d,rsi:50-20*d},
    to:{time:t-3*step,closeTime:t-2*step,price:1000-8*d,rsi:50-10*d}}
}
function alignedVolume(b,d,relativeVolume=2) {
  Object.assign(b,{open:1000-1.5*d,high:1002,low:998,bodyRatio:0.375,
    volume:100*relativeVolume,buy:50*relativeVolume,buyPct:50,relativeVolume})
}
function setFills(bars,d) {
  for (const b of bars.slice(-4)) {
    b.buyPct=50+20*d
    b.buy=b.volume*b.buyPct/100
  }
}
function verify(out) {
  assert.equal(out.ready,true)
  assert.ok([-1,0,1].includes(out.dir))
  assert.ok(Number.isFinite(out.score))
  assert.equal(out.rows.length,3)
  assert.deepEqual(out.factors.map(f=>f.id).sort(),['divergence','flow','gap','structure','trend','volume'])
  for (const f of out.factors) {
    assert.ok(Number.isFinite(f.points),f.id)
    assert.ok(f.detail?.trim(),f.id)
    assert.doesNotMatch(f.detail,/NaN|Infinity|undefined|null|매수 주도|매도 주도|매수 우위|매도 우위/)
    if (f.available===false) assert.equal(f.points,0,f.id)
  }
}

test('Real BTC/ETH native data yields the same evidence in replay, across chart choices and without future candles or flow',()=>{
  const {bars} = merge(OBSERVATION)
  for (const [s,digits] of [['BTCUSDT',1],['ETHUSDT',2]]) for (const type of ['sma','ema']) {
    const view = grid(m=>native(bars[s][m],m,{type}))
    const at = view[15].at(-1).closeTime - width(240) - width(15)
    const history = grid(m=>view[m].filter(b=>b.closeTime<=at))
    const raw = OBSERVATION.flows[s]
    const flow = Object.fromEntries(['oi','funding'].map(k=>[k,(raw[k]||[]).filter(([t])=>t<=at)]))
    const opts = {anchor:at,digits,type,flow}
    const expected = read(history,opts)
    verify(expected)
    const extra = {oi:[...flow.oi,[at+width(15),9999999]],funding:[...flow.funding,[at+1,0.08]]}
    for (const minutes of frames) {
      assert.deepEqual(read(view,{...opts,flow:extra,minutes}),expected)
    }
    for (const m of frames) Object.assign(view[m].at(-1),{close:10,volume:1e10,confirmed:false})
    assert.deepEqual(read(view,{...opts,flow:extra}),expected)
  }
})

test('Missing, stale or unfinished bars at the expected boundary postpone the combined verdict',()=>{
  const view=market()
  for (const m of frames) {
    const bars = view[m], prev=bars.slice(0,-1)
    for (const broken of [prev, ...['confirmed','closed','isClosed'].map(k=>prev.concat({...bars.at(-1),[k]:false}))]) {
      assert.equal(read({...view,[m]:broken},{anchor}).ready,false)
    }
  }
})

test('Only active RSI divergences confirmed at each frame’s own close can contribute',()=>{
  const view=market()
  const score=()=>points(read(view,{anchor}),'divergence')
  assert.equal(score(),0)
  for (const d of [-1,1]) {
    for (const m of frames) {
      const b=view[m].at(-1)
      b.divergence=divergence(b,m,d)
    }
    assert.ok(d*score()>0)
    for (const patch of [{age:11},{age:-1},{confirmedAt:anchor+1},{to:null}]) {
      for (const m of frames) {
        const b=view[m].at(-1)
        b.divergence={...divergence(b,m,d),...patch}
      }
      assert.equal(score(),0)
    }
  }
  const hourly=view[60].at(-1)
  hourly.divergence={...divergence(hourly,60,1),confirmedAt:anchor}
  assert.equal(score(),0)
})

test('A wick through a confirmed divergence pivot does not invalidate it until a close breaks the pivot',()=>{
  for(const d of [-1,1]) {
    const view=market(d)
    for(const m of frames) {
      const b=view[m].at(-1)
      b.divergence=divergence(b,m,d)
      if(d>0)b.low=b.divergence.to.price-2
      else b.high=b.divergence.to.price+2
    }
    assert.ok(d*points(read(view,{anchor}),'divergence')>0)
    for(const m of frames) {
      const b=view[m].at(-1)
      b.close=b.divergence.to.price-d
    }
    assert.equal(points(read(view,{anchor}),'divergence'),0)
  }
})

test('A range break and a conflicting VWAP keep their correct sides in the structure explanation',()=>{
  for(const d of [-1,1]) {
    const view=market(d)
    for(const m of frames) {
      const b=view[m].at(-1)
      if(d>0)b.priorHigh=b.close-0.25
      else b.priorLow=b.close+0.25
      b.vwap=b.close+d
    }
    const f=factor(read(view,{anchor}),'structure')
    assert.match(f.detail,d>0?/고점 돌파.*VWAP 아래/:/저점 이탈.*VWAP 위/)
    assert.doesNotMatch(f.summary+' '+f.reason,d>0?/VWAP 위/:/VWAP 아래/)
    assert.match(f.summary,d>0?/고점 돌파/:/저점 이탈/)
  }
})

test('Relative volume supports the body direction, and a large ATR gap tempers the same direction',()=>{
  for(const d of [-1,1]) {
    const view=market(d)
    for (const m of frames) alignedVolume(view[m].at(-1),d,0.55)
    const quiet=read(view,{anchor})
    for (const m of frames) alignedVolume(view[m].at(-1),d,2)
    const active=read(view,{anchor})
    assert.ok(d*points(active,'volume')>0)
    assert.ok(d*(points(active,'volume')-points(quiet,'volume'))>0)
    for (const m of frames) view[m].at(-1).atr=0.4
    const stretched=read(view,{anchor})
    assert.ok(d*(points(active,'gap')-points(stretched,'gap'))>0)
    assert.equal(points(active,'trend'),points(stretched,'trend'))
    for (const m of frames) {
      const b=view[m].at(-1)
      b.open=b.close
      b.bodyRatio=0
    }
    assert.equal(points(read(view,{anchor}),'volume'),0)
  }
})

test('Flow uses size over the same hour as price and OI, never a future snapshot or an average of percentages',()=>{
  for(const d of [-1,1]) {
    const view=market(d)
    setFills(view[15],d)
    const matching=read(view,{anchor,flow:oi})
    assert.ok(d*points(matching,'flow')>0)
    const stale={oi:[[from,1000],[anchor-width(15),1020],[anchor+width(15),1000]],
      currentOi:{time:anchor,value:1020},funding:[]}
    const noOi=read(view,{anchor})
    assert.deepEqual(factor(read(view,{anchor,flow:stale}),'flow'),factor(noOi,'flow'))
    assert.ok(d*(points(matching,'flow')-points(noOi,'flow'))>0)
    // Three small bars agree with price, but one large bar overwhelms them.
    const large=view[15].at(-2)
    Object.assign(large,{volume:3000,buyPct:50-45*d})
    large.buy=large.volume*large.buyPct/100
    const opposite=read(view,{anchor,flow:oi})
    assert.ok(d*(points(matching,'flow')-points(opposite,'flow'))>0)
    for (const b of view[15].slice(-4)) Object.assign(b,{buy:null,buyPct:null})
    const absent=read(view,{anchor})
    assert.equal(factor(absent,'flow').available,false)
    assert.equal(points(absent,'flow'),0)
  }
})

test('Identical MA20 sides and slopes can produce different decisions when the other evidence changes',()=>{
  const result=d=>{
    const view=market(1)
    for (const m of frames) {
      const b=view[m].at(-1)
      alignedVolume(b,d)
      b.divergence=divergence(b,m,d)
      b.atr=d>0?2:0.4
      b.vwap=b.close-d
      b.rsi=50+10*d
      if(d>0)b.priorHigh=999.5
      else b.priorLow=1000.5
    }
    view[15].at(-5).close=1000-2*d
    setFills(view[15],d)
    return read(view,{anchor,flow:oi})
  }
  const up=result(1),counter=result(-1)
  verify(up)
  verify(counter)
  assert.equal(up.dir,1)
  assert.ok(up.score>counter.score)
  assert.notEqual(up.dir,counter.dir)
  assert.notEqual(up.title,counter.title)
})

test('Price-only scenarios cover every region without altering the confirmed inputs or opinion',()=>{
  const {preview}=require('../evidence')
  const {bars}=merge(OBSERVATION)
  let changes=0
  for(const [symbol,digits] of [['BTCUSDT',1],['ETHUSDT',2]])for(const type of ['sma','ema']){
    const history=grid(m=>native(bars[symbol][m],m,{type}))
    for(let n=0;n<120;n++){
      const anchor=history[15].at(-1-n).closeTime
      const state=read(history,{type,digits,anchor,flow:OBSERVATION.flows[symbol]})
      assert.ok(state.ready)
      if(state.fixedScenario)assert.match(state.fixedScenario.title,/^(관망|상승 우세|하락 우세)$/)
      const copy=structuredClone(state),tick=10**(-digits)
      const prices=state.rows.filter(r=>r.next===anchor+width(15))
        .flatMap(r=>[r.pivot,r.high,r.low,r.vwap].filter(Number.isFinite))
        .flatMap(p=>[-2,-1,0,1,2].map(d=>Number((p+d*tick).toFixed(digits))))
      assert.equal(preview(state,NaN),null)
      for(const p of prices) {
        const projected=preview(state,p)
        const expected=state.switches.find(l=>l.op==='lte'?p<=l.value:p>=l.value)
        assert.equal(projected.dir,expected?.dir??state.fixedScenario?.dir??0)
        assert.equal(projected.when,anchor+width(15))
      }
      for(const l of state.switches){
        const prev=Number((l.value+(l.op==='lte'?tick:-tick)).toFixed(digits))
        assert.equal(preview(state,l.value).dir,l.dir)
        assert.notEqual(preview(state,prev).dir,l.dir)
        changes++
      }
      assert.deepEqual(state,copy)
    }
  }
  assert(changes>0)
})
