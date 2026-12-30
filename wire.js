/* Exchange push messages are kept separate from REST history. No synthetic ticks. */
(function(root,factory){
 if(typeof module==='object'&&module.exports)module.exports=factory(require('./stream'))
 else root.MarketWire=factory(root.Stream)
})(globalThis,function(Stream){
 'use strict'
 const {grid,symbols,frames,boundary}=Stream
 const okxIDs=Object.fromEntries(symbols.map(s=>[s.slice(0,-4)+'-USDT-SWAP',s]))
 const channels={candle15m:15,candle1H:60,candle4H:240}
 const intervals={'15m':15,'1h':60,'4h':240}
 const number=x=>typeof x==='number'||(typeof x==='string'&&x.trim())?Number(x):NaN
 const validPrice=n=>Number.isFinite(n)&&n>0
 const age=(ts,now)=>Number.isSafeInteger(ts)&&ts<=now+3000&&ts>=now-15000
 function decode(venue,msg,now=Date.now()){
  const out=[]
  function trade(s,t,p,id,side,size){
   const ts=number(t),price=number(p)
   if(symbols.includes(s)&&age(ts,now)&&validPrice(price)&&/^\d+$/.test(String(id)))
     out.push({s,ts,price,id:String(id),side,size:validPrice(number(size))?number(size):null})
  }
  function bar(s,m,values,done,ts){
   if(!symbols.includes(s)||!frames.includes(m)||!age(ts,now))return
   const [time,open,high,low,close,volume,q]=values.map(number),width=m*60000
   if(!Number.isSafeInteger(time)||time%width!==0||![open,high,low,close].every(validPrice)||
     !Number.isFinite(volume)||volume<0||high<Math.max(open,close)||low>Math.min(open,close))return
   if(done?time+width>now+2000||time+width<now-120000:time!==boundary(now,m))return
   const buy=Number.isFinite(q)&&q>=0&&q<=volume?q:null
   out.push({s,m,done,ts,bar:{time,open,high,low,close,volume,buy,closeTime:time+width}})
  }
  if(venue==='okx'){
   const s=okxIDs[msg?.arg?.instId],channel=msg?.arg?.channel
   if(!s||!Array.isArray(msg.data))return out
   for(const row of msg.data){
    if(channel==='trades'&&row)trade(s,row.ts,row.px,row.tradeId,row.side,row.sz)
    else if(Array.isArray(row)&&['0','1'].includes(row[8]))
      bar(s,channels[channel],[...row.slice(0,5),row[6]],row[8]==='1',now)
   }
  }else if(venue==='binance'){
   const p=msg?.data,k=p?.k
   if(p?.e==='aggTrade')trade(p.s,p.T,p.p,p.a,p.m?'sell':'buy',p.q)
   if(p?.e==='kline'&&k&&typeof k.x==='boolean'&&k.T+1===k.t+intervals[k.i]*60000)
     bar(p.s,intervals[k.i],[k.t,k.o,k.h,k.l,k.c,k.v,k.V],k.x,p.E)
  }
  return out
 }
 // A bounded, per-venue window. Trade size units cancel in a ratio within one instrument.
 function tape(){
   let buckets=[],since=0
   function add(e){
     const prev=buckets.at(-1)
     if(!prev||e.ts-prev.ts>9000){buckets=[];since=e.ts}
     if(prev&&e.ts<prev.ts)return
     const slot=Math.floor(e.ts/200)
     if(buckets.at(-1)?.slot!==slot)buckets.push({slot,ts:e.ts,first:e.price,buy:0,sell:0})
     const b=buckets.at(-1)
     b.price=e.price;b.ts=e.ts
     if(validPrice(e.size)&&['buy','sell'].includes(e.side))b[e.side]+=e.size
     while(buckets[0].ts<e.ts-60000)buckets.shift()
   }
   function read(now=Date.now()){
     const last=buckets.at(-1)
     if(!last||now-last.ts>9000)return null
     const recent=buckets.filter(b=>b.ts>=now-60000)
     let buys=0,total=0
     for(const b of recent){buys+=b.buy;total+=b.buy+b.sell}
     return {points:recent.map(b=>[b.ts,b.price]),first:recent[0].first,last:last.price,
       elapsed:Math.max(0,Math.min(60,Math.floor((now-since)/1000))),buyPct:total>0?100*buys/total:null}
   }
   return {add,read}
 }
 function book(venue){
   const tapes=Object.fromEntries(symbols.map(s=>[s,tape()]))
   const current=grid(()=>null),final=grid(()=>null),trades={},received={},counts={}
   function accept(e,now=Date.now()){
    const {s,m,ts}=e
    if(m){
      const cell=e.done?final:current,prior=cell[s][m]
      if(prior&&(prior.bar.time>e.bar.time||prior.bar.time===e.bar.time&&
       (prior.ts>ts||prior.bar.volume>e.bar.volume)))return false
      if(!e.done&&final[s][m]?.bar.time>=e.bar.time)return false
      cell[s][m]={...e,at:now}
    }else{
      const last=trades[s]
      if(last&&(ts<last.ts||ts===last.ts&&BigInt(e.id)<=BigInt(last.id)))return false
      trades[s]={...e,at:now}
      tapes[s].add(e)
      for(const frame of frames){
        const b=current[s][frame]?.bar
        if(b&&ts>=b.time&&ts<b.closeTime){
          b.high=Math.max(b.high,e.price);b.low=Math.min(b.low,e.price)
        }
      }
    }
    if(!e.done){received[s]=now;counts[s]=(counts[s]||0)+1}
    return true
   }
   // A current trade is more precise than the close of a batched candle message.
   function quote(s,now=Date.now()){
     const t=trades[s]
     if(t&&now-t.ts<6000&&t.ts>=boundary(now,15))return t
     const c=current[s][15]
     if(c&&c.bar.time===boundary(now,15)&&now-c.at<9000)return {price:c.bar.close,at:c.at,ts:c.ts}
     return null
   }
   // A close and the first new trade can arrive in different messages. Preserve
   // the last observed price for the header only, never as the next candle.
   function settling(s,now=Date.now()){
     const edge=boundary(now,15)
     if(now-edge>=6000||quote(s,now))return null
     const end=final[s][15],trade=trades[s],prior=current[s][15]
     if(end?.bar.closeTime===edge)return {price:end.bar.close,at:end.at}
     if(trade&&trade.ts<edge&&now-trade.ts<6000)return trade
     if(prior?.bar.closeTime===edge&&now-prior.at<6000)return {price:prior.bar.close,at:prior.at}
     return null
   }
   function active(s,m,seed,now=Date.now()){
     const c=current[s][m],t=quote(s,now),start=boundary(now,m)
     const actual=c&&c.bar.time===start&&now-c.at<10000?c.bar:null
     const b=actual||(seed?.time===start?seed:null)
     if(!b||!actual&&!t)return null
     const price=t?.price??b.close
     return {...b,high:Math.max(b.high,price),low:Math.min(b.low,price),close:price}
   }
   // Advance all native series atomically. A missing final packet is backfilled via REST.
   function completed(base,now=Date.now()){
     if(base.venue!==venue||boundary(now,15)!==boundary(base.asOf,15)+900000)return null
     const raw=grid(()=>null),activeBars=grid(()=>null)
     for(const s of symbols)for(const m of frames){
       const last=base.bars[s][m].at(-1),end=boundary(now,m),width=m*60000
       const next=last.time===end-width?last:final[s][m]?.bar
       if(!next||next.time!==end-width||next.time>last.time+width)return null
       raw[s][m]=[[next.time,next.open,next.high,next.low,next.close,next.volume,next.buy]]
       activeBars[s][m]=active(s,m,null,now)
     }
     return Stream.merge({venue,asOf:now,raw,active:activeBars},base)
   }
   return {current,received,counts,trades,accept,quote,settling,active,completed,tapes}
 }
 function endpoints(venue){
   if(venue==='binance'){
     const streams=symbols.flatMap(symbol=>['aggTrade','kline_15m','kline_1h','kline_4h'].map(topic=>symbol.toLowerCase()+'@'+topic))
     return [{url:'wss://fstream.binance.com/market/stream?streams='+streams.join('/')}]
   }
   return [['public',['trades']],['business',Object.keys(channels)]].map(([path,topics])=>({
     url:'wss://ws.okx.com/ws/v5/'+path,
     sub:{op:'subscribe',args:Object.keys(okxIDs).flatMap(instId=>topics.map(channel=>({channel,instId})))}
   }))
 }
 function listen(venue,onEvent,Socket=globalThis.WebSocket){
   const data=book(venue),stop=[]
   if(typeof Socket==='function')for(const {url,sub} of endpoints(venue)){
     let closed=false,socket,timer,watch,retries=0
     const open=()=>{
       if(closed)return
       let sock,last=Date.now(),pinged=false
       function retry(){
         if(closed||socket!==sock)return
         clearInterval(watch);socket=null
         try{sock?.close()}catch{}
         timer=setTimeout(open,Math.min(30000,1000*2**Math.min(5,retries++))+Math.random()*350)
       }
       try{sock=socket=new Socket(url)}catch{sock=socket=null;retry();return}
       sock.onopen=()=>{if(!closed&&sock===socket&&sub)sock.send(JSON.stringify(sub))}
       sock.onmessage=ev=>{
         if(closed||socket!==sock)return
         last=Date.now();pinged=false
         if(ev.data==='pong')return
         let msg
         try{msg=JSON.parse(ev.data)}catch{return}
         if(msg?.event==='error'||msg?.code<0){retry();return}
         for(const e of decode(venue,msg,last)){
          if(!data.accept(e,last))continue
          retries=0;onEvent(e)
         }
       }
       sock.onerror=sock.onclose=retry
       watch=setInterval(()=>{
         const age=Date.now()-last
         if(age>22000||sock.readyState===0&&age>12500)retry()
         else if(age>12000&&sub&&!pinged&&sock.readyState===1){
           pinged=true;try{sock.send('ping')}catch{retry()}
         }
       },3000)
     }
     stop.push(()=>{closed=true;clearInterval(watch);clearTimeout(timer);try{socket?.close()}catch{}})
     open()
   }
   return {venue,...data,close(){stop.forEach(f=>f())}}
 }
 return Object.freeze({decode,book,listen,endpoints})
})
