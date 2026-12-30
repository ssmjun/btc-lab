'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const Wire = require('../wire')
const { symbols, frames, grid, boundary } = require('../stream')
const BTC = 'BTCUSDT', ETH = 'ETHUSDT'
const edge = Date.UTC(2026,11,30,0,0,0), quarter = 900000
const id = s => s.slice(0,3) + '-USDT-SWAP'
const tf = {15:'15m',60:'1H',240:'4H'}
const interval = m => tf[m].toLowerCase()
const okTrade = (t,px='103',tradeId='10') => ({arg:{channel:'trades',instId:id(BTC)},
  data:[{instId:id(BTC),ts:String(t),px,tradeId,sz:'15',side:'sell'}]})
function packet(venue,s,m,now,done=false) {
  const width=m*60000
  const time=boundary(now,m)-(done?width:0)
  if(venue==='okx') return {arg:{channel:'candle'+tf[m],instId:id(s)},
    data:[[String(time),'101','108','99','103','3050','30.5','3150.5',done?'1':'0']]}
  return {stream:s.toLowerCase()+'@kline_'+interval(m),data:{s,e:'kline',E:now,
    k:{s,i:interval(m),t:time,T:time+width-1,o:'101',h:'108',l:'99',c:'103',v:'30.5',V:'14.75',x:done}}}
}
function candle(venue,s,m,now,done=false){
  const d=Wire.decode(venue,packet(venue,s,m,now,done),now)
  assert.equal(d.length,1)
  return d[0]
}
function history(venue,at){
  return {venue,asOf:at-1,active:grid(()=>null),bars:grid((s,m)=>[
    {time:boundary(at-1,m)-m*60000,open:95,high:100,low:94,close:98,volume:4,buy:null}])}
}

