'use strict';
const S=require('./settlement.js'),report=require('./event-report.js');
const base='https://fapi.binance.com/fapi/v1/';
async function load(path){
 const res=await fetch(base+path,{credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(14000)});
 if(!res.ok)throw Error('HTTP '+res.status);
 return res.json();
}
(async()=>{
 const received=Date.now();
 const [klines,fees]=await Promise.all(['klines?symbol=BTCUSDT&interval=5m&limit=1000',
                                      'fundingRate?symbol=BTCUSDT&limit=32'].map(load));
 const rows=klines.map(r=>r.slice(0,6).map(Number));
 const funding=fees.filter(x=>x.symbol==='BTCUSDT').map(x=>[x.fundingTime,+x.fundingRate]);
 const now=Date.now(),snapshot={rows,funding,now,received,confirmedThrough:received};
 const prior=await S.older(snapshot,'5m',load);
 snapshot.rows=prior.concat(rows);
 snapshot.now=Date.now();
 const signals=Object.keys(S.waits).map(t=>{
  const frame=report.frames.settlement[t];
  return {...S.read(snapshot,t),test:frame.test,full:frame.full,passed:frame.passed};
 });
 console.log(JSON.stringify({market:'BTCUSDT perpetual',paper:true,now:snapshot.now,source:base,
    strictLimit:S.limit,testedUntil:report.asof,signals}));
 if(signals.some(x=>x.status==='paused'))process.exitCode=1;
})().catch(e=>{console.error(JSON.stringify({status:'paused',reason:e.message}));process.exitCode=1});
