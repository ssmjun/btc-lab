'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const OKX=require('../okx'),Stream=require('../stream'),Indicators=require('../indicators')
require('../observation')
const seed=globalThis.OBSERVATION
const n=900000
function market(t,elapsed=0){
 const state={time:seed.asOf+elapsed,calls:[],bad:false}
 t.mock.method(Date,'now',()=>state.time)
 t.mock.method(globalThis,'fetch',async url=>{
  const u=new URL(url),q=u.searchParams
  const ok=data=>({ok:true,json:async()=>({code:'0',data})})
  assert.equal(u.hostname,'www.okx.com')
  state.calls.push(u)
  if(u.pathname.endsWith('/time'))return ok([{ts:String(state.time)}])
  const name=q.get('instId')
  assert(['BTC-USDT-SWAP','ETH-USDT-SWAP','SOL-USDT-SWAP'].includes(name))
  const s=name.slice(0,3)+'USDT',m={15:15,'15m':15,'1H':60,'4H':240}[q.get('bar')]
  assert(m)
  const span=m*60000,edge=Stream.boundary(state.time,m)
  const last=q.has('after')?Number(q.get('after'))-span:edge
  const a=seed.raw[s][m]
  return ok(Array.from({length:+q.get('limit')},(_,idx)=>{
   const time=last-idx*span
   const [,o,h,l,c,v]=a.find(row=>row[0]===time)||[time,600,640,590,618,77]
   return [time,o,h,l,c,123,v,456,time===edge||idx===1&&state.bad?'0':'1'].map(String)
  }))
 })
 return state
}
test('Warm startup refreshes the overlap and adds a close with one request per series and the clock',async t=>{
 const state=market(t,n)
 const data=await OKX.fetchMarket('history',seed)
 assert.equal(state.calls.length,1+Stream.symbols.length*Stream.frames.length)
 const base=Stream.merge(data)
 for(const s of Stream.symbols)for(const m of Stream.frames){
  const a=base.bars[s][m]
  assert.equal(a.length,1000)
  assert.equal(a.at(-1).time+m*60000,Stream.boundary(state.time,m))
  if(m===15)assert.equal(a.at(-1).close,618)
  assert(Number.isFinite(Indicators.native(a,m).at(-1).ma240))
 }
})
test('A pulse update changes only the running bars and cannot cross a quarter-hour',async t=>{
 const state=market(t)
 const base=Stream.merge(seed),pulse=await OKX.fetchMarket('pulse')
 const live=OKX.advance(pulse,base)
 assert.equal(state.calls.length,1+Stream.symbols.length)
 assert.equal(base.bars,live.bars)
 for(const s of Stream.symbols)for(const m of Stream.frames){
    const a=live.active[s][m]
    assert.equal(a.close,618)
    assert.equal(a.closeTime-a.time,m*60000)
    const subset=base.bars[s][15].filter(b=>b.time>=a.time)
    assert.equal(a.volume,77+subset.reduce((v,b)=>v+b.volume,0))
 }
 assert.throws(()=>OKX.advance({...pulse,asOf:state.time+n},base),{rollover:true})
 assert.throws(()=>OKX.advance({...pulse,asOf:state.time-1},base))
 assert.throws(()=>OKX.advance({...pulse,venue:'binance'},base))
 assert.throws(()=>Stream.merge({...seed,venue:'binance'},base))
})
test('Incomplete native closes cannot be used even if a snapshot is available',async t=>{
 const state=market(t)
 state.bad=true
 await assert.rejects(OKX.fetchMarket('history',seed),{stale:true})
})
test('Taker splits are assigned only to complete, aligned and reconciled periods',()=>{
 const a=[{time:0,closeTime:4*n,volume:20,buy:null}]
 const taker=[1,2,3,4].map(k=>[k*n,2,3])
 assert.equal(OKX.attach(a,{taker}).at(-1).buyPct,60)
 assert.equal(OKX.attach(a,{taker:taker.slice(1)}),a)
 assert.equal(OKX.attach(a,{taker:[...taker,[4*n,1,1]]}),a)
 assert.equal(a.at(-1).buy,null)
})

