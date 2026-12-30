'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const filename = require.resolve('../context.js')
const {read} = require(filename)
const day = Date.UTC(2026, 11, 30), q = 900000, DAY = q * 96

function bar(time, minutes = 15, fields = {}) {
  return {time, closeTime:time + minutes * 60000, open:100, high:104, low:97, close:101, volume:20, atr:3, ...fields}
}
function quarters(start, count) {
  return Array.from({length:count}, (_, i) => bar(start + i*q))
}
const prior = quarters(day - DAY, 96)
prior[0].low = 88
prior[95].high = 115
const today = quarters(day, 96)
today[0].open = 99
const daily = prior.concat(today)
const approximately = (a,b) => assert.ok(Math.abs(a-b) < 1e-10, a+' differs from '+b)

test('The browser global and CommonJS exports agree and input is immutable', () => {
  const root = {}
  vm.runInNewContext(fs.readFileSync(filename, 'utf8'), root)
  const frozen = Object.freeze(daily.map(b=>Object.freeze({...b})))
  const result = root.MarketContext.read(frozen, frozen, 15)
  assert.deepEqual({...result}, read(daily,daily,15))
  assert.deepEqual({...result}, {open:99, high:115, low:88, asOf:day+DAY, atr:3, pvo:0, pvoPrev:0, event:null})
})

test('09:00 KST belongs to the selected bar opening day on every timeframe, with no look-ahead', () => {
  const future = [bar(day+DAY,15,{open:500,high:900,low:1,close:600})]
  for (const m of [15,60,240]) {
    const b = bar(day+DAY-m*60000, m, {atr:7.5})
    const before = read(daily,[b],m)
    const after = read(daily.concat(future),[b],m)
    assert.deepEqual(before,after)
    assert.equal(before.open,99)
    assert.equal(before.high,115)
    assert.equal(before.low,88)
    assert.equal(before.asOf,day+DAY)
    assert.equal(before.atr,7.5)
    assert.equal(before.pvo,null)
  }
  const next = read(daily.concat(future),future,15)
  assert.equal(next.open,500)
  assert.equal(next.high,104)
  assert.equal(next.low,97)
})

test('Every one of the 96 prior quarters must be exact and confirmed', () => {
  for (const change of [
    a=>a.shift(), a=>a.splice(28,1), a=>a.splice(95,1), a=>a.splice(5,0,a[5]),
    a=>{ a[2]=a[1] }, a=>{ a[3].closeTime++ }, a=>{ a[7].high=Infinity },
    a=>{ a[4].low=0 }, a=>{ a[10].confirmed=false }
  ]) {
    const a = structuredClone(daily)
    change(a)
    const v = read(a, [bar(day+q,15,{high:200,close:199})], 15)
    assert.equal(v.high,null)
    assert.equal(v.low,null)
    assert.equal(v.event,null)
    assert.equal(v.open,99)
  }
})

test('Only fresh breakouts and strict reclaims count, touches are neutral', () => {
  const event = (fields,prev=101)=>read(daily, [bar(day,15,{close:prev,high:Math.max(104,prev)}),bar(day+q,15,fields)],15).event
  assert.match(event({high:130,close:120}),/고가 돌파/)
  assert.match(event({low:80,close:85}),/저가 이탈 마감/)
  assert.match(event({high:117}),/고가 아래로 복귀/)
  assert.match(event({low:85}),/저가 이탈 후 회복/)
  assert.match(event({high:117,low:85}),/양쪽/)
  assert.equal(event({high:115,low:88}),null)
  assert.equal(event({high:117,close:115}),null)
  assert.equal(event({low:86,close:88}),null)
  assert.equal(event({high:123,close:121},120),null)
})

test('PVO uses the selected volume EMA difference, including the prior closed reading', () => {
  const a = Array.from({length:25}, (_,i)=>bar(day + (i-25)*3600000,60))
  assert.equal(read(daily,a,60).pvo,null)
  a.push(bar(day,60,{volume:40}))
  const first = read(daily,a,60)
  const fast = 20 + 20*2/13, slow = 20 + 20*2/27
  approximately(first.pvo,100*(fast-slow)/slow)
  assert.equal(first.pvoPrev,null)
  a.push(bar(day+3600000,60,{volume:5}))
  const next = read(daily,a,60)
  approximately(next.pvoPrev,first.pvo)
  approximately(next.pvo,100*((fast*11/13+10/13)/(slow*25/27+10/27)-1))
  assert.deepEqual(read(daily,a.concat(bar(day+7200000,60,{volume:4000,closed:false})),60),next)
  a.splice(8,1)
  assert.equal(read(daily,a,60).pvo,null)
})

test('Missing history and zero-volume markets yield null rather than misleading numbers', () => {
  assert(Object.values(read([],[],15)).every(x=>x===null))
  assert.equal(read([], [bar(day,15,{open:103})], 15).open,103)
  assert.equal(read([], [bar(day+q)], 15).open,null)
  const flat = daily.map(b=>({...b,volume:0,atr:0}))
  const v = read(flat,flat,15)
  assert.equal(v.pvo,null)
  assert.equal(v.pvoPrev,null)
  assert.equal(v.atr,null)
  assert.equal(read(daily,flat,60).asOf,null)
})
