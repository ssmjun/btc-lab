'use strict';
let evWait='5m',evSample='test',evWeight='1',evStamp='',evLast=0;
const evPeriods={test:'2026년 평가',recent:'2023–26년',early:'2020–22년',full:'2020–26년 전체'};
const evRemaining=ms=>{
 const n=Math.max(0,Math.ceil(ms/1000));
 return [Math.floor(n/3600),Math.floor(n/60)%60,n%60].map(i=>String(i).padStart(2,'0')).join(':');
};
function eventClick(a){
 if(Object.hasOwn(Settlement.waits,a.wait))evWait=a.wait;
 if(Object.hasOwn(evPeriods,a.sample))evSample=a.sample;
 if(['1','0.5','0.25'].includes(a.weight))evWeight=a.weight;
 evLast=0;renderEvent();
}
function evLive(x){
 if(x.status==='paused')return `<div class="panel pad"><b class="amber">판단 보류</b> · ${x.reason}<p>정산값과 최근 시세가 확인되면 자동으로 다시 계산합니다.</p></div>`;
 const pos=x.position,wait=x.status==='waiting',up=x.close>x.open,low=x.rate<Settlement.limit;
 const status=pos?'모의 롱 보유':wait?'모의 진입 대기':x.status==='missed'?'시가 체결 누락':'관망';
 const diff=x.last-x.nextOpen;
 const why=pos?`진입 ${short(pos.entry)} · ${price(pos.price)} USDT · 추가 진입 없음`:
    wait?`두 조건 충족 · ${short(x.entry)} 시가 대기`:
    x.status==='missed'?'진입 봉 거래량이 없어 이번 신호를 건너뜁니다.':
    ['펀딩률과 가격 조건이 모두 미달입니다.',low?'직전 8시간 가격이 오르지 않았습니다.':'확정 펀딩률이 기준보다 높거나 같습니다.'][x.met];
 const deadline=pos?pos.exit:wait?x.entry:x.next;
 const check=(flag,name,value,rule)=>`<div class="evCheck"><div><b>${name}</b><span class="${flag?'green':'amber'}">${flag?'✓ 충족':'미충족'}</span></div><strong>${value}</strong><small>${rule}</small></div>`;
 return `<div class="panel evBoard">
  <div class="evLead"><div><small>${short(x.time)} KST 정산 · 롱 조건 ${x.met}/2</small>
  <h2 class="${pos?'green':'amber'}">${status}</h2><p>${why}</p></div>
  <div class="evClock"><small>${pos?'모의 종료':wait?'모의 진입':'다음 정산'} · ${short(deadline)}</small><strong>${evRemaining(deadline-x.now)}</strong><small>남은 시간 · 한국시간 기준</small></div></div>
  <div class="evGrid">${check(low,'확정 펀딩률',pct(100*x.rate,6),'−0.002000% 미만 · 같으면 미달')}
  ${check(up,'직전 8시간 수익률',pct(100*(x.close/x.open-1),3),`${price(x.open)} → ${price(x.close)} · 상승 필요`)}</div>
  <div class="evNext"><b>다음 판정 · ${short(x.next)}</b><span>8시간 종가가 ${price(x.nextOpen)} USDT를 넘어야 합니다. 현재 ${price(Math.abs(diff))} ${diff>0?'위':diff<0?'아래':'차이'}입니다. 펀딩률은 정산 때 확정됩니다.</span></div>
 </div><p class="dtExplain">정산 ${labels[evWait]} 후 시가로 모의 진입하고 세 번째 정산 직후 종료합니다. 별도 손절은 없습니다. 숏은 검증 미통과로 보류합니다.</p>`;
}
function evSummary(frame){
 const p=frame[evSample],size=evWeight==='1'?p:frame.size[evWeight][evSample],period=evPeriods[evSample];
 const tile=(name,value)=>`<div><small>${name}</small><strong>${value}</strong></div>`;
 const years=frame.years.map((n,i)=>`<div class="evYear"><div class="evBar"><i style="height:${Math.abs(n)}%;${n<0?'top:62%;background:var(--red)':'bottom:38%;background:var(--green)'}"></i><em style="--w:${Math.abs(n)}%;--left:${38+Math.min(0,n)}%;--fill:var(--${tone(n)})"></em></div><b class="${tone(n)}">${pct(n,1)}</b><small>${2020+i}</small></div>`).join('');
 $('evStats').innerHTML=`<div class="panel pad evResults"><div class="dtLine"><b>${period} · ${labels[evWait]} 뒤 진입</b><small>1배 · 거래당 자산 100% · ${p.n}회</small></div>
 <div class="evTiles">${tile('누적 순수익률',ink(p.net))}${tile('최대 낙폭',ink(p.dd))}${tile('승률',fmt(p.win,1)+'%')}${tile('비용 2배',ink(p.stress))}</div>
 <div class="evCost">가격 손익 ${ink(p.gross)} <span>→</span> 수수료·슬리피지 반영 ${ink(p.noFunding)} <span>→</span> 펀딩 포함 ${ink(p.net)}</div>
 <div class="evAnnual"><b>연도별 순수익률</b><small>전체 기간 · 2026년 12월 26일 01시 KST까지</small></div>
 <div class="evYears">${years}</div>
 <div class="evCaution">전체 기간 최대 낙폭 <b class="red">${pct(frame.full.dd)}</b> · 2022년 <b class="red">${pct(frame.years[2])}</b> · 2026년 3분기 신호 0건</div></div>`;
 $('evRisk').innerHTML=`<div class="dtLine"><b>${period} · 거래마다 ${Number(evWeight)*100}% 투입</b><small>나머지 현금 보유 · 무이자 가정</small></div>
 <div class="evTiles">${tile('순수익률',ink(size.net))}${tile('최대 낙폭',ink(size.dd))}${tile('상위 2건 제외',ink(size.lessTwo))}${tile('비용 2배 + 최고 1건 제외',ink(size.joint))}</div>
 <p class="dtExplain">이 영역에서만 비중이 바뀝니다. 상위 2건은 순수익이 가장 큰 거래 두 건입니다. 최고 1건 제외에서는 기본 비용 기준 최고 수익 거래를 빼고 나머지 거래의 비용을 두 배로 계산했습니다.</p>`;
 const compare=[['settlement','24시간 · 대표'],['follow16','16시간 · 비교'],['failed8','8시간 · 탈락']];
 $('evCompare').innerHTML=`<div class="dtLine"><b>${period} · ${labels[evWait]} 뒤 진입</b><small>정산부터 종료까지 · 100% 투입</small></div>`+
 table(['종료 시점','거래','순수익률','비용 2배','최대 낙폭'],compare.map(([key,label])=>{
  const z=EventReport.frames[key][evWait][evSample];
  return [label,z.n+'회',ink(z.net),ink(z.stress),ink(z.dd)];
 }))+`<p class="dtExplain">위 세 규칙은 진입 조건이 같습니다. 8시간형은 선별 기준을 통과하지 못했습니다. 대표 전략은 2026년 결과를 보기 전에 정했습니다.</p>
 <div class="evCaution">2026년 기준으로 펀딩 문턱을 −0.001%로 바꾸면 ${ink(frame.sensitivity['-0.1'].test)}, −0.003%로 바꾸면 ${ink(frame.sensitivity['-0.3'].test)}입니다. 과거 수익은 작은 조건 변경에도 달라집니다.</div>`;
}
let evPrior=[],evFetchUntil=0,evFetching=false;
async function evExtend(snapshot,wait){
 evFetching=true;
 evFetchUntil=Date.now()+60000;
 try{
  const history=await Settlement.older(snapshot,wait,path=>get(FUT+'/fapi/v1/'+path));
  if(history.length)evPrior=history.concat(snapshot.rows.slice(0,-1));
 }catch{}finally{evFetching=false}
}
function renderEvent(){
 const tag=[evWait,evSample,evWeight].join('|'),now=Date.now();
 if(evStamp!==tag){
  evStamp=tag;
  for(const [key,on] of Object.entries({wait:evWait,sample:evSample,weight:evWeight})){
   $all('[data-'+key+']').forEach(b=>{
    const chosen=b.dataset[key]===on;b.classList.toggle('on',chosen);b.setAttribute('aria-pressed',String(chosen))
   });
  }
  evSummary(EventReport.frames.settlement[evWait]);
 }else if(evLast&&now-evLast<400)return;
 evLast=now;
 const k='perp:5m';
 const snapshot={rows:rows(k),funding:factors.funding,now,received:seen[k],
  confirmedThrough:historyAt[k]&&Math.max(historyAt[k],daySources.get(k)||0)};
 let x=Settlement.read(snapshot,evWait);
 if(x.needsHistory&&evPrior.length){
  const prior=evPrior.filter(b=>b[0]<snapshot.rows[0][0]).slice(-2000);
  if(prior.at(-1)?.[0]===snapshot.rows[0][0]-steps['5m'])
   x=Settlement.read({...snapshot,rows:prior.concat(snapshot.rows)},evWait);
 }
 if(x.needsHistory&&!evFetching&&now>evFetchUntil)evExtend(snapshot,evWait);
 $('evNow').innerHTML=evLive(x);
}
