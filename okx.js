/* Native USDT-margined swaps. Closed rows are identified by the provider's confirmation flag.
   All timestamps are UTC in milliseconds. Taker volume and OI use base coins, not contracts. */
(function(root,factory){
 if(typeof module==='object'&&module.exports)module.exports=factory(require('./stream'))
 else root.OKX=factory(root.Stream)
})(globalThis,function(Stream){
 'use strict'
 const {symbols,frames,grid,boundary}=Stream, step=900000,venue='okx'
 const tf={15:'15m',60:'1H',240:'4H'}
 const number=x=>typeof x==='number'||(typeof x==='string'&&x.trim())?Number(x):NaN
 const stale=()=>Object.assign(Error('OKX 마감 자료 확인 중'),{stale:true})
 async function get(path){
  const ctl=new AbortController(),timer=setTimeout(()=>ctl.abort(),9500)
  try{
   const r=await globalThis.fetch('https://www.okx.com/api/v5/'+path,{credentials:'omit',cache:'no-store',referrerPolicy:'no-referrer',signal:ctl.signal})
   if(!r.ok)throw Object.assign(Error('OKX 수신 실패'),{status:r.status,part:path.split('?')[0],reason:r.headers?.get('content-type')?.includes('json')?'json':'http',retryMs:r.status===429?Math.max(30000,(Number(r.headers?.get('Retry-After'))||0)*1000):null})
   const j=await r.json()
   if(j.code!=='0'||!Array.isArray(j.data))throw Object.assign(Error('OKX 자료 미수신'),j.code==='50011'?{part:path.split('?')[0],reason:'quota',status:429,retryMs:30000}:{})
   return j.data
  }finally{clearTimeout(timer)}
 }
 const query=s=>'instId='+s.slice(0,3)+'-USDT-SWAP'
 async function load(s,m,at,total,seed,pace){
   const span=m*60000,until=boundary(at,m)
   const url='market/candles?'+query(s)+'&bar='+tf[m]
   const saved=seed?.venue===venue?seed.raw?.[s]?.[m]:null
   const offline=saved?.length===1000?(until-saved.at(-1)[0])/span-1:Infinity
   const reuse=total===1000&&Number.isInteger(offline)&&offline>=0&&offline<=997
   const requested=total
   if(reuse)total=offline+3
   const list=[]
   let live=null
   for(let i=0;i<4&&list.length<total;i++){
     if(i&&pace)await new Promise(done=>setTimeout(done,1050))
     const n=Math.min(total-list.length+(i?0:1),300)
     const page=await get(url+'&limit='+n+(i?'&after='+list.at(-1)[0]:''))
     if(!page.length)throw stale()
     for(const row of page){
       const [time,open,high,low,close,,volume]=row.map(number)
       if(!Number.isSafeInteger(time)||![open,high,low,close,volume].every(Number.isFinite)||
          low<=0||high<Math.max(open,close)||low>Math.min(open,close)||volume<0)throw stale()
       if(!i&&!list.length&&!live&&time===until&&row[8]==='0'){
         live={time,open,high,low,close,volume,buy:null,closeTime:time+span}
         continue
       }
       if(row[8]!=='1'||time!==until-(list.length+1)*span)throw stale()
       list.push([time,open,high,low,close,volume,null])
       if(list.length===total)break
     }
   }
   if(list.length!==total)throw stale()
   const bars=list.reverse()
   if(!reuse)return {bars,live}
   const pos=saved.length-3
   if(saved[pos][0]!==bars[0][0])throw stale()
   return {bars:saved.slice(0,pos).concat(bars).slice(-requested),live}
 }
 // Only use OKX endpoints that accept browser requests from the public dashboard.
 // The live OI sample never enters the historical series, even exactly on a boundary.
 async function flows(s,asOf){
   const q=query(s),instId=s.slice(0,3)+'-USDT-SWAP',at=boundary(asOf,15)
   const safe=path=>get(path).catch(()=>[])
   const [interest,rates]=await Promise.all([
     safe('public/open-interest?instType=SWAP&'+q),
     safe('public/funding-rate-history?'+q+'&limit=60')
   ])
   const now=Date.now()
   let currentOi=null
   for(const r of interest){
     if(r?.instId!==instId)continue
     const time=number(r.ts),value=number(r.oiCcy)
     if(!Number.isSafeInteger(time)||time<=0||time>now+3000||time<now-60000||
        !Number.isFinite(value)||value<0)continue
     if(!currentOi||time>currentOi.time)currentOi={time,value}
   }
   const settled=new Map()
   for(const r of rates){
     if(r?.instId!==instId)continue
     const t=number(r.fundingTime),v=number(r.realizedRate)
     if(!Number.isSafeInteger(t)||t<=0||t>at||!Number.isFinite(v))continue
     settled.set(t,settled.has(t)&&settled.get(t)!==v?null:v)
   }
   const funding=Array.from(settled).filter(([,v])=>v!==null).sort((a,b)=>a[0]-b[0])
   return {oi:[],taker:[],funding,currentOi}
 }
 // Only join complete groups. The exchange can publish the last taker bin several minutes late.
 function attach(bars,flow){
   const byEnd=new Map((flow?.taker||[]).map(([t,sell,buy])=>[t,[sell,buy]]))
   if(!byEnd.size)return bars
   let result=null
   for(let i=bars.length-1;i>=0;i--){
     const b=bars[i]
     if(Number.isFinite(b.buy)||!byEnd.has(b.closeTime)||b.volume<=0)continue
     let total=0,qty=0
     for(let t=b.time+step;t<=b.closeTime;t+=step){
       const row=byEnd.get(t)
       if(!row){total=-1;break}
       total+=row[0]+row[1];qty+=row[1]
     }
     if(Math.abs(total-b.volume)>Math.max(1e-7,b.volume*1e-8))continue
     const buy=Math.min(qty,b.volume)
     if(!result)result=bars.slice()
     result[i]={...b,buy,buyPct:100*buy/b.volume}
   }
   return result||bars
 }
 async function fetchMarket(kind,seed=null,pace=false){
   if(!['history','tick','pulse','flow'].includes(kind))throw Error('조회 유형 오류')
   const asOf=number((await get('public/time'))[0]?.ts)
   if(!Number.isSafeInteger(asOf)||Math.abs(Date.now()-asOf)>24000)throw stale()
   if(kind==='flow'){
    const output={}
    for(const s of symbols){
      if(pace&&s!==symbols[0])await new Promise(done=>setTimeout(done,1100))
      output[s]=await flows(s,asOf)
    }
    return {venue,asOf,flows:output}
   }
   const raw=grid(()=>null),active=grid(()=>null)
   if(kind==='pulse'){
     await Promise.all(symbols.map(async s=>{
       const {bars,live}=await load(s,15,asOf,16)
       active[s][15]=live
       if(!live)return
       for(const m of [60,240]){
         const time=boundary(asOf,m)
         const group=bars.filter(r=>r[0]>=time)
         const open=group[0]?.[1]??live.open
         const high=Math.max(live.high,...group.map(r=>r[2]))
         const low=Math.min(live.low,...group.map(r=>r[3]))
         const volume=group.reduce((sum,r)=>sum+r[5],live.volume)
         active[s][m]={time,open,high,low,close:live.close,volume,buy:null,closeTime:time+m*60000}
       }
     }))
     if(boundary(Date.now(),15)>boundary(asOf,15))throw stale()
     return {venue,asOf,active}
   }
   for(const m of frames){
     if(pace&&m!==15)await new Promise(done=>setTimeout(done,1050))
     await Promise.all(symbols.map(async s=>{
       const {bars,live}=await load(s,m,asOf,kind==='tick'?3:1000,seed,pace)
       raw[s][m]=bars;active[s][m]=live
     }))
   }
   if(boundary(Date.now(),15)>boundary(asOf,15))throw stale()
   return {venue,asOf,raw,active}
 }
 function advance(data,previous){
   if(!previous||data.venue!==venue||previous.venue!==venue||data.asOf<previous.asOf||
     !Number.isSafeInteger(data.asOf)||boundary(data.asOf,15)!==boundary(previous.asOf,15))
     throw Object.assign(stale(),{rollover:true})
   for(const s of symbols)for(const m of frames){
     const b=data.active[s][m]
     if(!b)continue
     if(b.time!==boundary(data.asOf,m)||b.closeTime!==b.time+m*60000||
       ![b.open,b.high,b.low,b.close,b.volume].every(Number.isFinite)||b.volume<0||b.low<=0||
       b.low>Math.min(b.open,b.close)||b.high<Math.max(b.open,b.close))throw stale()
   }
   return {...previous,active:data.active,asOf:data.asOf}
 }
 return Object.freeze({fetchMarket,attach,advance})
})
