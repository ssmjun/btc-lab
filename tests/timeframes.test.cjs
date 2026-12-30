'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const { read } = require('../timeframes')
const { native } = require('../indicators')
const { merge } = require('../stream')
require('../observation')

const frames = [15, 60, 240]
const width = m => m * 60000
const boundary = (at, m) => at - at % width(m)
const anchor = Date.UTC(2026, 11, 30, 0, 15)
const candle = (time, close) => ({time, open:close, high:close, low:close, close, volume:10})
const grid = fn => Object.fromEntries(frames.map((m,i) => [m, fn(m,i)]))
const side = b => Math.abs(b.close - b.ma20) < 1e-8 ? 0 : Math.sign(b.close - b.ma20)
const agreement = (hour, major) => hour === major ? hour : 0

// The last observation moves the retained 19-close average by exactly one unit.
function scenario(directions, at=anchor) {
  return grid((m,k) => native(Array.from({length:32}, (_,i) =>
    candle(boundary(at,m) - (32-i)*width(m), 100 + (i===31 ? directions[k]*19 : 0))
  ), m))
}

function nextBar(history, m, close, type) {
  return native([...history, candle(history.at(-1).closeTime, close)], m, {type}).at(-1)
}

test('Only 1h and 4h agreement sets the bias. The 15m reading describes timing', () => {
  for (const h of [-1,0,1]) for (const b of [-1,0,1]) for (const s of [-1,0,1]) {
    const data = read(scenario([s,h,b]))
    assert.ok(data.ready)
    assert.equal(data.core, agreement(h,b))
    assert.deepEqual(data.rows.map(r => r.dir), [s,h,b])
    assert.deepEqual(data.rows.map(r => r.slope), [s,h,b])
    assert.deepEqual(data.levels.map(l => l.when), frames.map(m => boundary(anchor,m)+width(m)))
    assert.equal(data.same, false)
    assert.doesNotMatch(JSON.stringify(data), /NaN|undefined|Infinity/)
  }
})

test('Touching the next hourly average cancels agreement. Creating agreement needs a strict crossing', () => {
  for (const d of [-1,1]) for (const digits of [1,2]) {
    const step = 1 / 10**digits
    const view = scenario([-d,d,d])
    const [timing, cancel, major] = read(view,{digits}).levels
    assert.equal(cancel.value, 100+d)
    assert.equal(cancel.op, d>0 ? 'lte' : 'gte')
    assert.equal(side(nextBar(view[60],60,cancel.value,'sma')), 0)
    assert.equal(side(nextBar(view[60],60,cancel.value+d*step,'sma')), d)
    assert.equal(major.value, 100+d-d*step)
    assert.equal(timing.value, 100-d+d*step)
    const mixed = scenario([d,-d,d])
    const confirm = read(mixed,{digits}).levels[1]
    assert.equal(confirm.op, d>0 ? 'gte' : 'lte')
    assert.equal(confirm.value, 100-d+d*step)
    assert.equal(side(nextBar(mixed[60],60,confirm.value,'sma')), d)
    assert.equal(side(nextBar(mixed[60],60,confirm.value-d*step,'sma')), 0)
  }
})

test('At a shared close both higher periods must cross, with a neutral band including equality', () => {
  const at = boundary(anchor,240)-width(15)
  for (const dirs of [[1,1,-1],[-1,-1,1],[0,0,0]]) {
    const view = scenario(dirs,at)
    const result = read(view,{anchor:at,digits:2})
    const [,up,down] = result.levels
    assert.ok(result.same && up.both && down.both)
    assert.equal(up.when, down.when)
    assert.equal(up.when, at+width(15))
    assert.equal(up.value, 100+Math.max(dirs[1],dirs[2])+0.01)
    assert.equal(down.value, 100+Math.min(dirs[1],dirs[2])-0.01)
    for (const [price,expected] of [[up.value,1],[up.value-0.01,0],[100,0],[down.value+0.01,0],[down.value,-1]]) {
      const closed = grid(m => [...view[m], nextBar(view[m],m,price,'sma')])
      assert.equal(read(closed,{digits:2}).core,expected)
    }
  }
})