function mockPublicFlow(t, response) {
 const edge = Math.floor(seed.asOf / n) * n, now = edge + 43000
 const paths = []
 t.mock.method(Date,'now',()=>now)
 t.mock.method(globalThis,'fetch',async (href,options)=>{
   const u=new URL(href)
   paths.push(u.pathname)
   assert.equal(u.origin,'https://www.okx.com')
   assert.equal(options.credentials,'omit')
   const id=u.searchParams.get('instId')
   const ok=data=>({ok:true,json:async()=>({code:'0',data})})
   if(u.pathname==='/api/v5/public/time')return ok([{ts:String(now)}])
   assert(['BTC-USDT-SWAP','ETH-USDT-SWAP','SOL-USDT-SWAP'].includes(id))
   if(u.pathname==='/api/v5/public/open-interest'){
     assert.equal(u.searchParams.get('instType'),'SWAP')
     return ok(response('oi',id,now,edge))
   }
   if(u.pathname==='/api/v5/public/funding-rate-history'){
     assert.equal(u.searchParams.get('limit'),'60')
     return ok(response('funding',id,now,edge))
   }
   throw Error('Unexpected market request')
 })
 return {paths,now,edge}
}

test('Public flow keeps live coin OI separate from closed history and filters settlement times',async t=>{
 const {paths,now,edge}=mockPublicFlow(t,(kind,instId,now,edge)=>{
   if(kind==='oi')return [
     {instId,oi:'5000',oiCcy:'13.5',ts:String(now-250)},
     {instId,oi:'1000',oiCcy:'1.1',ts:String(edge)},
     {instId:'other',oiCcy:'800',ts:String(now)}
   ]
   const rate=(fundingTime,realizedRate)=>({instId,fundingTime,realizedRate})
   return [
     rate(edge+1,'0.5'), rate(edge,'0.00001'), rate(edge-8*3600000,'-0.00002'),
     rate(edge-123,'bad'), rate(edge-222,'0.01'), rate(edge-222,'0.03'),
     {instId,fundingTime:edge-333,fundingRate:'0.99'},
     {instId:'other',fundingTime:edge-444,realizedRate:'0.99'}
   ]
 })
 const result=await OKX.fetchMarket('flow')
 assert.equal(paths.length,1+Stream.symbols.length*2)
 assert(paths.every(p=>p.startsWith('/api/v5/public/')))
 assert.equal(result.venue,'okx')
 assert.equal(result.asOf,now)
 for(const symbol of Stream.symbols)assert.deepEqual(result.flows[symbol],{
   oi:[],taker:[],currentOi:{time:now-250,value:13.5},
   funding:[[edge-8*3600000,-0.00002],[edge,0.00001]]
 })
})

test('An OI timestamp exactly on a close never creates an hourly comparison',async t=>{
 const {edge}=mockPublicFlow(t,(kind,instId,now,edge)=>{
   if(kind==='funding')throw Error('funding not yet available')
   return [{instId,ts:edge,oiCcy:'19.2'}]
 })
 const flow=(await OKX.fetchMarket('flow')).flows.BTCUSDT
 assert.deepEqual(flow,{oi:[],taker:[],funding:[],currentOi:{time:edge,value:19.2}})
})

test('A blocked, stale or malformed current sample does not remove valid funding',async t=>{
 const {edge}=mockPublicFlow(t,(kind,instId,now,edge)=>{
   if(kind==='funding')return [{instId,fundingTime:edge,realizedRate:'0'}]
   if(instId.startsWith('BTC'))throw Error('network unavailable')
   return [
     {instId,ts:now,oi:'5000'},
     {instId,ts:now-60001,oiCcy:'1'},
     {instId,ts:now+3001,oiCcy:'2'},
     {instId,ts:now,oiCcy:'-4'},
     {instId,ts:now,oiCcy:'NaN'},
     null
   ]
 })
 const {flows}=await OKX.fetchMarket('flow')
 for(const s of Stream.symbols)assert.deepEqual(flows[s],{
   oi:[],taker:[],funding:[[edge,0]],currentOi:null
 })
})
