'use strict';
// Only completed perpetual 4h candles can generate the channel strategy's signals.
// Never use the archived report as a source of live decisions.
let signalCache=null,signalStage='holdout',panelStamp='',previousEvent=0;
function latestChannel(z){
 return z?.eligiblePosition||last(z?.trades||[]);
}
function openTrade(){
 const recent=latestChannel(channelSignal());
 if(!recent)return toast('현재 차트에 표시할 모의 거래가 없습니다.');
 const i=rows().findIndex(b=>b[0]===recent.entryTime);
 if(i<0)return toast('가져온 차트 범위에 해당 거래가 없습니다.');
 count=innerWidth<680?44:92;
 offset=Math.max(0,rows().length-i-Math.floor(count*.7));
 cursor=drag=null;opts.channel=true;
 const check=document.querySelector('[data-opt="channel"]');if(check)check.checked=true;
 location.hash='chart';
}
const isSignalChart=()=>market==='perp'&&tf==='4h';
const stageNames={holdout:'이후 검증',full:'전체',development:'개발',validation:'선별',recent:'최근'};
function channelSignal(){
 if(!isSignalChart())return null;
 const k=keys(),a=closed(),z=last(a),now=Date.now(),stamp=z[0]+steps['4h'];
 if(!current(k)||!historyAt[k]||now<stamp||now>=stamp+steps['4h']||a.length<800)return null;
 const tag=[stamp,...z,a.length,factorAt.funding].join('/');
 if(signalCache?.tag!==tag){
  try{
   const result=BTCTrend.live({market,step:steps['4h'],asof:now,rows:a,funding:factors.funding},BTCReport.selection);
   signalCache={tag,result};
  }catch{signalCache=null}
 }
 return signalCache?.result??null;
}
function signalState(z){
 if(!z)return {word:'확인 대기',color:'muted',reason:'바이낸스 무기한 4시간봉을 동기화하면 모의 신호를 계산합니다.'};
 const f=z.plan,p=z.eligiblePosition;
 if(p){
  const now=last(rows()),touched=p.side===1?now[3]<=p.stop:now[2]>=p.stop;
  return {word:touched?'스톱 도달':sideText(p.side)+' 보유 중',color:touched?'amber':sideColor(p.side),
   reason:'모의 진입 '+price(p.entry)+' · 추적 스톱 '+price(p.stop)+(touched?' · 진행 봉에서 도달, 마감 후 기록':' · 추가 진입 없음')};
 }
 if(z.confirmed)return {word:'모의 '+sideText(z.confirmed),color:sideColor(z.confirmed),
  reason:'마감 돌파·장기 추세·체결 방향 일치 · 다음 시가 기준 모의 진입'};
 if(f.signal&&!z.confirmed)return {word:sideText(f.signal)+' 보류',color:'amber',reason:'가격 조건은 충족했지만 방향별 검증을 통과하지 못했습니다.'};
 if(f.flow==null)return {word:'관망',color:'amber',reason:'체결 자료 부족으로 방향을 정할 수 없습니다.'};
 const why=[f.price<=f.upper?'상단 돌파 대기':'',f.trend!==1?'장기 상승 추세 미확인':'',f.flow<=0?'매도호가 체결 비중 50% 이하':''].filter(Boolean);
 return {word:'관망',color:'amber',reason:why.join(' · ')||'방향별 진입 조건 대기'};
}
function renderSignals(){
 const focus=page==='signals',chart=page==='chart';
 const el=chart?$('strip4h'):focus?$('signalNow'):$('test4h');
 el.hidden=false;
 const z=channelSignal(),s=signalState(z),f=z?.plan;
 const header='<div class="sgHead"><small>BTCUSDT 무기한 · 4시간</small><strong class="'+s.color+'">'+s.word+'</strong></div>';
 const recent=latestChannel(z);
 const end=f?date(f.time)+' KST 마감':'실시간 자료 확인 중';
 if(!focus){
  if(!isSignalChart()||page==='backtest'){
   el.innerHTML='<button data-link="signals" class="sgBar panel"><span class="amber">'+icon('pulse')+' 장기 전략 시그널</span><span>BTCUSDT 무기한 · 4시간 전용</span><b>펀딩 포함 검증 보기</b></button>';
  }else{
   el.innerHTML='<button data-link="signals" class="sgBar panel"><span class="amber">'+icon('pulse')+' 돌파 전략 <b class="'+s.color+'">'+s.word+'</b></span><span>'+s.reason+'</span><b>장기 검증 보기</b></button>';
  }
 }else{
  const p=z?.position,plan=z?.confirmed;
  const badge=(ok,txt)=>'<span class="tag '+(ok?'green':'muted')+'">'+(ok?'충족':'대기')+' · '+txt+'</span>';
  const rules=f?'<div class="sgRules">'+badge(f.price>f.upper,'60봉 상단 돌파')+badge(f.trend===1,'240봉선 상승·상회')+badge(f.flow>0,'매도호가 체결 50% 초과')+'</div>':'';
  const details=f?metric(['마감가',price(f.price)],['다음 돌파 상단',price(f.nextHigh)],['240봉 평균',price(f.base)],['3봉 체결 차이',ink(f.flow)],['다음 마감',short(f.time+steps['4h'])]):'';
  const note=p?'모의 진입 시각 '+date(p.entryTime)+' · 최초 스톱 '+price(p.initialStop)+' · 변동성에 따른 모의 비중 '+pct(p.size*100,1):plan?'돌파 마감 다음 시가에 모의 진입합니다. 초기 손절 거리는 '+price(f.width)+' USDT입니다.':'다음 상단을 종가로 넘고 장기 추세와 체결 방향이 함께 확인돼야 합니다.';
  el.innerHTML='<div class="panel pad sgNow"><div class="row">'+header+'<small>'+end+'</small></div><p>'+s.reason+'</p>'+rules+details+
   '<p>'+(f?note+' ':'')+'롱은 비용에 민감해 모의 관찰만 합니다. 숏은 개발·선별 구간에서 손실이 나 신호를 보류합니다.</p>'+
   '<div class="sgRules"><button class="plain" data-link="chart">현재 차트 보기</button>'+
   (recent?'<button class="plain" data-latest="1">최근 모의 진입 보기 · '+short(recent.entryTime)+'</button>':'')+'</div></div>';
  showExperiment()
 }
 if(!z)return;
 const closedTrade=last(z.trades);
 if(previousEvent&&f.time>previousEvent){
  if(z.confirmed)toast('4시간 마감 · '+s.word+' 시그널');
  else if(closedTrade?.exitBar===f.time-steps['4h'])toast('4시간 마감 · 모의 포지션 종료');
  else if(f.signal)toast('4시간 마감 · '+s.word);
 }
 previousEvent=f.time
}
function showExperiment(){
 const r=BTCReport,j=signalStage,p=r.phases[j],s=p.selected;
 const stamp=j+'/'+(innerWidth<680);if(panelStamp===stamp)return;panelStamp=stamp;
 const stages=Object.entries(stageNames).map(([k,v])=>'<button data-stage="'+k+'" aria-pressed="'+(j===k)+'" class="'+(j===k?'on':'')+'">'+v+'</button>').join('');
 const dateRange=date(p.from)+' ~ '+date(p.to)+' KST';
 const summary='<div class="sgTitle"><h2>장기 백테스트</h2><div class="seg">'+stages+'</div></div><div class="panel pad"><div class="row"><h3>'+stageNames[j]+' · '+fmt(p.bars)+'봉</h3><small>'+dateRange+'</small></div>'+
 metric(['모의 롱 순수익',ink(s.returnPct)],['4시간 종가 낙폭',ink(s.closeDD)],['거래 수',s.count+'건'],['거래비용 2배',ink(s.stressed)],['최고 수익 1건 제외',s.count>1?ink(s.withoutBest):'—'])+
 '<div class="warning">'+(!s.count?'진입이 없어 성과를 판단할 수 없습니다.':j==='full'||j==='development'?'전략을 고를 때 본 구간이 포함됩니다. 이후 검증 결과를 함께 확인하세요.':s.stressed<=0?'거래비용을 두 배로 높이면 손실입니다. 실전 수익성을 확인하기 어렵습니다.':'거래비용을 두 배로 높여도 이 구간의 순손익은 양수였습니다.')+'</div></div>';
 const score=(name,b)=>[name,b.count+'건',b.count?ink(b.gross):'—',b.count?ink(b.beforeFunding):'—',b.count?ink(b.returnPct):'—',b.count?ink(b.stressed):'—',b.count?ink(b.drawdown):'—',b.count?pct(b.win,1):'—'];
 const scores=block('롱·숏과 거래비용 비교',table(['규칙','거래 수','가격 손익','수수료·슬리피지 후','펀딩 포함','비용 2배','종료 기준 낙폭','승률'],[
 score('채택 · 돌파 롱',s),score('보류 · 돌파 숏',p.both.short),score('보류 · 반등 실패 숏',p.fade),score('방향 제한 전 · 양방향',p.both.all),
 score('기존 AI · 롱',p.legacy.long),score('기존 AI · 숏',p.legacy.short),score('기존 AI · 양방향',p.legacy.all),score('기존 AI · 위험 조정',p.riskLegacy),score('펀딩 학습 AI',p.funded.all)])+
 '<p>비교 기준은 현금 0%, 분기마다 1배로 조정한 무기한 롱 '+ink(p.hold)+'입니다. 선택한 전략은 보유 중 '+fmt(s.fundingCount)+'번 정산했습니다. 각 열은 해당 단계까지 비용을 반영한 복리 수익률입니다.</p>','lower');
 const ledger=r.ledger.filter(t=>t[0]>=p.from&&t[1]<p.to);
 const points=[0],dates=[date(p.from).slice(2,10)];
 for(const t of ledger){points.push((100+last(points))*(1+t[5]/100)-100);dates.push(date(t[1]).slice(2,10))}
 const lines=ledger.length?graph([[points,orange]],dates,1,'%'):'<p>해당 기간에 모의 롱 진입 내역이 없습니다.</p>';
 const events=ledger.length?table(['진입 (KST)','종료 봉 시작','진입가','종료가','펀딩 효과','순손익'],ledger.slice(-8).reverse().map(t=>[short(t[0]),short(t[1]),fmt(t[3],1),fmt(t[4],1),ink(t[6],3),ink(t[5])])):'';
 const curve=block('돌파 롱 · 거래 종료별 누적 손익',lines+'<small>가로축은 거래 순서입니다. 아래는 해당 기간의 최근 8건까지 표시합니다. 펀딩 효과는 거래 시작 자산 대비 비율입니다.</small>'+events,'lower');
 const ann=block('연도별 결과',table(['연도 (UTC)','롱 거래','돌파 롱','돌파 숏','기존 AI','분기 조정 롱'],Object.entries(r.years).map(([y,o])=>[y,o.selected.count+'건',ink(o.selected.returnPct),ink(o.short.returnPct),ink(o.legacy.returnPct),ink(o.hold)]))+'<p>2020년은 7월부터, 마지막 해는 '+date(r.end)+' KST 마감까지 집계했습니다.</p>');
 const old=r.old;
 const loss=block('기존 300봉에서 왜 손실이 났나',table(['방향','거래','비용 전','거래비용 후','펀딩 포함'],[['롱',old.long],['숏',old.short],['합계',old.all]].map(([k,b])=>[k,b.count,ink(b.gross),ink(b.beforeFunding),ink(b.returnPct)]))+
 '<p>고정 사례 · '+date(r.oldStart)+' ~ '+date(r.end)+' KST</p><p>롱 3건 중 추세가 불명확했던 2건이 손절됐습니다. 숏은 37건 중 10건이 손절됐고 평균 손실 폭이 평균 이익 폭보다 컸습니다. 잦은 거래로 비용 차감 뒤 손실로 돌아섰습니다.</p>');
 const methods='<details class="panel pad lower"><summary>신호 생성 규칙과 펀딩 계산</summary><p>직전 60봉 고가를 종가로 넘고, 240봉 단순평균 위에서 평균선이 6봉 전보다 높으며 최근 3봉에서 파는 쪽이 부른 가격(매도호가)에 바로 산 수량이 전체 체결량의 절반을 넘어야 합니다. 숏은 반대로 계산합니다. 미완성 봉으로 신호를 확정하지 않습니다.</p>'+
 '<p>다음 시가 진입 · 최근 20개 진폭(TR) 평균의 3배를 초기 손절 폭으로 둡니다. 손절 시 모의 자산 1%를 잃는 크기까지, 최대 1배로 제한합니다. 실제 손실은 갭과 비용 때문에 커질 수 있습니다. 30봉 저점으로 스톱을 올리며 분기 마지막 봉에는 종료합니다. 분기 경계는 UTC입니다.</p>'+
 '<p>2020년 7월~2023년에 30·60·120봉을 비교해 비용 2배 기준 양방향 수익률이 높은 길이를 골랐습니다. 방향별로 개발 15건, 2024년 선별 5건 이상이며 양쪽 모두 비용 2배 손익이 양수여야 합니다. 2025년 1월~2026년 10월은 선택 후 평가, 2026년 11월 이후는 처음 문제를 발견한 최근 구간입니다.</p>'+
 '<p>편도 수수료 5bp와 슬리피지 2bp를 반영했습니다. 두 배 실험은 이 둘만 높입니다. 보유 중 실제 정산 펀딩률과 표시가격을 사용하고 정산 직후 진입으로 가정합니다. '+fmt(r.settlements)+'회 중 초기 '+fmt(r.proxy)+'회의 표시가격은 동일 시각 바이낸스 4시간 표시가격 시가로 대체했습니다. 세금·강제청산은 제외합니다.</p>'+
 '<p>기존 AI는 999봉 안에서 비교하고 지표 초기값은 이어서 계산합니다. 과거 미결제약정은 최근 '+r.oi+'개만 반영했습니다. AI의 위험 조정 버전은 동일한 1% 손절 예산을 적용합니다. 채널 전략은 가격과 체결량으로 신호를 만들고 펀딩은 손익에 반영합니다.</p></details>';
 $('experiment').innerHTML=summary+scores+curve+'<div class="grid lower">'+ann+loss+'</div>'+methods;
}
