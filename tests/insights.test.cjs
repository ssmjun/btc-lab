'use strict'
const test = require('node:test')
const assert = require('node:assert/strict')
const {read} = require('../insights')
const {native} = require('../indicators')
const Flow = require('../flow')
const step = 900000, end = 100*step
const bar = (i=0, extra={}) => ({
  time:end-(i+1)*step, closeTime:end-i*step,open:99,high:102,low:98,close:101,
  volume:100,buy:60,buyPct:60,priorHigh:105,priorLow:90,ma20:100,ma60:99,ma120:110,
  ma240:90,atr:2,rsi:56,vwap:100,relativeVolume:1.1,...extra
})
const options = {type:'sma',minutes:15,digits:2,flow:{
  oi:1200,oiChange1h:2,fundingTime:end-step,fundingPct:0.01
},change1h:0.5}

test('Distance uses the chosen average and volatility, with a separate interpretation for each line',()=>{
  const bars = [bar(1,{ma20:99.5}),bar()]
  const out = read(bars,options)
  assert.match(out.moving,/SMA 20\(100\.00\).*0\.50 ATR 위.*아래로 마감/)
  assert.match(out.spread,/더 벌어져/)
  assert.match(out.byPeriod[20],/지지/)
  assert.match(out.byPeriod[120],/반등/)
  assert.match(out.byPeriod[240],/눌림/)
  assert.match(read([bar(1),bar(0,{ma20:99.6})],options).spread,/좁아져/)
  assert.match(read([bar(1),bar(0,{ma20:97})],options).spread,/하향 돌파/)
  assert.match(read([bar(0,{ma20:101.3})],options).moving,/부근/)
  assert.match(read([bar(0,{ma20:107})],{...options,type:'ema',digits:1}).moving,/EMA 20\(107\.0\).*3.00 ATR 아래.*반등/)
  assert.doesNotMatch(read([bar(0,{atr:0})],options).moving,/ATR/)
})

test('Momentum flags conflicting or unconfirmed evidence and respects confirmed divergence pivots',()=>{
  const momentum = extra => read([bar(0,extra)],options).momentum
  assert.match(momentum({rsi:40}),/50 아래.*50 위/)
  assert.match(momentum({rsi:73}),/RSI만으로/)
  assert.match(momentum({relativeVolume:0.6}),/평균에 못 미쳐/)
  assert.match(momentum({vwap:null}),/보류/)
  const div = {kind:'bearish',confirmedAt:end,age:0,to:{price:130}}
  assert.match(momentum({divergence:div}),/130\.00 위.*무효/)
  assert.match(momentum({divergence:{...div,kind:'bullish',to:{price:80}}}),/80\.00 아래.*무효/)
  for (const override of [{confirmedAt:end+1},{age:11},{to:null}])
    assert.doesNotMatch(momentum({divergence:{...div,...override}}),/다이버전스/)
})

test('Long momentum describes confirmed RSI, volume and divergence without a daily-reset VWAP',()=>{
  for(const minutes of [1440,10080]){
    const monday=Date.UTC(2026,11,28), step=minutes*60000
    const prev=bar(1,{time:monday-step,closeTime:monday,rsi:48,vwap:null})
    const current=bar(0,{time:monday,closeTime:monday+step,vwap:null})
    const explain=extra=>read([prev,{...current,...extra}],{minutes}).momentum
    const crossing=explain({rsi:53,relativeVolume:0.5})
    assert.match(crossing,minutes===1440?/일봉 RSI/:/주봉 RSI/)
    assert.match(crossing,/50 위로 올라.*거래량/)
    assert.match(explain({rsi:49}),/50에 가까워/)
    assert.match(explain({rsi:25}),/RSI만으로 반전/)
    assert.match(explain({rsi:50}),/50을 벗어나는/)
    assert.match(explain({rsi:null}),/15개/)
    const divergence={kind:'bullish',confirmedAt:monday+step,age:0,to:{price:87}}
    assert.match(explain({divergence}),/87.0 아래.*무효/)
    assert.doesNotMatch(crossing+explain({rsi:40})+explain({rsi:null}),/VWAP|undefined|NaN|확률/)
  }
})

test('Candle takeaways prioritize range breaks and failed attempts over wick ratios',()=>{
  const candle = extra => read([bar(0,extra)],options).candle
  assert.match(candle({priorHigh:100}),/100\.00 이하.*돌파가 무산/)
  assert.match(candle({priorHigh:101}),/101\.00 위 마감/)
  assert.match(candle({priorLow:99}),/99\.00 아래 마감/)
  assert.match(candle({priorLow:99,priorHigh:101}),/양쪽/)
  assert.match(candle({low:90}),/아랫꼬리/)
  assert.match(candle({high:105}),/윗꼬리/)
  assert.match(candle({open:101,low:100}),/몸통이 작아/)
  assert.match(candle({open:101,high:101,low:101}),/가격 변화가 없어/)
})

