/* BTCUSDT USD-M. This module runs without a network in the chart and research CLI.
   Exchange timestamps are UTC bar opens. Setup uses only data through its own bar. */
const Intraday=(()=>{
 'use strict';
 const Model=typeof module!=='undefined'&&module.exports?require('./model.js'):BTCModel;
 const DAY=86400000, TF={
  '5m':{step:300000,name:'돌파 실패 후 복귀',minATR:.0016,riskATR:2},
  '15m':{step:900000,name:'추세 눌림 후 재개',minATR:.0023,riskATR:1.8},
  '1h':{step:3600000,name:'거래량 동반 돌파',minATR:.0035,riskATR:1.6}
 };
 const warmup=72;
 const config=tf=>{if(!Object.hasOwn(TF,tf))throw Error('단타는 5분·15분·1시간 전용입니다.');return TF[tf]};
 function valid(b,step){
  if(!Array.isArray(b)||b.length!==7)return false;
  const [t,o,h,l,c,v,q]=b;
  return Number.isSafeInteger(t)&&t%step===0&&[o,h,l,c,v,q].every(Number.isFinite)&&
    l>0&&l<=Math.min(o,c)&&h>=Math.max(o,c)&&v>=0&&q>=0&&q<=v;
 }
 function aggregate(rows,tf){
  const {step}=config(tf),n=step/300000;
  if(!rows.length||rows[0][0]%step||rows.length%n)throw Error('5분봉 묶음 경계가 맞지 않습니다.');
  const out=[];
  for(let i=0;i<rows.length;i+=n){
   const [start,o]=rows[i];let h=0,l=Infinity,v=0,q=0;
   for(let j=i;j<i+n;j++){
    const b=rows[j];if(!valid(b,300000)||b[0]!==rows[0][0]+300000*j)throw Error('5분봉 자료 오류 또는 누락');
    h=Math.max(h,b[2]);l=Math.min(l,b[3]);v+=b[5];q+=b[6];
   }
   out.push([start,o,h,l,rows[i+n-1][4],+v.toFixed(8),+q.toFixed(8)]);
  }
  return out;
 }
 // The reference levels are fixed for the duration of the current bar.
 function levels(a,i,tf,filtered=false){
  const cfg=config(tf);if(i<warmup||i>a.length)throw Error('마감 봉이 부족합니다.');
  let tr=0,volume=0,high=0,low=Infinity,slow=0,fast=0;
  const look=tf==='5m'?24:20;
  for(let n=1;n<=warmup;n++){
   const b=a[i-n];
   if(n<=20){
    const prev=a[i-n-1][4];tr+=Math.max(b[2],prev)-Math.min(b[3],prev);volume+=b[5];
   }
   if(n<=look){high=Math.max(high,b[2]);low=Math.min(low,b[3])}
   if(n<=16)fast+=b[4];
   if(n<=(tf==='15m'?64:72))slow+=b[4];
  }
  const atr=tr/20,ref=a[i-1];
  return {tf,filtered,at:ref[0]+cfg.step,prevHigh:ref[2],prevLow:ref[3],high,low,fast:fast/16,slow:slow/(tf==='15m'?64:72),
   avgVolume:volume/20,atr,atrPct:100*atr/ref[4],requiredATR:filtered?Math.max(.7/cfg.riskATR,cfg.minATR*100):cfg.minATR*100,width:atr*cfg.riskATR};
 }
 function setup(level,b){
  const {filtered,tf,slow,fast,high,low,prevHigh,prevLow,atrPct,avgVolume,requiredATR}=level;
  const [,o,h,l,c,v,q]=b;
  const delta=2*q-v,flow=v?100*delta/v:0;
  function direction(side){
   const long=side===1;
   const checks=[];
   function add(key,title,value,cmp,limit,unit='price'){
    const d=(value-limit)*(cmp[0]==='>'?1:-1);
    // Bound rounding noise at equality for fractional volume and %.
    const tol=1e-11*Math.max(1,Math.abs(value),Math.abs(limit));
    const ok=cmp.length===2?d>=-tol:d>tol;
    checks.push({key,title,value,cmp,limit,unit,ok,missing:ok?0:Math.max(0,-d)});
   }
   const beyond=long?'>':'<';
   if(tf==='5m'){
    add('probe',(long?'24봉 저점 이탈':'24봉 고점 돌파')+(filtered?' 0.14%':''),long?l:h,
      filtered?(long?'<=':'>='):(long?'<':'>'),long?low*(filtered ? .9986 : 1):high*(filtered?1.0014:1));
    add('close',long?'저점·봉 중간값 회복':'고점·봉 중간값 하회',c,beyond,long?Math.max(low,(h+l)/2):Math.min(high,(h+l)/2));
    add('volume','거래량 1.4배',v,'>=',1.4*avgVolume,'btc');
   }else if(tf==='15m'){
    add('trend','64봉 평균선',c,beyond,slow);
    add('probe','16봉 평균선 접촉',long?l:h,long?'<=':'>=',fast);
    add('close',long?'직전 고점·16봉선 회복':'직전 저점·16봉선 하회',c,beyond,long?Math.max(prevHigh,fast):Math.min(prevLow,fast));
   }else{
    add('trend','72봉 평균선',c,beyond,slow);
    add('close',long?'20봉 고점 돌파':'20봉 저점 이탈',c,beyond,long?high:low);
    add('volume',filtered?'거래량 2배':'거래량 1.1배',v,'>=',(filtered?2:1.1)*avgVolume,'btc');
   }
   if(tf==='15m'&&filtered)add('volume','거래량 1.5배',v,'>=',1.5*avgVolume,'btc');
   add('flow',long?'매수 체결 우위':'매도 체결 우위',flow,beyond,filtered?side*5:tf==='1h'?side*2:0,'pct');
   add('atr','직전 변동폭 비율',atrPct,'>=',requiredATR,'pct');
   const count=checks.filter(t=>t.ok).length;
   return {side,count,checks,ready:count===checks.length};
  }
  const long=direction(1),short=direction(-1);
  return {time:b[0]+TF[tf].step,price:c,width:level.width,long,short,signal:long.ready?1:short.ready?-1:0};
 }
 function enter(side,entryTime,entry,width,step){
  if(!(width>0&&entry>0)||Math.abs(side)!==1)throw Error('모의 진입 조건 오류');
  return {side,entryTime,entry,stop:entry-side*width,target:entry+side*1.8*width,
   size:Math.min(1,.005*entry/width),until:Math.min(entryTime+step*12,(Math.floor(entryTime/DAY)+1)*DAY)};
 }
 function exitFor(p,b,step,end=false,partial=false){
  const [time,o,h,l,c]=b,s=p.side;
  if(s*(o-p.stop)<=0)return {exit:o,reason:'gap'};
  if(s*(o-p.target)>=0)return {exit:p.target,reason:'target'};
  if(s*((s>0?l:h)-p.stop)<=0)return {exit:p.stop,reason:'stop'};
  if(s*((s>0?h:l)-p.target)>=0)return {exit:p.target,reason:'target'};
  if(partial)return null;
  if(time+step>=p.until)return {exit:c,reason:(time+step)%DAY===0?'day':'time'};
  return end?{exit:c,reason:'end'}:null;
 }
 function run(input,{from=warmup+1,to=input.rows.length,side=0,fee=5,slip=2,filtered=false,stopAtEnd=false}={}){
  const {rows:a,tf,step,market,asof}=input,cfg=config(tf);
  if(market!=='perp'||step!==cfg.step||![0,1,-1].includes(side)||!Number.isInteger(from)||
    !Number.isInteger(to)||from<warmup+1||to> a.length||from>=to||!Number.isFinite(asof)||
    a[to-1][0]+step>asof||![fee,slip].every(v=>Number.isFinite(v)&&v>=0&&v<1000))throw Error('무기한 마감 자료 또는 비용 설정 오류');
  for(let i=from-warmup-1;i<to;i++){
   if(!valid(a[i],step)||(i>from-warmup-1&&a[i][0]-a[i-1][0]!==step))throw Error('캔들 또는 체결량 자료 누락');
  }
  const funding=Model.createFunding(input.funding),trades=[];
  let position=null;
  for(let i=from;i<to;i++){
   const b=a[i];
   if(!position){
    const setupBar=setup(levels(a,i-1,tf,filtered),a[i-1]),s=setupBar.signal;
    if(!s||side&&side!==s)continue;
    position=enter(s,b[0],b[1],setupBar.width,step);
   }
   const fill=exitFor(position,b,step,stopAtEnd&&i===to-1);
   if(!fill)continue;
   const {size,side:dir,entry,entryTime}=position;
   const ratio=fill.exit/entry,cost=size*(fee+slip)/100*(1+ratio),gross=size*dir*100*(ratio-1);
   const cash=funding(entryTime,b[0]+1,entry,dir);cash.fundingPct*=size;
   trades.push({...position,...fill,exitBar:b[0],gross,cost,...cash,net:gross-cost+cash.fundingPct});
   position=null;
  }
  const closed=setup(levels(a,to-1,tf,filtered),a[to-1]);
  const confirmed=position||side&&closed.signal!==side?0:closed.signal;
  return {position,trades,closed,confirmed,reference:levels(a,to,tf,filtered)};
 }
 // Recreate the latest complete UTC days, including the previous day's last
 // trigger. A bar that is still open can never rewrite a confirmed signal.
 function live(input,{filtered=false}={}){
  const {rows:a,asof,step,tf}=input;
  config(tf);if(!a?.length||input.stale||!Number.isFinite(asof))return null;
  const end=a.at(-1)[0]+step;
  if(end>asof||asof-end>=step||a.length<warmup+2)return null;
  const from=a.findIndex((b,i)=>i>warmup&&b[0]%DAY===0);
  if(from<0)return null;
  return run(input,{from,filtered});
 }
 function preview(state,b){
  if(!state)return null;
  const {tf,at}=state.reference,step=TF[tf].step;
  if(!valid(b,step)||b[0]!==at)return null;
  const candidate=setup(state.reference,b);
  const position=state.position||(state.confirmed?enter(state.confirmed,at,b[1],state.closed.width,step):null);
  const touched=position?exitFor(position,b,step,false,true):null;
  const blocked=!!(position&&!touched&&at+step<position.until);
  return {candidate,position,touched,blocked,pending:blocked?0:candidate.signal};
 }
 return {TF,warmup,aggregate,levels,setup,enter,exitFor,run,live,preview};
})();
if(typeof module!=='undefined'&&module.exports)module.exports=Intraday;