test('EMA close to a valid price increment still requires an actual change of side', () => {
  for (const d of [-1,1]) {
    const view = grid(m => native(Array.from({length:166}, (_,i) =>
      candle(boundary(anchor,m)-(166-i)*width(m), i===20 ? 100+d : 100)
    ),m,{type:'ema'}))
    const result = read(view,{type:'ema',digits:1})
    assert.equal(result.core,-d)
    assert.equal(side(nextBar(view[60],60,100,'ema')), -d)
    assert.equal(result.levels[1].value,100+d*0.1)
  }
})

test('An explicit replay anchor excludes all later closes, partial bars and live quote changes', () => {
  const view = scenario([1,-1,-1])
  const expected = read(view,{anchor})
  const later = grid(m => {
    const end = view[m].at(-1).closeTime
    return view[m].concat([1,2,3].map(n => ({
      ...view[m].at(-1), closeTime:end+width(m)*n, time:end+width(m)*(n-1),
      close:10000*n, ma20:20, confirmed:n<3
    })))
  })
  assert.deepEqual(read(later,{anchor}),expected)
  for (const m of frames) later[m].at(-1).close = 1
  assert.deepEqual(read(later,{anchor}),expected)
})

test('Partial, missing, stale or inconsistent samples leave no trade levels', () => {
  const view = scenario([1,1,1])
  const wait = (bad, opts={anchor}) => {
    const result = read(bad, opts)
    assert.equal(result.ready,false)
    assert.deepEqual(result.levels,[])
  }
  wait(null)
  for (const opt of [{anchor:anchor+1},{anchor:0},{digits:0},{type:'other'},{type:'ema'}]) wait(view,opt)
  for (const m of frames) {
    wait({...view,[m]:null})
    wait({...view,[m]:view[m].slice(-19)})
    wait({...view,[m]:view[m].slice(0,-1)})
    wait({...view,[m]:view[m].filter((_,i)=>i!==20)})
    for (const patch of [{confirmed:false},{closed:false},{isClosed:false},{close:NaN},{ma20:null},{time:1}]) {
      wait({...view,[m]:view[m].slice(0,-1).concat({...view[m].at(-1), ...patch})})
    }
  }
})

test('Saved BTC and ETH thresholds and the adjacent tick match independent native bar recalculation', () => {
  const raw = merge(OBSERVATION).bars
  for (const [symbol,digits] of [['BTCUSDT',1],['ETHUSDT',2],['SOLUSDT',2]]) for (const type of ['sma','ema']) {
    const view = grid(m => native(raw[symbol][m],m,{type}))
    const end = boundary(view[15].at(-1).closeTime,240)
    for (const at of [end-width(15), end-width(60)-width(15)]) {
      const data = read(view,{anchor:at,type,digits})
      const histories = grid(m => view[m].filter(b => b.closeTime<=at))
      assert.deepEqual(data, read(histories,{type,digits}))
      assert.equal(data.same, at===end-width(15))
      assert.equal(data.levels.length,3)
      for (const l of data.levels) {
        const d = l.op==='gte' ? 1 : -1
        const applies = price => {
          const next = m => side(nextBar(histories[m],m,price,type))
          if (l.both) return agreement(next(60),next(240))===d
          if (l.m===60 && data.core) return next(60)!==data.core
          return next(l.m)===d
        }
        const previous = Number((l.value-d/10**digits).toFixed(digits))
        assert.equal(l.value,Number(l.value.toFixed(digits)))
        assert.ok(applies(l.value),symbol+' '+type+' '+l.title)
        assert.ok(!applies(previous),symbol+' '+type+' adjacent tick '+l.title)
      }
    }
  }
})

