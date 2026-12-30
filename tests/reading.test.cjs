'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const {read,thresholds}=require('../reading')
const Timeframes=require('../timeframes'),Indicators=require('../indicators')
const anchor=Date.UTC(2026,11,28),ms=m=>60000*m
const frames=[15,60,240,1440,10080]
const view=Object.fromEntries(frames.map(m=>[m,Indicators.native(Array.from({length:301},(_,i)=>({
 time:anchor+(i-300)*ms(m),open:100+i,low:98+i,high:102+i,close:101+i,volume:100,buy:53
})),m)]))
test('a future candle, funding, and OI are never included in the five-frame explanation',()=>{
 const ref=Timeframes.read(view,{anchor})
 const out=read(view,ref,{oi:[[anchor-3600000,100],[anchor,110],[anchor+900000,999]]})
 assert.equal(out.rows.length,5);assert.equal(out.factors.length,6)
 assert.ok(out.rows.every(r=>r.closeTime===anchor&&r.price===400))
 assert.equal(out.factors.at(-1).oi,10)
 assert.equal(out.factors.at(-1).ask,53)
 assert.equal(out.rows[4].txt.structure.includes('VWAP'),false)
 assert.doesNotMatch(JSON.stringify(out),/"score"|우세|"weight"|NaN|undefined/)
})
test('20-cross alerts snap to the first strict tick and use the correct next close',()=>{
 const ref=Timeframes.read(view,{anchor})
 const levels=thresholds(ref,1)
 assert.deepEqual(levels.map(l=>l.when),frames.map(m=>anchor+ms(m)))
 assert.ok(levels.every(l=>l.value===390.9&&l.op==='lte'))
 const both=thresholds({allRows:[{minutes:15,next:1,pivot:100,dir:0}],type:'sma'},2)
 assert.deepEqual(both.map(x=>x.value),[100.01,99.99])
})
