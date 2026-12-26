'use strict';
// One setup on an 8-hour clock, three possible waiting periods. All timestamps in ms.
// All fills here are retrospective paper reconstructions. Never use a predicted rate.
const Settlement=(()=>{
 const step=300000,slot=96*step,limit=-0.00002;
 const waits={'5m':step,'15m':3*step,'1h':12*step};
 const hold=3*slot;
 function read({rows,funding,now,received,confirmedThrough},tf='5m'){
  const delay=waits[tf],T=Math.floor(now/slot)*slot,next=T+slot;
  const pause=reason=>({status:'paused',reason,next,tf,time:T});
  if(!Object.hasOwn(waits,tf)||!Number.isSafeInteger(now)||!Number.isSafeInteger(received)||
     now<received||now-received>20000||!Array.isArray(rows)||rows.length<3*96+1)
   return pause('최신 5분봉 확인 중');
  if(rows.some(r=>!Array.isArray(r))||!Array.isArray(funding)||funding.some(r=>!Array.isArray(r)))
   return pause('자료 형식 확인 필요');
  const first=rows[0][0],current=rows.at(-1);
  if(!Number.isSafeInteger(confirmedThrough)||confirmedThrough<current[0]||
     current[0]!==Math.floor(now/step)*step||rows.some((b,i)=>
      b[0]!==first+i*step||b[0]%step||![b[1],b[4],b[5]].every(Number.isFinite)||
      b[1]<=0||b[4]<=0||b[5]<0))return pause('5분봉 마감과 연속성 확인 중');
  const at=t=>rows[(t-first)/step],rates=new Map();
  for(const [stamp,rate] of funding){
   if(stamp<first||stamp>now)continue;
   const t=Math.floor(stamp/slot)*slot;
   if(!Number.isSafeInteger(stamp)||stamp-t>=step||!Number.isFinite(rate)||rates.has(t))
    return pause('펀딩 정산 시각 또는 중복 확인 중');
   rates.set(t,{stamp,rate});
  }
  let gap=0,known=false,position=null,recent=null;
  const start=Math.ceil((first+slot)/slot)*slot;
  for(let t=start;t<=T;t+=slot){
   const record=rates.get(t),open=at(t-slot)[1],close=at(t-step)[4];
   if(!record||record.stamp>=t+delay)return pause('확정 펀딩 내역 대기');
   const entry=t+delay,rate=record.rate,hit=rate<limit&&close>open;
   if(position&&position.exit<=t)position=null;
   // After two failed setups, any earlier trade must expire by the next slot.
   // The first timestamp of the replay does not assume a previously flat book.
   if(!known&&gap>=2)known=true;
   gap=hit?0:gap+1;
   if(t===T&&!known)return {...pause('이전 모의 보유 이력 확인 필요'),needsHistory:true};
   let status=position?'holding':hit?'waiting':'flat';
   if(hit&&known&&!position&&entry<=now){
    if(at(entry)[5]===0){
     if(entry===current[0])return pause('진입 시가 체결 대기');
     status='missed';
    }else{
     const exit=t+hold;
     if(exit<current[0]&&at(exit)?.[5]===0)return pause('거래 정지 구간 확인 필요');
     position={time:t,entry,price:at(entry)[1],exit};
     status='holding';
    }
   }
   if(t===T)recent={tf,status,position,entry,rate,open,close,time:t,next,hit,
    met:Number(rate<limit)+Number(close>open),now,
    nextOpen:at(t)[1],last:current[4],timeStamp:record.stamp};
  }
  if(recent&&at(T)[5]===0)return pause('정산 직후 거래 재개 확인 중');
  return recent||pause('확정 봉 표본 부족');
 }
 // Extend only when two consecutive non-entries cannot be established.
 async function older(snapshot,tf,load){
  let rows=snapshot.rows;
  for(let i=0;i<2&&read({...snapshot,rows},tf).needsHistory;i++){
   const raw=await load('klines?symbol=BTCUSDT&interval=5m&limit=1000&endTime='+(rows[0][0]-1));
   const prior=raw.map(x=>x.slice(0,6).map(Number));
   if(prior.length!==1000||prior.at(-1)[0]!==rows[0][0]-step)break;
   rows=prior.concat(rows);
  }
  return rows.slice(0,rows.length-snapshot.rows.length);
 }
 return {read,waits,limit,slot,older};
})();
if(typeof module!=='undefined')module.exports=Settlement;
