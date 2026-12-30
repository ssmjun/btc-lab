'use strict';
// Only BTCUSDT perpetual rows with real taker volumes are accepted here.
const dayFrames=Object.keys(Intraday.TF),dayCache={},dayPrevious={};
let dayFiltered=true,dayPhase='holdout',dayReportTag='',dayLastPaint=0;
const dayActive=()=>market==='perp'&&dayFrames.includes(tf);
const dayVisible=()=>page==='intraday'||(page==='chart'&&dayActive());
const dayVariant=()=>dayFiltered?'강화형':'기본형';
const dayReports=()=>dayFiltered?IntradayReport.filtered:IntradayReport.frames;
const daySources=new Map();
function getDay(t){
 const k='perp:'+t,a=rows(k),b=last(a),now=Date.now(),interval=steps[t];
 // On rollover only publish after REST confirms the previous candle, or a
 // final exchange kline was received for it. Never merge cached seed bars.
 if(!historyAt[k]||!current(k)||!b||b[0]>now||now>=b[0]+interval||
    Math.max(historyAt[k],daySources.get(k)||0)<b[0]||now-seen[k]>20000)return null;
 const tag=[dayFiltered,historyAt[k],b[0],a.length,factorAt.funding,a.at(-2).join('/')].join(':');
 try{
  if(dayCache[t]?.tag!==tag){
   const state=Intraday.live({market:'perp',tf:t,rows:a.slice(0,-1),step:interval,
    asof:now,funding:factors.funding},{filtered:dayFiltered});
   dayCache[t]={tag,state};
  }
  const state=dayCache[t].state,live=Intraday.preview(state,b);
  if(!live)return null;
  return {t,k,state,...live,now,bar:b,feed:via[k]==='WS'&&now-seen[k]<6000?'실시간':'자동 갱신'};
 }catch{return null}
}
const daySide=s=>s===1?'롱':s===-1?'숏':'관망';
const dayColor=s=>s===1?'green':s===-1?'red':'amber';
const dayEnds={gap:'갭 손절',stop:'손절',target:'목표',time:'12봉 만료',day:'일 마감',end:'구간 종료'};
function dayTime(ms){
 const t=Math.max(0,Math.ceil(ms/1000));
 return [Math.floor(t/60),t%60].map(x=>String(x).padStart(2,'0')).join(':')
}
function dayStatus(x){
 if(!x)return {label:'연결 대기',cls:'muted',headline:'실시간 봉 확인 중'};
 const p=x.position,c=x.state.confirmed,closedSide=x.state.position?.side||c;
 const label=p?(c?'모의 '+daySide(c)+' 진입':daySide(p.side)+' 모의 보유'):'관망';
 const atr=x.candidate.long.checks.find(v=>v.key==='atr');
 let headline='마감까지 조건 확인 중';
 if(x.pending)headline='모의 '+daySide(x.pending)+' 조건 충족 · 마감 대기';
 else if(!atr.ok)headline='변동폭 미달 · 이번 봉 신규 진입 불가';
 if(x.blocked)headline='모의 보유 중 · 추가 진입 보류';
 if(x.touched)headline=dayEnds[x.touched.reason]+' 가격 도달 · 마감 후 기록';
 return {label,cls:dayColor(closedSide),headline}
}
function dayMeter(v){
 const name=daySide(v.side);
 return '<div class="dtMeter '+dayColor(v.side)+'"><b>'+name+'</b><span class="dtDots">'+
  v.checks.map(r=>'<i class="'+(r.ok?'lit':'')+'"></i>').join('')+'</span><strong>'+v.count+' / '+v.checks.length+'</strong></div>'
}
function daySummary(t,x){
 const s=dayStatus(x);
 return '<span class="dtFrameHead"><strong>'+labels[t]+'</strong><span class="'+s.cls+'">'+s.label+'</span></span>'+
  '<span class="dtSub">'+Intraday.TF[t].name+'</span>'+
  (x?dayMeter(x.candidate.long)+dayMeter(x.candidate.short)+
    '<span class="dtSub">'+x.feed+' · 마감까지 '+dayTime(x.candidate.time-x.now)+'</span>':
    '<span class="dtWait">최근 봉과 호가별 체결량을 확인 중입니다.<br>확인 전에는 신호를 보류합니다.</span>')
}
const dayUnits={price:' USDT',btc:' BTC',pct:'%'};
const dayOps={'>':'초과','<':'미만','>=':'이상','<=':'이하'};
function dayCheck(r,side){
 const decimals=r.unit==='price'?2:3;
 const unit=dayUnits[r.unit],actual=fmt(r.value,decimals)+unit;
 const goal=fmt(r.limit,decimals)+unit+' '+dayOps[r.cmp];
 let diff;
 if(r.ok)diff='충족';
 else if(r.missing<.5*10**(-decimals))diff='경계 통과 필요';
 else if(r.key==='atr')diff=fmt(r.missing,3)+'%p 부족 · 다음 봉 재평가';
 else if(r.unit==='pct')diff=fmt(r.missing,3)+'%p '+(side>0?'상승':'하락')+' 필요';
 else if(r.unit==='btc')diff=fmt(r.missing,3)+' BTC 더 필요';
 else diff=fmt(r.missing,2)+' USDT '+(r.cmp[0]==='>'?'상승':'하락')+' 필요';
 return '<div class="dtCheck '+(r.ok?'met':'')+'"><i aria-label="'+(r.ok?'충족':'미충족')+'">'+(r.ok?'✓':'·')+'</i><div><b>'+r.title+'</b><small>'+goal+'</small></div><div><b>'+actual+'</b><small>'+diff+'</small></div></div>';
}
function dayBox(v){
 return '<article class="panel dtBox '+(v.side>0?'dtLong':'dtShort')+'">'+dayMeter(v)+
  v.checks.map(r=>dayCheck(r,v.side)).join('')+'</article>'
}
function dayProgress(x){
 if(!x)return '<div class="panel pad dtQuiet">바이낸스 무기한 '+labels[tf]+'봉 동기화 대기 · 저장된 자료로 신호를 생성하지 않습니다.</div>';
 const {label,cls,headline}=dayStatus(x),z=x.candidate,p=x.position;
 const a=x.state.closed,elapsed=(x.now-x.bar[0])/steps[x.t];
 const closed='직전 마감 '+clock(a.time).slice(0,5)+' · 롱 '+a.long.count+'/'+a.long.checks.length+' · 숏 '+a.short.count+'/'+a.short.checks.length;
 let plan=p?'<div class="dtPlan">'+metric(['모의 진입가',price(p.entry)],['손절가',price(p.stop)],['목표가',price(p.target)],['모의 비중',pct(p.size*100,1)],['보유 기한',short(p.until)])+'</div>':'';
 return '<div class="panel dtLive"><div class="dtLine"><div><small>'+closed+'</small><h2 class="'+cls+'">'+label+'</h2><span>'+headline+'</span></div>'+
 '<div class="dtClock"><small>'+clock(z.time).slice(0,5)+' KST 마감</small><strong>'+dayTime(z.time-x.now)+'</strong><small>현재가 '+price(z.price)+' USDT</small></div></div>'+
 '<div class="dtTrack"><i style="width:'+fmt(elapsed*100,2)+'%"></i></div>'+plan+'</div>'+
 '<div class="dtChecks">'+dayBox(z.long)+dayBox(z.short)+'</div>'
}
function dayChartStrip(){
 const x=getDay(tf),s=dayStatus(x);
 $('strip4h').hidden=true;$('shortStrip').hidden=false;
 const main=x?'<span class="dtCompact">'+dayMeter(x.candidate.long)+dayMeter(x.candidate.short)+'</span>':'';
 $('shortRead').innerHTML='<span class="dtTop">'+labels[tf]+' 단타 · '+dayVariant()+' <b class="'+s.cls+'">'+s.label+'</b></span>'+main+'<span class="dtHint">'+s.headline+'</span>';
 $('shortHint').textContent='모의 전용 · 실전 검증 미통과';
}
function dayInline(){
 const x=getDay(tf);
 $('dayNote').hidden=false;$('aiNote').hidden=true;$('decisionStrip').hidden=true;
 $('briefStatus').textContent=labels[tf]+' · '+Intraday.TF[tf].name;
 if(!x){$('brief').innerHTML='<p>체결량과 봉 마감을 확인하고 있습니다. 시세가 지연되면 판단을 보류합니다.</p>';return}
 const b=x.candidate,p=x.position;
 const compact=v=>'<div class="dtBrief">'+dayMeter(v)+v.checks.map(r=>{
  const n=r.unit==='price'?2:3;
  return '<div class="dtMini '+(r.ok?'met':'')+'"><span>'+(r.ok?'✓ ':'· ')+r.title+'</span><b>'+(r.ok?'충족':fmt(r.limit,n)+(r.unit==='pct'?'%':r.unit==='btc'?' BTC':'')+' '+dayOps[r.cmp])+'</b></div>'
 }).join('')+'</div>';
 $('brief').innerHTML='<p>진행 봉 기준 · '+clock(b.time).slice(0,5)+' KST 마감</p>'+compact(b.long)+compact(b.short)+
  (p?'<p>모의 '+daySide(p.side)+' 진입 '+price(p.entry)+' · 손절 '+price(p.stop)+' · 목표 '+price(p.target)+'</p>':'')+
  '<small>호가별 차이는 매도호가 체결량에서 매수호가 체결량을 뺀 뒤 전체 체결량으로 나눈 값입니다. 변동폭은 마감 때만 갱신됩니다.</small>';
}
function notifyDay(x){
 if(!x)return;
 const k=x.k+dayVariant(),end=x.state.closed.time,old=dayPrevious[k];
 dayPrevious[k]=end;
 if(old+steps[x.t]!==end||x.now-end>30000)return;
 const s=x.state.confirmed,t=last(x.state.trades);
 if(s)toast(labels[x.t]+'봉 마감 · 모의 '+daySide(s)+' 진입 ('+dayVariant()+')');
 else if(t&&t.exitBar+steps[x.t]===end)toast(labels[x.t]+'봉 · 모의 '+daySide(t.side)+' '+dayEnds[t.reason])
}
function dayLedger(x){
 const v=x?.state.trades.slice(-5).reverse()||[];
 const html=v.length?table(['진입 (KST)','방향','진입가','종료 사유','펀딩 효과','순손익'],v.map(t=>[short(t.entryTime),sideBadge(t.side),fmt(t.entry,2),dayEnds[t.reason],t.fundingMissing?'미확인':ink(t.fundingPct,4),t.fundingMissing?'계산 보류':ink(t.net,3)])):'<p>'+(x?'차트에서 불러온 최근 구간에 종료된 거래가 없습니다.':'거래소 자료를 기다리는 중입니다.')+'</p>';
 if($('dtLedger').innerHTML!==html)$('dtLedger').innerHTML=html
}
function dayPerformance(){
 const tag=[tf,dayFiltered,dayPhase].join(':');if(dayReportTag===tag)return;dayReportTag=tag;
 const r=IntradayReport,frame=dayReports()[tf],period=frame.phases[dayPhase],a=period.all;
 const stats=(name,s)=>[name,fmt(s.count)+'건',ink(s.gross),ink(s.beforeFunding),ink(s.returnPct),ink(s.closeDD),pct(s.win,1),ink(s.stressed),fmt(s.fundingCount)+'회'];
 const variant=dayFiltered?'강화형':'기본형';
 const title=labels[tf]+' · '+variant+' · '+date(period.from)+' ~ '+date(period.to)+' KST';
 const metrics=metric(['펀딩 포함 수익률',ink(a.returnPct)],['최대 낙폭',ink(a.closeDD)],['월평균 거래',fmt(a.perMonth,1)+'건'],['거래 간격 중앙값',a.medianGapHours==null?'—':fmt(a.medianGapHours,1)+'시간']);
 const compare=table(['주기','기본형 거래','기본형 순손익','강화형 거래','강화형 순손익'],dayFrames.map(t=>{
  const b=r.frames[t].phases[dayPhase].all,f=r.filtered[t].phases[dayPhase].all;
  return [labels[t],fmt(b.count)+'건',ink(b.returnPct),fmt(f.count)+'건',ink(f.returnPct)]
 }));
 const directions=table(['방향','거래','비용 전','거래비용 후','펀딩 포함','최대 낙폭','승률','비용 2배','정산 수'],[stats('전체',a),stats('롱',period.long),stats('숏',period.short)]);
 const fee=a.breakEvenBps==null?'이 구간은 거래비용을 없애도 순이익이 나지 않았습니다.':'같은 거래의 손익분기 비용은 편도 약 '+fmt(a.breakEvenBps,2)+'bp입니다. 가정한 비용은 편도 7bp입니다.';
 $('dtPerformance').innerHTML='<div class="panel pad"><p>'+title+'</p>'+metrics+directions+
 '<p>'+fee+' 수수료만 적용하고 슬리피지를 0으로 두면 '+ink(a.noSlip)+'입니다. 펀딩 정산은 그대로 반영했습니다.</p></div>'+
 block('동일 기간 · 시간봉과 강도별 비교',compare+'<p>각 시간봉의 거래는 독립적으로 계산합니다. 롱·숏은 전체 거래 중 해당 방향을 추려 따로 복리 계산합니다. 수익률을 더하지 마세요.</p>','lower');
}
function renderDay(){
 const x=getDay(tf);
 for(const t of dayFrames){
  const y=tf===t?x:getDay(t);
  const card=$('day-'+t);
  card.innerHTML=daySummary(t,y);card.classList.toggle('dtSelected',tf===t);
  card.setAttribute?.('aria-pressed',String(tf===t));notifyDay(y)
 }
 $('dtName').textContent=labels[tf]+' · '+Intraday.TF[tf].name;
 $('dtLive').innerHTML=dayProgress(x);dayLedger(x);dayPerformance();
 $all('[data-dmode],[data-dphase]').forEach(el=>{
  const active=el.dataset.dphase?el.dataset.dphase===dayPhase:(el.dataset.dmode==='filtered')===dayFiltered;
  el.classList.toggle('on',active);el.setAttribute('aria-pressed',String(active))
 });
 dayLastPaint=Date.now()
}
function dayClick(a){
 if(a.day&&dayFrames.includes(a.day)){choose(a.day);return}
 if(a.dmode&&['base','filtered'].includes(a.dmode)){dayFiltered=a.dmode==='filtered';render();return}
 if(a.dphase&&['full','development','validation','holdout'].includes(a.dphase)){dayPhase=a.dphase;renderDay();return}
 if(a.dchart){opts.intraday=true;const e=document.querySelector('[data-opt="intraday"]');if(e)e.checked=true;location.hash='chart'}
}
function dayTick(){
 if(!dayVisible()||document.hidden)return;
 if(page==='intraday'&&Date.now()-dayLastPaint>=800)renderDay();
 if(page==='chart'){
  const x=getDay(tf);notifyDay(x);
  if(!x){dayChartStrip();dayInline()}
 }
}
