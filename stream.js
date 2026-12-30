/* Loads public market data. A partial bar never enters the confirmed history. */
(function(root,factory){
 if(typeof module==='object'&&module.exports)module.exports=factory(require('./tape'),require('./flow'))
 else root.Stream=factory(root.Tape,root.Flow)
})(globalThis,function(Tape,Flow){
 'use strict'
 const frames=[15,60,240],symbols=Tape.symbols
 const dict=(list,fn)=>Object.fromEntries(list.map(k=>[k,fn(k)]))
 const grid=fn=>dict(symbols,s=>dict(frames,m=>fn(s,m)))
 const rows=b=>[b.time,b.open,b.high,b.low,b.close,b.volume,b.buy]
 const expand=([time,open,high,low,close,volume,buy])=>({time,open,high,low,close,volume,buy})
 const boundary=(t,m)=>Math.floor(t/(m*60000))*m*60000
 async function fetchMarket(kind){
   const asOf=await Tape.clock()
   if(kind==='flow'){
     const at=boundary(asOf,15)
     const a=await Promise.all(symbols.map(s=>Flow.fetch(s,at)))
     return {asOf,flows:dict(symbols,s=>a[symbols.indexOf(s)])}
   }
   const limit=kind==='tick'?3:1000
   const raw=grid(()=>null),active=grid(()=>null)
   await Promise.all(symbols.flatMap(s=>frames.map(async m=>{
     const {bars,live}=await Tape.fetchFrame(s,m,{asOf,limit})
     raw[s][m]=bars.map(rows)
     active[s][m]=live
   })))
   return {asOf,raw,active}
 }
 function merge(data,previous=null){
   if(!Number.isSafeInteger(data.asOf))throw Error('시각 오류')
   const venue=data.venue||'binance'
   if(previous&&previous.venue!==venue)throw Error('거래소 불일치')
   if(previous&&data.asOf<previous.asOf)throw Error("이전 시세 수신")
   const active=grid(()=>null)
   const bars=grid((s,m)=>{
     const a=data.raw[s][m].map(expand),old=previous?.bars[s][m]||[]
     const end=boundary(data.asOf,m),step=m*60000
     if(!a.length||a.at(-1).time!==end-step||a.some((b,i)=>b.time!==end-(a.length-i)*step))throw Error('마감 봉 지연')
     const p=data.active?.[s]?.[m]
     if(p&&p.time===end&&p.closeTime===end+step&&[p.open,p.high,p.low,p.close,p.volume].every(Number.isFinite)&&p.close>0)active[s][m]=p
     const more=a.filter(b=>!old.length||b.time>old.at(-1).time)
     if((old.length&&more.length&&old.at(-1).time+step!==more[0].time)||(!old.length&&a.length<500)||(old.length&&old.at(-1).time>end-step))throw Object.assign(Error('누락 구간 재조회'),{resync:true})
     return more.length?old.concat(more).slice(-1600):old
   })
   return {bars,active,asOf:data.asOf,venue}
 }
 return Object.freeze({symbols,frames,grid,boundary,fetchMarket,merge})
})