test('All subscriptions use USD-margined perpetual symbols and routed market streams',()=>{
  const [pub,biz]=Wire.endpoints('okx')
  assert.equal(pub.url,'wss://ws.okx.com/ws/v5/public')
  assert.equal(biz.url,'wss://ws.okx.com/ws/v5/business')
  assert.deepEqual(pub.sub.args,symbols.map(s=>({channel:'trades',instId:id(s)})))
  assert.deepEqual(biz.sub.args,symbols.flatMap(s=>frames.map(m=>({channel:'candle'+tf[m],instId:id(s)}))))
  const url=new URL(Wire.endpoints('binance')[0].url)
  assert.equal(url.origin+url.pathname,'wss://fstream.binance.com/market/stream')
  assert.deepEqual(url.searchParams.get('streams').split('/').sort(),symbols.flatMap(s=>
    ['aggTrade','kline_15m','kline_1h','kline_4h'].map(k=>s.toLowerCase()+'@'+k)).sort())
})
test('Decode multiple OKX trades and Binance trades by exchange timestamp, side and ID',()=>{
  const a=okTrade(edge)
  a.data.push(okTrade(edge+2,'102','11').data[0])
  assert.deepEqual(Wire.decode('okx',a,edge+2),[
    {s:BTC,price:103,ts:edge,id:'10',side:'sell',size:15},{s:BTC,price:102,ts:edge+2,id:'11',side:'sell',size:15}])
  const b={stream:'ethusdt@aggTrade',data:{e:'aggTrade',s:ETH,E:edge+200,T:edge,p:'101.2',a:98,m:false}}
  assert.deepEqual(Wire.decode('binance',b,edge+500),[{s:ETH,price:101.2,ts:edge,id:'98',side:'buy',size:null}])
  for(const bad of [okTrade(edge-15001),okTrade(edge+3001),okTrade(edge,'0'),okTrade(edge,'Infinity'),
    okTrade(edge,'101','broken'),{...a,arg:{instId:'LTC-USDT-SWAP',channel:'trades'}},b,null])
    assert.deepEqual(Wire.decode('okx',bad,edge),[])
})
test('Candle timestamps are exclusive at close, volumes are in coins, bad confirmations are discarded',()=>{
  for(const venue of ['okx','binance'])for(const s of symbols)for(const m of frames)for(const done of [true,false]){
    const e=candle(venue,s,m,edge,done)
    assert.equal(e.s,s);assert.equal(e.m,m);assert.equal(e.done,done)
    assert.deepEqual(e.bar,{time:done?edge-m*60000:edge,closeTime:done?edge:edge+m*60000,
      open:101,high:108,low:99,close:103,volume:30.5,buy:venue==='okx'?null:14.75})
  }
  const ok=packet('okx',BTC,15,edge)
  for(const [i,v] of [[8,undefined],[8,'true'],[8,'1'],[0,edge+1],[2,98],[3,104],[6,-3]]){
    const p=structuredClone(ok);p.data[0][i]=v;assert.deepEqual(Wire.decode('okx',p,edge),[])
  }
  for(const changes of [{x:undefined},{x:'false'},{x:true},{T:edge+quarter},{i:'1d'},{v:'NaN'}]){
    const bn=packet('binance',BTC,15,edge)
    Object.assign(bn.data.k,changes)
    assert.deepEqual(Wire.decode('binance',bn,edge),[])
  }
})
test('Trade order is monotonic, per-symbol, and handles same-ms IDs beyond Number precision',()=>{
  const b=Wire.book('okx'),now=edge+1234
  const e={s:BTC,ts:now,id:'9007199254740992',price:99,side:'buy'}
  assert(b.accept(e,now))
  assert(!b.accept({...e,ts:now-1,id:'9007199254741000'},now))
  assert(!b.accept(e,now))
  assert(b.accept({...e,id:'9007199254740993',price:104},now))
  assert(!b.accept(e,now))
  assert(b.accept({...e,s:ETH,price:25},now))
  assert.equal(b.quote(BTC,now).price,104);assert.equal(b.quote(ETH,now).price,25)
  assert.equal(b.counts[BTC],2)
})
test('Live price wins over candle close without double-counting volume; stale prices expire',()=>{
  const b=Wire.book('okx')
  for(const m of frames) b.accept(candle('okx',BTC,m,edge),edge)
  b.accept({s:BTC,ts:edge+10,price:110,id:'1'},edge+10)
  for(const m of frames){
    const a=b.active(BTC,m,null,edge+11)
    assert.equal(a.close,110);assert.equal(a.high,110);assert.equal(a.volume,30.5)
  }
  b.accept({s:BTC,ts:edge+20,price:96,id:'2'},edge+20)
  assert.equal(b.active(BTC,15,null,edge+20).low,96)
  assert.equal(b.quote(BTC,edge+6019).price,96)
  assert.equal(b.quote(BTC,edge+6020).price,103)
  assert.equal(b.quote(BTC,edge+9000),null)
  assert.equal(b.active(BTC,15,null,edge+10000),null)
  const t=edge+quarter-1
  b.accept({s:BTC,ts:t,price:113,id:'3'},t)
  assert.equal(b.quote(BTC,t+1),null)
  assert.equal(b.active(BTC,15,b.current[BTC][15].bar,t+1),null)
})
test('Reject older or lower-volume candle updates; final bars cannot reopen',()=>{
  const b=Wire.book('binance')
  const previous=candle('binance',BTC,15,edge-1000)
  assert(b.accept(previous,edge-1000))
  assert(!b.accept({...previous,ts:edge-2000},edge))
  assert(!b.accept({...previous,ts:edge-100,bar:{...previous.bar,volume:20}},edge))
  b.accept(candle('binance',BTC,15,edge,true),edge)
  assert(!b.accept({...previous,ts:edge+100},edge+100))
  assert.equal(b.counts[BTC],1)
  assert.equal(b.received[BTC],edge-1000)
})
for(const venue of ['okx','binance']){
 test(venue+' advances all nine completed series atomically at UTC midnight',()=>{
    const b=Wire.book(venue),base=history(venue,edge)
    const all=symbols.flatMap(s=>frames.map(m=>candle(venue,s,m,edge,true)))
    const missing=all.pop()
    for(const e of all)b.accept(e,edge)
    for(const s of symbols)for(const m of frames)b.accept(candle(venue,s,m,edge),edge)
    assert.equal(b.completed(base,edge),null,'missing final must require backfill')
    assert(b.accept(missing,edge))
    assert.equal(b.completed(base,edge-1),null)
    assert.equal(b.completed({...base,venue:'different'},edge),null)
    assert.equal(b.completed(base,edge+quarter),null,'a skipped close needs historical REST data')
    const next=b.completed(base,edge)
    for(const s of symbols)for(const m of frames){
      assert.equal(next.bars[s][m].length,2)
      assert.equal(next.bars[s][m].at(-1).time,edge-m*60000)
      assert.equal(next.active[s][m].time,edge)
      assert.equal(base.bars[s][m].length,1)
    }
    assert.equal(b.completed(next,edge+500),null,'no double close')
 })
 test(venue+' only requires quarter-hour confirmations on intermediate boundaries',()=>{
   const at=edge+quarter,b=Wire.book(venue),base=history(venue,at)
   for(const s of symbols)b.accept(candle(venue,s,15,at,true),at)
   const next=b.completed(base,at)
   for(const s of symbols){
     assert.equal(next.bars[s][15].length,2)
     for(const m of [60,240])assert.equal(next.bars[s][m],base.bars[s][m])
   }
 })
}

