'use strict'
const test=require('node:test')
const assert=require('node:assert/strict')
const LongBars=require('../longbars')
const DAY=86400000,Q=900000
const monday=Date.UTC(2026,11,28)
const asOf=monday+2*DAY+12*Q
const batch=(rows,okx)=>({ok:true,json:async()=>okx?{code:'0',data:rows}:rows})
function market(venue,minutes,{now=asOf,count=Infinity,change}={}){
  const okx=venue==='okx',first=LongBars.boundary(now,minutes),step=minutes*60000
  const calls=[]
  const fetchFn=async(url,options)=>{
    const u=new URL(url),params=u.searchParams
    calls.push(url)
    assert.equal(options.credentials,'omit')
    assert.equal(options.signal.aborted,false)
    const n=Number(params.get('limit'))
    assert.ok(n>0&&n<=(okx?300:1500))
    const cut=okx?params.get('after'):params.get('endTime')
    const end=cut===null?first:Number(cut)+(okx?0:1)-step
    const out=[]
    for(let i=0;i<n;i++){
      const time=end-step*i
      if((first-time)/step>count)break
      const row=okx?[String(time),'101','104','91','100','8700','87','8700',time===first?'0':'1']:
        [time,'101','104','91','100','87',time+step-1,'8700',500,'17']
      if(change)change(row,i,calls.length)
      out.push(row)
    }
    return batch(okx?out:out.reverse(),okx)
  }
  return {calls,fetchFn}
}
test('Daily opens and Monday weekly opens are UTC (09:00 KST), including across years',()=>{
  for(const time of [monday,monday+3*DAY,monday+7*DAY-1])
    assert.equal(LongBars.boundary(time,10080),monday)
  assert.equal(LongBars.boundary(monday-1,10080),monday-7*DAY)
  assert.equal(LongBars.boundary(monday+7*DAY,10080),monday+7*DAY)
  assert.equal(LongBars.boundary(asOf,1440),monday+2*DAY)
  assert.equal(LongBars.boundary(monday-1,1440),monday-DAY)
  assert.throws(()=>LongBars.boundary(NaN,1440),RangeError)
})
for(const venue of ['binance','okx']){
  const okx=venue==='okx'
  test(venue+' daily pagination includes five years plus warmup, preserves base volume, and isolates the live bar',async()=>{
    const {fetchFn,calls}=market(venue,1440)
    const interim=[]
    const result=await LongBars.fetch(venue,'ETHUSDT',1440,{asOf,fetchFn,onPage:r=>interim.push(r)})
    assert.equal(result.bars.length,2150)
    assert.equal(result.bars[0].time,monday+2*DAY-2150*DAY)
    assert.equal(result.bars.at(-1).closeTime,monday+2*DAY)
    assert.ok(result.bars.every((b,i)=>b.time===result.bars[0].time+i*DAY&&b.closeTime<=asOf))
    assert.equal(result.live.time,result.bars.at(-1).closeTime)
    assert.equal(result.live.closed,false)
    assert.equal(result.live.volume,87)
    assert.equal(result.bars[0].buy,okx?null:17)
    assert.equal(result.partial,false)
    assert.equal(interim.length,1)
    assert.equal(interim[0].partial,true)
    assert.equal(interim[0].bars.length,okx?299:1499)
    assert.ok(calls[0].includes(okx?'instId=ETH-USDT-SWAP&bar=1Dutc':'symbol=ETHUSDT&interval=1d'))
    assert.equal(calls.length,okx?8:2)
    assert.ok(calls[1].includes(okx?'&after=':'&endTime='))
  })
  test(venue+' weekly history stops at listing and reuses closed bars on rollover, never a prior live bar',async()=>{
    const m=market(venue,10080,{count:350})
    const seed=await LongBars.fetch(venue,'BTCUSDT',10080,{...m,asOf})
    assert.ok(m.calls[0].includes(okx?'bar=1Wutc':'interval=1w'))
    assert.equal(seed.bars.length,350)
    assert.equal(seed.exhausted,true)
    assert.equal(seed.bars.at(-1).closeTime,monday)
    assert.equal(seed.live.closeTime,monday+7*DAY)
    assert.equal(LongBars.live(seed,99,monday+7*DAY),null)
    seed.live.close=101
    const now=monday+7*DAY+Q
    const next=market(venue,10080,{now,count:351})
    const updated=await LongBars.fetch(venue,'BTCUSDT',10080,{seed,...next,asOf:now})
    assert.equal(next.calls.length,1)
    assert.equal(new URL(next.calls[0]).searchParams.get('limit'),'4')
    assert.equal(updated.bars.length,351)
    assert.equal(updated.bars.at(-1).close,100)
    assert.equal(updated.bars.at(-1).closeTime,monday+7*DAY)
    assert.equal(updated.bars[0].time,seed.bars[0].time)
    assert.equal(updated.live.time,monday+7*DAY)
    assert.equal(updated.partial,false)
  })
  test(venue+' rejects stale, out-of-order and malformed candles',async()=>{
    const corrupt=[
      (r,i)=>{if(i===1)r[0]=monday-2*7*DAY},
      (r,i)=>{if(!i)r[okx?8:6]=okx?'1':monday+7*DAY},
      (r,i)=>{if(i===1)r[okx?8:6]=okx?'0':monday},
      (r,i)=>{if(i===1)r[3]='105'},
      (r,i)=>{if(!i)r[okx?6:5]='-1'},
      (r,i)=>{if(i===2)r[4]=''}
    ]
    for(const change of corrupt){
      const m=market(venue,10080,{count:340,change})
      await assert.rejects(LongBars.fetch(venue,'BTCUSDT',10080,{...m,asOf}),e=>e.stale===true)
    }
  })
}
test('Rejects unsupported inputs, cancellation, rate limiting and malformed payloads',async()=>{
  const invalid=()=>{throw Error('must not call API')}
  for(const args of [['unknown','ETHUSDT',1440],['binance','LTCUSDT',1440],['okx','BTCUSDT',123]])
    await assert.rejects(LongBars.fetch(...args,{fetchFn:invalid}),RangeError)
  const act=options=>LongBars.fetch('okx','BTCUSDT',1440,options)
  const controller=new AbortController()
  controller.abort()
  await assert.rejects(act({signal:controller.signal,fetchFn:invalid}),{name:'AbortError'})
  await assert.rejects(act({fetchFn:async()=>({ok:false,status:429,headers:{get:()=> '45'}})}),{status:429,retryMs:45000})
  await assert.rejects(act({fetchFn:async()=>batch([],true)}),{stale:true})
})
test('Only a verified recent page may be retained if an older archive is unavailable',async()=>{
  const m=market('okx',1440)
  const fetchFn=(url,options)=>url.includes('after=')?Promise.reject(Error('offline')):m.fetchFn(url,options)
  const partial=await LongBars.fetch('okx','ETHUSDT',1440,{asOf,fetchFn})
  assert.equal(partial.partial,true)
  assert.equal(partial.bars.length,299)
  assert.equal(partial.bars.at(-1).closeTime,LongBars.boundary(asOf,1440))
  const next=await LongBars.fetch('okx','BTCUSDT',1440,{asOf,seed:partial,...market('okx',1440)})
  assert.equal(next.bars.length,2150)
  assert.equal(next.symbol,'BTCUSDT')
})
test('Live daily and weekly prices, wicks and volume use intraday observations once and leave history unchanged',async()=>{
  const start=monday,now=start+2*Q+100
  const bars=[0,1,2].map(i=>({time:start+i*Q,closeTime:start+(i+1)*Q,
    open:i===0?101:100,high:i===1?106:102,low:i===2?90:95,close:101,volume:35,buy:15}))
  const history=bars.slice(0,2),active=bars.at(-1)
  for(const minutes of [1440,10080]){
    const snap=await LongBars.fetch('binance','BTCUSDT',minutes,{...market('binance',minutes,{now}),asOf:now,limit:300})
    const copy=structuredClone(snap)
    const live=LongBars.live(snap,104,now,history,active)
    assert.equal(live.close,104)
    assert.equal(live.high,106)
    assert.equal(live.low,90)
    assert.equal(live.time,start)
    assert.equal(live.volume,105)
    assert.equal(live.buy,45)
    assert.deepEqual(live,LongBars.live(snap,104,now,[...history,{...active,closed:false}]))
    assert.equal(LongBars.live(snap,109,now,history,active).high,109)
    assert.equal(LongBars.live(snap,89,now,history,active).low,89)
    assert.equal(LongBars.live(snap,105,now,history.slice(1),active).volume,snap.live.volume)
    assert.equal(LongBars.live(snap,105,now-1),null)
    assert.equal(LongBars.live(snap,null,now),null)
    assert.deepEqual(snap,copy)
    assert.equal(LongBars.live({...snap,live:null},105,now,history,active).volume,105)
    assert.equal(LongBars.live({...snap,live:null},105,now,history.slice(1),active),null)
  }
})