test('The what-if preview changes only the horizons due at the next quarter',()=>{
  const { preview }=require('../timeframes')
  const { read:single }=require('../outlook')
  const four=boundary(anchor,240)
  for(const at of [four+width(15),four+width(45),four+width(225)]){
    const view=scenario([1,-1,-1],at)
    const state=read(view,{anchor:at})
    const copy=structuredClone(state)
    assert.equal(preview(state,null),null)
    for(const price of [95,99,99.1,101,101.1,110]){
      const future=grid(m=>boundary(at+width(15),m)===boundary(at,m)?view[m]:
            [...view[m],nextBar(view[m],m,price,'sma')])
      const next=read(future,{anchor:at+width(15)})
      const result=preview(state,price)
      assert.equal(result.core,next.core)
      assert.equal(result.short,next.rows[0].dir)
      assert.equal(result.when,at+width(15))
    }
    assert.deepEqual(state,copy)
    // These candles broke out: the failed breakout belongs to the old boundary.
    const o=single(view,15,'sma',state.rows[0])
    assert.equal(o.levels[1].value,view[15].at(-1).priorHigh)
  }
})

test('In-range trend invalidations use the same moving threshold as the dashboard',()=>{
 const single=require('../outlook').read
 for(const type of ['sma','ema'])for(const d of [-1,1]){
    const view=grid(m=>native(Array.from({length:50},(_,i)=>{
      const close=1000+d*i
      return {...candle(boundary(anchor,m)-(50-i)*width(m),close),high:close+2,low:close-2}
    }),m,{type}))
    const data=read(view,{anchor,type,digits:1})
    const o=single(view,60,type,data.rows[1])
    assert.equal(o.levels[1].value,data.levels[1].value)
    assert.equal(o.levels[1].op,data.levels[1].op)
    assert.match(o.invalidate,/20선 기준/)
 }
})

test('Daily and weekly rows use their own pivots and leave the three-period evidence model unchanged',()=>{
  const evidence = require('../evidence')
  const single = require('../outlook').read
  const monday = Date.UTC(2026,11,28)
  for (const type of ['sma','ema']) for (const digits of [1,2]) {
    const make = (m,end,dir)=>native(Array.from({length:64},(_,i)=>{
      const close=1000+dir*i
      return {...candle(end-(64-i)*width(m),close),high:close+2,low:close-2}
    }),m,{type})
    const options = {anchor,type,digits}
    const base = grid(m=>make(m,boundary(anchor,m),1))
    const view = {...base,1440:make(1440,boundary(anchor,1440),1),10080:make(10080,monday,-1)}
    const out = read(view,options)
    assert.equal(out.ready,true)
    assert.deepEqual(out.rows,read(base,options).rows)
    assert.deepEqual(out.levels,read(base,options).levels)
    assert.deepEqual(evidence.read(view,options),evidence.read(base,options))
    assert.deepEqual(out.allRows.map(r=>r.minutes),[15,60,240,1440,10080])
    assert.deepEqual(out.allLevels,out.levels.concat(out.longLevels))
    assert.deepEqual(out.longRows.map(r=>r.closeTime),[boundary(anchor,1440),monday])
    for(const [i,r] of out.longRows.entries()){
      const l=out.longLevels[i], m=r.minutes
      assert.equal(l.m,m)
      assert.equal(l.when,r.closeTime+width(m))
      assert.equal(l.value,r.exitValue)
      assert.equal(l.op,r.dir===1?'lte':'gte')
      assert.notEqual(side(nextBar(view[m],m,l.value,type)),r.dir)
      assert.equal(side(nextBar(view[m],m,l.value+r.dir/10**digits,type)),r.dir)
      const reading=single(view,m,type,r)
      assert.equal(reading.levels[1].value,l.value)
      assert.match(reading.invalidate,/20선 기준/)
    }
    const future = nextBar(view[10080],10080,10000,type)
    assert.deepEqual(read({...view,10080:[...view[10080],future]},options),out)
    const stale = read({...view,10080:view[10080].slice(0,-1)},options)
    assert.equal(stale.ready,true)
    assert.deepEqual(stale.longRows.map(r=>r.minutes),[1440])
    const neutral = read({...base,10080:make(10080,monday,0)},options)
    assert.deepEqual(neutral.longLevels.map(l=>l.op),['gte','lte'])
    assert.deepEqual(neutral.longLevels.map(l=>l.value),[1000+10**-digits,1000-10**-digits])
  }
})
