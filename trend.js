/* Shared by the live chart and the historical simulator. UTC bar starts.
 * Signals only read completed candles. A position closes at quarter end
 * so that any live session can reproduce its full state from 999 bars. */
const BTCTrend=(()=>{
 'use strict';
 const model=typeof require==='function'?require('./model.js'):BTCModel;
 const STEP=14400000, warmup=247, lengths=[30,60,120];
 const mean=(a,f)=>a.reduce((s,x)=>s+f(x),0)/a.length;
 const quarter=t=>{const d=new Date(t);return Date.UTC(d.getUTCFullYear(),3*Math.floor(d.getUTCMonth()/3),1)};
 const high=a=>Math.max(...a.map(r=>r[2])),low=a=>Math.min(...a.map(r=>r[3]));
 function setup(a,i,n){
  if(i<warmup || !lengths.includes(n))throw Error('추세 비교 자료 부족');
  const b=a[i],price=b[4],end=b[0]+STEP;
  const tr=a.slice(i-19,i+1).map((r,j)=>Math.max(r[2],a[i-20+j][4])-Math.min(r[3],a[i-20+j][4]));
  const width=3*mean(tr,x=>x),base=mean(a.slice(i-239,i+1),r=>r[4]);
  const slope=base-mean(a.slice(i-245,i-5),r=>r[4]);
  const last3=a.slice(i-2,i+1),vol=mean(last3,r=>r[5]);
  const flow=vol>0&&last3.every(r=>Number.isFinite(r[6])&&r[6]>=0&&r[6]<=r[5])?
    100*mean(last3,r=>2*r[6]-r[5])/vol:null;
  const past=a.slice(i-n,i),upper=high(past),lower=low(past);
  const dir=price>upper?1:price<lower?-1:0;
  const trend=price>base&&slope>0?1:price<base&&slope<0?-1:0;
  const rejectedHigh=high(past.slice(-n/2));
  const failedRally=width>0&&trend===-1&&b[2]>rejectedHigh&&price<rejectedHigh&&price<b[1]&&flow!=null&&flow<0;
  const signal=width>0&&dir===trend&&flow!=null&&dir*flow>0?dir:0;
  const next=a.slice(i-n+1,i+1);
  return {time:end,price,n,width,base,slope,flow,failedRally,upper,lower,dir,trend,signal,
     nextHigh:high(next),nextLow:low(next),floor:low(next.slice(-n/2)),ceiling:high(next.slice(-n/2))};
 }
 function run(input,{n,from,to=input.rows.length,side=0,stopAtEnd=false,fade=false,fee=5,slip=2}){
  const a=input.rows;
  if(input.market!=='perp'||input.step!==STEP||!lengths.includes(n)||![0,1,-1].includes(side)||
     !Number.isInteger(from)||from<=warmup||to<=from||to>a.length||!Number.isFinite(input.asof)||
     a[to-1][0]+STEP>input.asof)throw Error('BTCUSDT 무기한 4시간 마감 자료 필요');
  for(let i=from-warmup-1;i<to;i++){
   const [t,o,h,l,c,v]=a[i];
   if(t%STEP||![t,o,h,l,c,v].every(Number.isFinite)||l<=0||l>Math.min(c,o)||h<Math.max(c,o)||v<0||
      (i>from-warmup-1&&t-a[i-1][0]!==STEP))throw Error('봉 누락 또는 가격 오류');
  }
  const funding=model.createFunding(input.funding),trades=[];
  let position=null,plan=setup(a,from-1,n);
  for(let i=from;i<to;i++){
   const [t,o,h,l,c]=a[i];
   const candidate=fade?(plan.failedRally?-1:0):plan.signal;
   if(!position&&candidate&&(!side||candidate===side)){const s=candidate;
    position={entry:o,entryTime:t,side:s,stop:o-s*plan.width,initialStop:o-s*plan.width,
     size:Math.min(1,.01*o/plan.width),signalTime:plan.time};
   }
   plan=setup(a,i,n);
   if(!position)continue;
   const {entry,entryTime,side:s,size,stop}=position;
   const gap=s*(o-stop)<=0,hit=s*((s>0?l:h)-stop)<=0;
   const reset=quarter(t)!==quarter(t+STEP);
   if(hit||reset||(stopAtEnd&&i===to-1)){
    const exit=hit?(gap?o:stop):c,reason=hit?(gap?'gap':'stop'):reset?'quarter':'end';
    const gross=size*s*(exit/entry-1)*100,cost=size*(fee+slip)/100*(1+exit/entry);
    const cash=funding(entryTime,t+(hit?1:STEP),entry,s);
    cash.fundingPct*=size;
    trades.push({...position,exitBar:t,exit,reason,gross,cost,...cash,net:gross-cost+cash.fundingPct});
    position=null;
   }else{
    position.stop=s>0?Math.max(stop,plan.floor):Math.min(stop,plan.ceiling);
   }
  }
  return {trades,position,plan,pending:position?0:fade?(plan.failedRally?-1:0):(!side||plan.signal===side)?plan.signal:0};
 }
 function live(input,selection){
  const a=input.rows,last=a.at(-1),now=input.asof;
  if(!last||input.stale||!Number.isFinite(now)||now<last[0]+STEP||now>=last[0]+STEP*2||
   !selection||!lengths.includes(selection.n))return null;
  const q=quarter(last[0]),from=a.findIndex(b=>b[0]===q);
  if(from<=warmup)return null;
  const prev=a.findIndex(b=>b[0]===quarter(q-1));
  const x=run(input,{n:selection.n,from:prev>warmup?prev:from,side:selection.side});
  const valid=(s)=>s===1?selection.long:s===-1?selection.short:false;
  return {...x,confirmed:valid(x.pending)?x.pending:0,eligiblePosition:x.position&&valid(x.position.side)?x.position:null};
 }
 return {setup,run,live,quarter,lengths,STEP};
})();
if(typeof module!=='undefined')module.exports=BTCTrend;