test('One-hour pressure is volume weighted and never inferred from incomplete or four-hour tape',()=>{
  const rows = [bar(3),bar(2),bar(1),bar(0,{volume:1000,buy:10,buyPct:1})]
  const weighted = read(rows,options)
  assert.match(weighted.flow,/매수호가에 바로 판 비중.*엇갈립/)
  assert.match(weighted.taker,/매수호가.*바로 판 비중.*시가를 밑돌지/)
  assert.match(read([bar(3),bar(2),bar(1),bar()],options).flow,/매도호가에 바로 산 비중.*뒷받침/)
  assert.match(read([bar(0,{time:end-4*step})],{...options,minutes:60}).flow,/매도호가에 바로 산 비중/)
  for (const partial of [rows.slice(1),[bar(4),...rows.slice(1)],[bar(3,{buy:null}),...rows.slice(1)]])
    assert.doesNotMatch(read(partial,options).flow,/호가에 바로/)
  assert.doesNotMatch(read(rows,{...options,minutes:240}).flow,/호가에 바로/)
})

test('Aggressive buyers take the ask, sellers take the bid, and neither implies more total buyers or sellers',()=>{
  const explanation = (buyPct,open=99) => read([bar(0,{buyPct,open})],options).taker
  assert.match(explanation(55),/파는 쪽.*매도호가.*바로 산 비중.*고점을 높이/)
  assert.match(explanation(100,102),/매도호가.*바로 산 비중.*시가를 넘지/)
  assert.match(explanation(45,102),/사는 쪽.*매수호가.*바로 판 비중.*저점을 낮추/)
  assert.match(explanation(0),/매수호가.*바로 판 비중.*저점 이탈/)
  for(const buyPct of [46,50,54])assert.match(explanation(buyPct),/비중이 비슷/)
  for(const buyPct of [-1,null,101,NaN])assert.match(explanation(buyPct),/확인할 수 없/)
  for(const buyPct of [0,45,50,55,100]) {
    const candles = [bar(0,{time:end-4*step,buy:buyPct,buyPct})]
    const {taker,flow} = read(candles,{...options,minutes:60,change1h:-1})
    assert.doesNotMatch(taker+flow,/매[수도] (주도|우위)|매[수도]가 많/)
    if(buyPct<=45)assert.match(flow,/매수호가에 바로 판 비중.*하락 흐름/)
    if(buyPct>=55)assert.match(flow,/매도호가에 바로 산 비중.*하락과 엇갈립/)
  }
})

test('Flow distinguishes declining contracts, stale settlement, and missing evidence',()=>{
  const at = flow => read([bar()],{...options,flow:{...options.flow,...flow}})
  assert.match(at({oiChange1h:-0.7}).flow,/포지션 정리/)
  assert.match(at({oiChange1h:0.001}).oi,/비슷/)
  assert.match(at({oiChange1h:null}).flow,/보류/)
  assert.match(at({fundingPct:-0.01}).funding,/숏이 비용/)
  assert.match(at({fundingPct:0.01}).funding,/롱이 비용/)
  assert.match(at({fundingPct:0}).funding,/어느 쪽도/)
  for (const fundingTime of [end+1,end-32*step,null])
    assert.match(at({fundingTime}).funding,/기록이 없습니다/)
  const bars = Object.freeze([Object.freeze(bar(1)),Object.freeze(bar())])
  assert.deepEqual(read([...bars,bar(-1,{closed:false,close:150})],options),read(bars,options))
})

test('All supported frames give concise plain text for snapshots, warmup and absent data',()=>{
  require('../observation')
  function check(o) {
    assert.deepEqual(Object.keys(o.byPeriod),['20','60','120','240'])
    for(const message of Object.values(o.byPeriod))assert.ok(message.length<=25)
    for(const value of Object.values(o).filter(x=>typeof x==='string')){
      assert.ok(value.length>0)
      assert.doesNotMatch(value,/NaN|undefined|Infinity|null|<|>/)
    }
  }
  check(read([],options))
  check(read(null,null))
  for(const symbol of ['BTCUSDT','ETHUSDT','SOLUSDT'])for(const minutes of [15,60,240]){
    const rows = OBSERVATION.raw[symbol][minutes].map(([time,open,high,low,close,volume,buy])=>
      ({time,open,high,low,close,volume,buy}))
    const samples = native(rows,minutes)
    for(const n of [1,20,60,240,999]){
      const t = samples[n-1].closeTime
      check(read(samples.slice(0,n),{minutes,flow:Flow.read(OBSERVATION.flows[symbol],t)}))
    }
  }
})