function socketFixture(t){
  t.mock.timers.enable({apis:['Date','setTimeout','setInterval'],now:edge})
  t.mock.method(Math,'random',()=>0)
  const sockets=[],events=[]
  class FakeSocket{
    constructor(url){this.url=url;this.readyState=0;this.sent=[];sockets.push(this)}
    open(){this.readyState=1;this.onopen()}
    send(data){assert.equal(this.readyState,1);this.sent.push(data)}
    message(data){this.onmessage({data:typeof data==='string'?data:JSON.stringify(data)})}
    close(){this.readyState=3;this.onclose()}
  }
  const wire=Wire.listen('okx',e=>events.push(e),FakeSocket)
  return {sockets,events,wire,tick:n=>t.mock.timers.tick(n)}
}
test('Reconnect once after duplicate failures, ignore late events, cancel pending retries on close',t=>{
  const {sockets,events,wire,tick}=socketFixture(t)
  const [old,other]=sockets
  old.open();other.open()
  old.message('bad JSON');old.message('pong')
  old.message(okTrade(Date.now()))
  old.onerror();old.onclose()
  tick(999);assert.equal(sockets.length,2)
  tick(1);assert.equal(sockets.length,3)
  const fresh=sockets[2];fresh.open()
  old.message(okTrade(Date.now(),'111','11'))
  assert.equal(events.length,1)
  fresh.message(okTrade(Date.now(),'107','12'))
  assert.equal(events.length,2);assert.equal(wire.quote(BTC).price,107)
  fresh.onerror();wire.close();wire.close()
  fresh.message(okTrade(Date.now(),'117','13'))
  tick(60000)
  assert.equal(events.length,2);assert.equal(sockets.length,3)
  assert(sockets.every(s=>s.readyState===3))
})
test('OKX pings idle channels, honors pong, and reconnects only the silent socket',t=>{
  const {sockets,wire,tick}=socketFixture(t)
  const [a,b]=sockets
  a.open();b.open()
  assert.deepEqual(JSON.parse(a.sent[0]),Wire.endpoints('okx')[0].sub)
  for(let n=0;n<5;n++)tick(3000)
  assert.equal(a.sent.at(-1),'ping');assert.equal(b.sent.at(-1),'ping')
  a.message('pong')
  for(let n=0;n<3;n++)tick(3000)
  tick(1000)
  assert.equal(sockets.length,3);assert.equal(a.readyState,1);assert.equal(b.readyState,3)
  wire.close()
})

test('Rolling trade activity is size weighted, rejects duplicates and resets after a disconnect',()=>{
 const data=Wire.book('okx')
 const sell={s:BTC,ts:edge,id:'1',price:100,size:4,side:'sell'}
 data.accept(sell,edge)
 data.accept(sell,edge)
 data.accept({...sell,side:'buy',price:101,ts:edge+1000,id:'2',size:1},edge+1000)
 const x=data.tapes[BTC].read(edge+1500)
 assert.equal(x.buyPct,20)
 assert.equal(x.first,100)
 assert.equal(x.last,101)
 assert.equal(data.tapes[ETH].read(edge+1500),null)
 assert.equal(data.tapes[BTC].read(edge+12000),null)
 data.accept({...sell,ts:edge+13000,id:'3'},edge+13000)
 assert.equal(data.tapes[BTC].read(edge+13000).elapsed,0)
 assert.equal(data.tapes[BTC].read(edge+13000).buyPct,0)
})

test('A close in transit keeps the last quote separate from the new bar and expires',()=>{
  const b=Wire.book('binance')
  b.accept({s:BTC,ts:edge-50,price:109,id:'1'},edge-40)
  assert.equal(b.settling(BTC,edge+150).price,109)
  assert.equal(b.active(BTC,15,null,edge+150),null)
  b.accept(candle('binance',BTC,15,edge+200,true),edge+200)
  assert.equal(b.settling(BTC,edge+210).price,103)
  assert.equal(b.settling(BTC,edge+6000),null)
  b.accept({s:BTC,ts:edge+300,price:107,id:'2'},edge+301)
  assert.equal(b.settling(BTC,edge+310),null)
  assert.equal(b.quote(BTC,edge+310).price,107)
  assert.equal(b.settling(ETH,edge+310),null)
})
