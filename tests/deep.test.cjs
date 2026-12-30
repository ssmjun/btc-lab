'use strict'
const assert = require('node:assert/strict')
const test = require('node:test')
const Deep = require('../deep')
const end = Date.UTC(2022,0,1)
const minute = 60000

function server(edit = () => {}) {
  const calls = []
  const fetchFn = async (url, opts) => {
    const {hostname,pathname,searchParams:q} = new URL(url)
    const okx = hostname === 'www.okx.com'
    const count = Number(q.get('limit')), bar = q.get(okx ? 'bar':'interval')
    const step = ({'15m':15,'1H':60,'4H':240,'1h':60,'4h':240})[bar] * minute
    const until = okx ? Number(q.get('after')) : Number(q.get('endTime')) + 1
    const start = until - count*step
    assert.equal(opts.credentials,'omit')
    assert.equal(opts.signal.aborted,false)
    assert.equal(pathname, okx ? '/api/v5/market/history-candles':'/fapi/v1/klines')
    if (okx) {
      assert.match(q.get('instId'), /^(BTC|ETH)-USDT-SWAP$/)
      assert(['15m','1H','4H'].includes(bar))
      assert(count<=300)
    } else {
      assert.equal(hostname,'fapi.binance.com')
      assert.match(q.get('symbol'),/^(BTC|ETH)USDT$/)
      assert(['15m','1h','4h'].includes(bar))
      assert.equal(Number(q.get('startTime')), start)
    }
    calls.push({start,until,count,okx})
    const rows = Array.from({length:count}, (_,i) => {
      const time = start + (okx ? count-1-i : i)*step
      return okx ?
        [String(time),'101','108','98','103','4000','40','4120','1'] :
        [time,'101','108','98','103','40',time+step-1,'4120',110,'23.4']
    })
    edit(rows,calls)
    return {ok:true,json:async()=>okx?{code:'0',data:rows}:rows}
  }
  return {fetchFn,calls}
}

test('Exact UTC half-open windows, 5y lookback plus warm-up and base volumes from both venues', async () => {
  for (const venue of ['binance','okx']) for (const m of [15,60,240]) {
    const {fetchFn,calls}=server()
    const step=m*minute
    const bars=await Deep.fetch(venue,'BTCUSDT',m,{fetchFn,end,limit:1500})
    assert.equal(calls.length,venue==='okx'?5:1)
    assert.equal(bars.length,1500)
    for (let i=0;i<bars.length;i++) {
      const t=end-(1500-i)*step
      assert.deepEqual(bars[i],{time:t,closeTime:t+step,open:101,high:108,low:98,
        close:103,volume:40,buy:venue==='okx'?null:23.4})
    }
    assert.equal(Deep.boundary(end+step-1,m),end)
  }
})

test('Bidirectional pan reuses overlap, isolates instruments and never shares mutable candle references', async () => {
  const {fetchFn,calls}=server()
  const get=(at,venue='binance',pair='ETHUSDT',m=15)=>Deep.fetch(venue,pair,m,{end:at,limit:250,fetchFn})
  const step=15*minute
  const first=await get(end)
  first.at(-1).close = 0
  const prior=await get(end-20*step)
  assert.equal(prior.at(-1).closeTime,end-20*step)
  const next=await get(end+6*step)
  assert.equal(next[243].close,103)
  await get(end)
  assert.deepEqual(calls.map(x=>x.count),[250,20,6])
  await get(end,'binance','BTCUSDT')
  await get(end,'okx')
  await get(end,'binance','ETHUSDT',60)
  assert.equal(calls.length,6)
  const other=server()
  await Deep.fetch('binance','ETHUSDT',15,{end,limit:250,fetchFn:other.fetchFn})
  assert.equal(other.calls.length,1)
})

test('Rejects incomplete, mixed, duplicated, unconfirmed and malformed history before caching',async()=>{
  for (const [venue,edit] of [
    ['binance',rows=>{rows.pop()}],
    ['binance',rows=>{rows[4]=rows[3]}],
    ['binance',rows=>{rows[2][6]++}],
    ['binance',rows=>{rows[0][5]=-2}],
    ['okx',rows=>{rows[3][8]='0'}],
    ['okx',rows=>{rows[2][2]='90'}],
    ['okx',rows=>{rows[3][6]=''}],
    ['okx',rows=>{rows[0][0]=String(end)}]
  ]){
    const {fetchFn,calls}=server((rows,log)=>{if(log.length===1) edit(rows)})
    const read=()=>Deep.fetch(venue,'BTCUSDT',60,{end,limit:24,fetchFn})
    await assert.rejects(read(),{stale:true})
    assert.equal((await read()).length,24)
    assert.equal(calls.length,2)
  }
})

test('The provider cannot be asked for a future close, unaligned endpoint or invalid symbol',async()=>{
  const {fetchFn,calls}=server()
  const opts={end,fetchFn}
  for(const [v,s,m,o={}] of [
    ['binance','BTCUSDT',15,{end:Deep.boundary(Date.now(),15)+15*minute}],
    ['binance','BTCUSDT',60,{end:end-1}],
    ['binance','BTCUSDT',240,{limit:1501}],
    ['okx','BTCUSDT',60,{limit:0}],
    ['okx','BTCUSDT',30],
    ['okx','BTCUSD',15],
    ['other','ETHUSDT',60]
  ])await assert.rejects(Deep.fetch(v,s,m,{...opts,...o}),RangeError)
  assert.equal(calls.length,0)
})

test('Cancel a page, stop subsequent OKX requests, retry with the same cache, expose rate limits',async()=>{
  const ctl=new AbortController()
  const {fetchFn,calls}=server((rows,log)=>{if(log.length===1)ctl.abort()})
  const page=()=>Deep.fetch('okx','ETHUSDT',15,{end,signal:ctl.signal,fetchFn})
  await assert.rejects(page(),{name:'AbortError'})
  await assert.rejects(page(),{name:'AbortError'})
  assert.equal(calls.length,1)
  const bars=await Deep.fetch('okx','ETHUSDT',15,{end,fetchFn})
  assert.equal(bars.length,1000)
  assert.equal(calls.length,5)
  await assert.rejects(Deep.fetch('binance','BTCUSDT',15,{end,
    fetchFn:async()=>({ok:false,status:429,headers:{get:()=>200}})}), {status:429,retryMs:200000})
  await assert.rejects(Deep.fetch('okx','BTCUSDT',15,{end,
    fetchFn:async()=>({ok:true,status:200,json:async()=>({code:'50011'})})}), {status:429,retryMs:30000})
})
