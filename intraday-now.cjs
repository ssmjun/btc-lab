'use strict';
// node intraday-now.cjs [5m|15m|1h] [--base] — public klines, no account.
const I=require('./intraday.js'),R=require('./intraday-report.js');
const args=process.argv.slice(2),filtered=!args.includes('--base'),pick=args.find(t=>t!=='--base');
const base='https://fapi.binance.com/fapi/v1/';
if((pick&&!Object.hasOwn(I.TF,pick))||args.some(t=>t!=='--base'&&!Object.hasOwn(I.TF,t))){
 console.error('5m, 15m 또는 1h를 사용하세요.');process.exit(2)
}
async function get(path){
 const r=await fetch(base+path,{signal:AbortSignal.timeout(13000),cache:'no-store',credentials:'omit'});
 if(!r.ok)throw Error('HTTP '+r.status);return r.json();
}
async function frame(tf,feeData){
 const {step,name}=I.TF[tf],url='klines?symbol=BTCUSDT&interval='+tf+'&limit=1000';
 const before=Date.now(),[raw,funding]=await Promise.all([get(url),feeData]);
 const a=raw.map(r=>[r[0],...r.slice(1,6).map(Number),+r[9]]);
 const open=a.pop(),asof=Date.now();
 if(asof-before>20000||!open||asof>=open[0]+step||asof<open[0])throw Error('최근 진행 봉 동기화 대기');
 const x=I.live({market:'perp',tf,step,rows:a,asof,funding},{filtered});
 const current=I.preview(x,open);
 if(!current)throw Error('시세 또는 체결 자료가 불완전합니다.');
 const report=(filtered?R.filtered:R.frames)[tf];
 return {tf,name,variant:filtered?'강화형':'기본형',asof,market:'BTCUSDT perpetual',source:base+url,
   fundingAvailable:funding.length>0,confirmed:x.confirmed,closed:x.closed,
   ...current,onlySimulation:true,latest:x.trades.slice(-3),testedUntil:R.to,
   full:report.phases.full.all,year2026:report.phases.holdout.all};
}
(async()=>{
 const funds=get('fundingRate?symbol=BTCUSDT&limit=500').then(raw=>raw.map(r=>[r.fundingTime,+r.fundingRate,+r.markPrice])).catch(()=>[]);
 const result=await Promise.all((pick?[pick]:Object.keys(I.TF)).map(tf=>frame(tf,funds).catch(e=>({tf,error:e.message}))));
 console.log(JSON.stringify(result));if(result.some(x=>x.error))process.exitCode=1;
})();
