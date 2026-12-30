'use strict'
// Exploratory single-frame check, isolated from the 3-frame selection.
// One point in time per closed day/week, no incomplete bars. Never synthesize missing 240-period MAs.
const fs=require('node:fs'),path=require('node:path')
const Indicators=require('../indicators'),Evidence=require('../evidence')
const {decision}=require('./bias-test.cjs')
const begin=Date.UTC(2022,0),split=Date.UTC(2026,0),end=Date.UTC(2026,11,30)
const config={w:[1,1,1],cut:2.5,flow:false}
function check(file,m){
 const raw=JSON.parse(fs.readFileSync(file)).map(([time,open,high,low,close,volume,buy])=>({time,open,high,low,close,volume,buy}))
 const a=Indicators.native(raw,m)
 const signals=a.map((b,i)=>{
  if(!b.ma240)return null
  const row={minutes:m,closeTime:b.closeTime,dir:Math.sign(b.close-b.ma20),slope:Math.sign(b.ma20-a[i-3].ma20)}
  const v=Evidence.readFrame(a.slice(i-19,i+1),row).points
  // Repeating a single vector through the average gives it 100% of the weight.
  return decision([v,v,v],{},config)
 })
 function test(from,until){
  let count=0,up=0,down=0
  const out={up:{n:0,hits:0},down:{n:0,hits:0}}
  for(let i=1;i+1<a.length;i++){
    if(a[i].closeTime<from||a[i+1].closeTime>=until||signals[i-1]===null)continue
    count++
    const move=Math.sign(a[i+1].close-a[i].close)
    up+=+(move===1);down+=+(move===-1)
    if(signals[i]===signals[i-1]||!signals[i])continue
    const r=out[signals[i]===1?'up':'down']
    r.n++;r.hits+=+(move===signals[i])
  }
  const pct=(n,d)=>d?+(100*n/d).toFixed(5):null
  for(const [s,x] of Object.entries(out)){
    x.rate=pct(x.hits,x.n);x.reference=pct(s==='up'?up:down,count)
  }
  return {...out,count}
 }
 return {m,observations:a.length,earliest:a[signals.findIndex(v=>v!==null)+1].closeTime,full:test(begin,end),test:test(split,end)}
}
const rows=['BTCUSDT','ETHUSDT'].flatMap(symbol=>[1440,10080].map(m=>({
 symbol,...check(path.join(process.argv[2],symbol+(m===1440?'-1d.json':'-1w.json')),m)
})))
fs.writeFileSync(process.argv[3],JSON.stringify(rows,null,2)+'\n')
