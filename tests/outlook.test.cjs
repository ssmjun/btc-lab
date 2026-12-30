'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { read } = require('../outlook')
const { native } = require('../indicators')

function history(direction, frame=15, count=320, type='sma') {
  const raw = Array.from({length:count}, (_,i)=>{
    const close = 500 + direction * i
    return { time:i*frame*60000,open:close-direction,close,high:close+2,low:close-2,volume:10,buy:5 }
  })
  return native(raw,frame,{type})
}
const set = (a, changes) => a.slice(0,-1).concat({...a.at(-1), ...changes})
const text = o=>Object.values(o).join(' ')

test('Rolling averages in either mode recognize both trends and use the next frame close', () => {
  for (const type of ['sma','ema']) {
    const a = history(1,15,320,type), z = history(-1,15,320,type)
    const up = read({15:a},15,type), down = read({15:z},15,type)
    assert.equal(up.bias,'up')
    assert.equal(down.bias,'down')
    assert.match(up.why,/정배열/)
    assert.match(down.why,/역배열/)
    assert.match(up.confirm,/다음 15분봉이 820 위에서 마감/)
    assert.match(down.confirm,/다음 15분봉이 180 아래에서 마감/)
    assert.match(up.invalidate,/이하로 마감/)
    assert.match(down.invalidate,/이상으로 마감/)
    assert.doesNotMatch(text(up)+text(down),/매도하|매수하|진입|승률|확률|NaN|null|undefined/)
  }
})

test('Crossing a 20-period average by close differs from a wick, and 60/120/240 crosses are explicit', () => {
  for (const type of ['sma','ema']) {
    const raw = history(0,15,320,type)
    const wick = read({15:raw},15,type)
    assert.equal(wick.bias,'neutral')
    const upper = native(set(raw,{close:501}),15,{type})
    const lower = native(set(raw,{close:499}),15,{type})
    assert.ok(read({15:upper},15,type).why.includes(type.toUpperCase()+' 20 위로'))
    assert.ok(read({15:lower},15,type).why.includes(type.toUpperCase()+' 20 아래로'))
  }
  for (const n of [60,120,240]) {
    const a = history(1)
    const root = set(a,{['ma'+n]:820})
    const o = read({15:root},15)
    assert.ok(o.why.includes('SMA '+n+' 아래로'))
    assert.match(o.counter,/60선|120선|240선|20봉/)
  }
})

test('Breakout invalidation stays at the prior boundary, weak volume and opposing flow are reported', () => {
  const a = history(1)
  const up = read({15:set(a,{close:825,high:826,relativeVolume:0.4})},15)
  assert.match(up.title,/고점 돌파/)
  assert.match(up.counter,/0.40배/)
  assert.match(up.confirm,/826 위/)
  assert.match(up.invalidate,/820 이하/)
  const down = read({15:set(history(-1),{close:170,low:169,buyPct:80})},15)
  assert.match(down.title,/저점 이탈/)
  assert.match(down.counter,/매도호가에 바로 산.*80.0%/)
  assert.match(down.invalidate,/180 이상/)
})

test('Reject unconfirmed, future and stale higher bars without erasing a valid local reading', () => {
  const a = history(1)
  const upper = history(-1,60,80)
  const o = read({15:a},15)
  const conflict = read({15:a,60:upper},15)
  assert.equal(conflict.bias,'up')
  assert.match(conflict.counter,/1시간봉/)
  assert.deepEqual(read({15:a,60:upper.slice(0,-1)},15),o)
  assert.deepEqual(read({15:a,60:history(-1,60,120)},15),conflict)
  assert.deepEqual(read({15:a,60:set(upper,{closed:false})},15),o)
  const liveLower = a.concat({...a.at(-1), close:400, closeTime:a.at(-1).closeTime+900000, closed:false})
  assert.deepEqual(read({15:liveLower},15),o)
})

test('Divergence evidence does not override the contrary trend or leak before confirmation', () => {
  const a = history(1), o = read({15:a},15)
  const divergence = {kind:'bearish',to:{price:820},age:0,confirmedAt:a.at(-1).closeTime}
  const now = read({15:set(a,{divergence})},15)
  assert.equal(now.bias,'up')
  assert.match(now.counter,/RSI/)
  const later = {...divergence,confirmedAt:divergence.confirmedAt+1}
  assert.deepEqual(read({15:set(a,{divergence:later})},15),o)
  assert.deepEqual(read({15:set(a,{divergence:{...divergence,age:11}})},15),o)
})

test('Uninitialized and flat markets remain neutral without imaginary prices', () => {
  for (const view of [{},{15:[]},{15:history(1,15,22)}]) {
    const o=read(view,15)
    assert.equal(o.bias,'neutral')
    assert.match(o.title,/부족/)
    assert.doesNotMatch(text(o),/undefined|NaN|null/)
  }
  const flat = read({15:history(0)},15)
  assert.equal(flat.bias,'neutral')
  assert.match(flat.confirm,/502 위/)
  assert.match(flat.invalidate,/498 아래/)
})

test('Daily context compares the last closed Monday week and ignores the unfinished or stale week',()=>{
  const monday=Date.UTC(2026,11,28), day=86400000
  function sample(minutes,end,dir){
    const step=minutes*60000
    return native(Array.from({length:320},(_,i)=>{
      const close=1000+dir*i
      return {time:end-(320-i)*step,open:close-dir,high:close+2,low:close-2,close,volume:10}
    }),minutes)
  }
  const daily=sample(1440,monday+4*day,1), weekly=sample(10080,monday,-1)
  const view={1440:daily,10080:weekly}
  const d=read(view,1440),w=read(view,10080)
  assert.match(d.title,/주봉 하락세 속 일봉 반등/)
  assert.match(d.counter,/주봉/)
  assert.match(d.confirm,/다음 일봉이/)
  assert.match(w.invalidate,/다음 주봉이/)
  assert.equal(w.bias,'down')
  const local=read({1440:daily},1440)
  assert.deepEqual(read({...view,10080:weekly.slice(0,-1)},1440),local)
  assert.deepEqual(read({...view,10080:set(weekly,{closed:false})},1440),local)
  assert.deepEqual(read({...view,10080:weekly.concat({...weekly.at(-1),closeTime:monday+7*day,close:1500})},1440),d)
  assert.doesNotMatch(text(d)+text(w),/매수하|진입|승률|확률|NaN|null|undefined/)
})
