'use strict'
// Study of the retired default SMA decision. Run from the repository root.
// node scripts/bias-test.cjs INPUT_DIR OUTPUT.json
const fs=require('node:fs'),path=require('node:path'),assert=require('node:assert/strict')
const Indicators=require('../indicators'),Timeframes=require('../timeframes'),Evidence=require('../evidence')
const step=900000, begin=Date.UTC(2022,0,1),split=Date.UTC(2026,0,1),end=Date.UTC(2026,11,30)
const symbols=['BTCUSDT','ETHUSDT'],frames=[15,60,240],horizons=[1,4,16,96]
const weights=[[1,2,3],[1,1,1],[3,2,1],[1,2,1],[1,1,2],[1,3,5]]
const grid=weights.flatMap(w=>[2.5,2,3].flatMap(cut=>[true,false].map(flow=>({w,cut,flow}))))
const factors=['trend','structure','gap','divergence','volume']
const round=x=>Math.sign(x)*Math.round(Math.abs(x)*10+1e-9)/10||0
function group(bars,k){
 const out=[]
 for(let i=0;i+k<=bars.length;i+=k){
  const s=bars.slice(i,i+k)
  assert.equal(s[0].time%(k*step),0)
  out.push({time:s[0].time,open:s[0].open,high:Math.max(...s.map(b=>b.high)),low:Math.min(...s.map(b=>b.low)),
    close:s.at(-1).close,volume:s.reduce((n,b)=>n+b.volume,0),buy:s.reduce((n,b)=>n+b.buy,0)})
 }
 return out
}
function decision(rows,f,{w,cut,flow}){
 let total=flow?f.points:0,up=+(flow&&!f.discount&&f.points>0),down=+(flow&&!f.discount&&f.points<0)
 const sum=w[0]+w[1]+w[2]
 for(const name of factors){
   let x=(rows[0][name]*w[0]+rows[1][name]*w[1]+rows[2][name]*w[2])/sum
   if(name==='divergence')x=Math.max(-2,Math.min(2,x*2))
   x=round(x)
   total+=x
   if(name!=='gap'){up+=+(x>0);down+=+(x<0)}
 }
 total=round(total)
 return total>=cut&&up>=2?1:total<=-cut&&down>=2?-1:0
}
function features(data){
 const raw=data.bars.map(([time,open,high,low,close,volume,buy])=>({time,open,high,low,close,volume,buy}))
 assert.equal(raw[0].time,Date.UTC(2021,10,1))
 assert.equal(raw.at(-1).time+step,end)
 const series=frames.map(m=>Indicators.native(m===15?raw:group(raw,m/15),m))
 const a=series[0],n=a.length, start=(begin-raw[0].time)/step-1
 const signals=grid.map(()=>new Int8Array(n)),noOI=signals.map(()=>new Int8Array(n)),covered=[0,0],counts=[0,0]
 const prices=Float64Array.from(a,b=>b.close)
 let cached=[],checks=0
 for(let i=start-1;i<n;i++){
   const anchor=a[i].closeTime,view={}
   for(const [j,m] of frames.entries()){
     const last=Math.floor((i+1)/(m/15))
     view[m]=series[j].slice(last-20,last)
     assert.ok(view[m].at(-1).ma240)
   }
   const base=Timeframes.read(view,{anchor})
   assert.ok(base.ready)
   const rows=base.rows.map((r,j)=>{
     if(!cached[j]||cached[j].closeTime!==r.closeTime)cached[j]=Evidence.readFrame(view[r.minutes],r)
     return cached[j].points
   })
   const f=Evidence.readFlow(view[15],anchor,data),g=Evidence.readFlow(view[15],anchor,null)
   if(i>=start&&anchor<end){const part=+(anchor>=split);covered[part]+=+(f.oi!==null);counts[part]++}
   for(let j=0;j<grid.length;j++) {
    signals[j][i]=decision(rows,f,grid[j])
    if(anchor>=split-step)noOI[j][i]=grid[j].flow?decision(rows,g,grid[j]):signals[j][i]
   }
   if(i%97===0){
     assert.equal(signals[0][i],Evidence.read(view,{anchor,flow:data}).dir)
     checks++
   }
 }
 return {prices,signals,noOI,covered,counts,checks,start}
}
const pct=(a,b)=>b?100*a/b:null
function sample(data,from,to,id,{h=16,lag=false,all=false,boot=false}={}){
 const signals=(lag?data.noOI:data.signals)[id],price=data.prices
 const first=data.start+(from-begin)/step, stop=data.start+(to-begin)/step
 // Bucket full entry timestamps by consecutive UTC weeks. Never peek into the next split.
 const weeks=Array.from({length:Math.ceil((stop-first)/672)},()=>[0,0,0,0,0,0,0])
 let next=first
 for(let i=first;i+h<stop;i++){
   const v=weeks[Math.floor((i-first)/672)],move=Math.sign(price[i+h]-price[i])
   v[0]++;v[1]+=+(move>0);v[2]+=+(move<0)
   const d=signals[i]
   if(!d||!all&&(signals[i-1]===d||i<next))continue
   const j=d>0?3:5
   v[j]++;v[j+1]+=+(move===d);next=i+16
 }
 const add=(s,v)=>{for(let k=0;k<7;k++)s[k]+=v[k];return s}
 const total=weeks.reduce(add,Array(7).fill(0)),out={}
 for(const side of ['up','down']){
   const j=side==='up'?3:5,base=side==='up'?1:2
   const n=total[j],hits=total[j+1],rate=pct(hits,n),reference=pct(total[base],total[0])
   const result={n,hits,rate,reference,excess:n?rate-reference:null}
   if(boot){
     let seed=37493
     const draws=[]
     for(let replicate=0;replicate<5000;replicate++){
       const t=Array(7).fill(0)
       for(let k=0;k<weeks.length;k++){
         seed=(Math.imul(1664525,seed)+1013904223)>>>0
         add(t,weeks[Math.floor(weeks.length*seed/4294967296)])
       }
       if(t[j])draws.push(pct(t[j+1],t[j])-pct(t[base],t[0]))
     }
     draws.sort((a,b)=>a-b)
     result.ci=[.025,.975].map(p=>draws[Math.floor(p*draws.length)])
   }
   out[side]=result
 }
 return out
}
function run(input){
 const read=name=>JSON.parse(fs.readFileSync(path.join(input,name+'.json')))
 const a=symbols.map(s=>features(read(s)))
 const ranking=grid.map((config,id)=>{
   const years=[2022,2023,2024,2025].map(y=>a.flatMap(d=>Object.values(sample(d,Date.UTC(y,0),Date.UTC(y+1,0),id))))
   const all=years.flat()
   return {id,...config,trainMean:all.reduce((v,r)=>v+r.excess,0)/all.length,minN:Math.min(...all.map(x=>x.n))}
 }).filter(r=>r.minN>=100).sort((a,b)=>b.trainMean-a.trainMean||a.id-b.id)
 const best=ranking[0].id
 console.error('Frozen selection on 2022–25',ranking[0])
 const results=a.map((d,i)=>{
   const {barsSha256,oiSha256}=read(symbols[i]+'.audit')
   const evaluate=id=>({
      train:sample(d,begin,split,id),test:sample(d,split,end,id,{boot:true}),
      horizons:Object.fromEntries([1,4,96].map(h=>[h*15,sample(d,split,end,id,{h})])),
      repeated:sample(d,split,end,id,{all:true}),withoutOI:sample(d,split,end,id,{lag:true})})
   return {symbol:symbols[i],barsSha256,oiSha256,checks:d.checks,covered:d.covered,counts:d.counts,
     old:evaluate(0),candidate:evaluate(best)}
 })
 const pass=results.every(x=>Object.keys(x.candidate.test).every(s=>{
   const b=x.candidate.test[s]
   return b.n>=100&&b.rate>50&&b.ci[0]>0&&b.rate>x.old.test[s].rate&&x.candidate.withoutOI[s].excess>0
 }))
 return {begin,split,end,primaryMinutes:240,baseline:grid[0],selection:ranking[0],pass,results,ranking}
}
module.exports={group,decision,sample,grid,run}
if(require.main===module){
 const result=run(process.argv[2])
 fs.writeFileSync(process.argv[3],JSON.stringify(result,(k,v)=>typeof v==='number'&&!Number.isInteger(v)?Number(v.toFixed(5)):v,2)+'\n')
}
