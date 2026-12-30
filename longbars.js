/* UTC-native perpetual candles. Keep multi-year history out of the short
   frame streaming grid so a slow archive request cannot delay a live tick. */
(function(root, build){
  if(typeof module==='object' && module.exports) module.exports=build()
  else root.LongBars=build()
})(globalThis,function(){
  'use strict'
  const DAY=86400000, QUARTER=900000
  const periods={1440:['1d','1Dutc',2150],10080:['1w','1Wutc',505]}
  const stale=message=>Object.assign(Error(message),{stale:true})
  const number=v=>typeof v==='number'||(typeof v==='string'&&v.trim())?Number(v):NaN
  const size=(n,volume)=>Number.isFinite(n)&&n>=0&&n<=volume
  function boundary(ms,minutes){
    if(![15,60,240,1440,10080].includes(minutes)||!Number.isSafeInteger(ms))
      throw RangeError('봉 시각 또는 주기를 확인하세요.')
    // The Unix epoch is Thursday. Weekly candles open on Monday at UTC 00:00.
    const offset=minutes===10080?4*DAY:0, width=minutes*60000
    return Math.floor((ms-offset)/width)*width+offset
  }
  function valid(b){
    return b&&[b.open,b.high,b.low,b.close,b.volume].every(Number.isFinite)&&
      b.low>0&&b.high>=Math.max(b.open,b.close)&&b.low<=Math.min(b.open,b.close)&&b.volume>=0
  }
  function parse(row,okx,minutes,at){
    if(!Array.isArray(row))throw stale('장기 봉 형식 오류')
    const time=number(row[0]),closeTime=time+minutes*60000
    if(!Number.isSafeInteger(time)||time<0||!Number.isSafeInteger(closeTime)||
       boundary(time,minutes)!==time||time>at||
       (okx?row[8]!== (time===at?'0':'1'):number(row[6])!==closeTime-1))
      throw stale('장기 봉 마감 시각 불일치')
    const [open,high,low,close]=row.slice(1,5).map(number)
    // OKX field 5 is contract count, field 6 is the amount of base currency.
    const volume=number(row[okx?6:5]),qty=okx?NaN:number(row[9])
    const b={time,closeTime,open,high,low,close,volume,buy:size(qty,volume)?qty:null}
    if(!valid(b))throw stale('장기 봉 가격 또는 거래량 이상')
    return b
  }
  function abortError(){return Object.assign(Error('장기 봉 조회 취소'),{name:'AbortError'})}
  async function page(url,okx,fetchFn,signal){
    if(signal?.aborted)throw abortError()
    const controller=new AbortController(),abort=()=>controller.abort()
    signal?.addEventListener('abort',abort,{once:true})
    const timer=setTimeout(abort,15000)
    try{
      const r=await fetchFn(url,{cache:'no-store',credentials:'omit',referrerPolicy:'no-referrer',signal:controller.signal})
      if(!r.ok){
        const error=Object.assign(Error('장기 봉 조회 실패 ('+r.status+')'),{status:r.status})
        if([418,429].includes(r.status))
          error.retryMs=Math.max(okx?30000:120000,1000*(Number(r.headers?.get('Retry-After'))||0))
        throw error
      }
      const body=await r.json()
      if(okx&&body?.code==='50011')throw Object.assign(Error('OKX 요청 한도 도달'),{status:429,retryMs:30000})
      const rows=okx?body?.code==='0'&&body.data:body
      if(!Array.isArray(rows))throw stale('장기 봉 자료 미수신')
      return okx?rows:rows.slice().reverse()
    }catch(e){
      if(signal?.aborted)throw abortError()
      if(controller.signal.aborted)throw Error('장기 봉 조회 시간 초과')
      throw e
    }finally{
      clearTimeout(timer)
      signal?.removeEventListener('abort',abort)
    }
  }
  async function fetchHistory(venue,symbol,minutes,{
    asOf=Date.now(),limit=periods[minutes]?.[2],fetchFn=globalThis.fetch,signal,seed,onPage
  }={}){
    if(!['binance','okx'].includes(venue)||!['BTCUSDT','ETHUSDT','SOLUSDT'].includes(symbol)||
       ![1440,10080].includes(minutes)||!Number.isInteger(limit)||limit<1||limit>5000||
       !Number.isSafeInteger(asOf)||asOf<=0)
      throw RangeError('거래소, 종목, 장기 봉 주기와 기간을 확인하세요.')
    const started=Date.now(),at=boundary(asOf,minutes),width=minutes*60000,okx=venue==='okx'
    const [binanceBar,okxBar]=periods[minutes]
    const url=okx?
      'https://www.okx.com/api/v5/market/history-candles?instId='+symbol.slice(0,3)+'-USDT-SWAP&bar='+okxBar:
      'https://fapi.binance.com/fapi/v1/klines?symbol='+symbol+'&interval='+binanceBar
    const prior=seed?.venue===venue&&seed.symbol===symbol&&seed.minutes===minutes&&seed.asOf<=asOf&&
      !seed.partial&&Array.isArray(seed.bars)&&(seed.bars.length>=limit||seed.exhausted)?seed.bars:null
    const offline=prior?.length?(at-prior.at(-1).closeTime)/width:Infinity
    const reusable=Number.isInteger(offline)&&offline>=0&&offline<limit&&prior.every((b,i)=>
      b.time===at-(offline+prior.length-i)*width&&b.closeTime===b.time+width&&valid(b)&&
      b.closed!==false&&b.confirmed!==false&&b.isClosed!==false)
    // Recheck overlap, never carry forward the old partial daily or weekly bar.
    const required=reusable?Math.min(limit,offline+2):limit
    const closed=[]
    let current=null,exhausted=false,partial=false
    const snapshot=(bars,incomplete)=>({venue,symbol,minutes,asOf,bars,live:current,exhausted,partial:incomplete})
    const checkTime=()=>{
      if(signal?.aborted)throw abortError()
      if(asOf+Math.max(Date.now()-started,0)>=at+width)throw stale('조회 중 새 장기 봉 시작')
    }
    while(closed.length<required){
      checkTime()
      const cursor=closed.at(-1)?.time
      const size=Math.min(okx?300:1500,required-closed.length+(cursor===undefined?1:0))
      const before=cursor===undefined?'':okx?'&after='+cursor:'&endTime='+(cursor-1)
      let rows
      try{rows=await page(url+'&limit='+size+before,okx,fetchFn,signal)}
      catch(e){
        if(e.name==='AbortError'||e.stale||closed.length<240)throw e
        // A valid recent page is still usable if an older archive is offline.
        partial=true
        break
      }
      checkTime()
      if(rows.length>size)throw stale('장기 봉 응답 수 불일치')
      for(const row of rows){
        const b=parse(row,okx,minutes,at)
        if(!current&&!closed.length&&b.time===at){
          current={...b,closed:false}
          continue
        }
        if(b.time!==at-(closed.length+1)*width)throw stale('장기 봉 누락·중복·순서 오류')
        closed.push(b)
      }
      if(!closed.length)throw stale('최신 장기 봉 미수신')
      if(rows.length<size){exhausted=true;break}
      if(cursor===undefined&&closed.length<required&&typeof onPage==='function')
        onPage(snapshot(closed.slice().reverse(),true))
    }
    checkTime()
    let bars=closed.reverse()
    if(reusable){
      const retained=prior.filter(b=>b.time<bars[0].time)
      bars=retained.concat(bars)
      exhausted=!!seed.exhausted&&bars.length<=limit
    }
    if(bars.at(-1).closeTime!==at)throw stale('최신 장기 봉 지연')
    return snapshot(bars.slice(-limit),partial)
  }

  // Refresh the unfinished bar with an observed trade. Rebuild its cumulative
  // volume only from a complete run of 15m bars (including the active one).
  // A native snapshot and the 15m volumes cover overlapping time, so never add them.
  function live(snapshot,price,asOf=Date.now(),intradayBars=[],active15=null){
    if(!snapshot||!Number.isFinite(price)||price<=0||!Number.isSafeInteger(asOf)||
       asOf<snapshot.asOf||![1440,10080].includes(snapshot.minutes))return null
    const start=boundary(asOf,snapshot.minutes),now=boundary(asOf,15)
    if(start!==snapshot.bars?.at(-1)?.closeTime)return null
    const base=snapshot.live
    if(base&&(base.time!==start||!valid(base)))return null
    const stream=Array.isArray(intradayBars)?intradayBars:[]
    let index=stream.length-1
    if(stream[index]?.time===now&&stream[index].closed===false){
      if(!active15)active15=stream[index]
      index--
    }
    const active=active15?.time===now&&active15.closeTime===now+QUARTER&&
      active15.closed!==true&&active15.confirmed!==true&&active15.isClosed!==true&&valid(active15)
    let high=Math.max(price,base?.high??price),low=Math.min(price,base?.low??price)
    let volume=0,buy=0,open
    function include(b){
      open=b.open
      high=Math.max(high,b.high)
      low=Math.min(low,b.low)
      volume+=b.volume
      if(buy!==null)buy=size(b.buy,b.volume)?buy+b.buy:null
    }
    if(active)include(active15)
    let cursor=now
    while(cursor>start&&index>=0){
      const b=stream[index--]
      if(!valid(b)||b.time!==cursor-QUARTER||b.closeTime!==cursor||
         b.closed===false||b.confirmed===false||b.isClosed===false)break
      include(b)
      cursor-=QUARTER
    }
    const complete=active&&cursor===start
    if(!base&&!complete)return null
    const useIntraday=complete&&(!base||volume>=base.volume)
    return {time:start,closeTime:start+snapshot.minutes*60000,open:base?.open??open,
      high,low,close:price,volume:useIntraday?volume:base.volume,buy:useIntraday?buy:base.buy,closed:false}
  }
  return Object.freeze({fetch:fetchHistory,live,boundary})
})
