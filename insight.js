'use strict';
// All model inputs are public. Only series with point-in-time history are used.
const factors={funding:[],chain:[]},factorAt={};
const factorURLs={
 funding:FUT+'/fapi/v1/fundingRate?symbol=BTCUSDT&limit=1000',
 chain:'https://community-api.coinmetrics.io/v4/timeseries/asset-metrics?assets=btc&metrics=TxCnt&frequency=1d&page_size=400&paging_from=end'
};
let aiCache=null;
function loadFactors(){
 for(const key of Object.keys(factorURLs)){
  if(busy.has(key)||Date.now()-factorAt[key]<(key==='chain'?3600000:240000))continue;
  busy.add(key);
  get(factorURLs[key]).then(raw=>{
   const a=key==='funding'?raw.filter(r=>r.symbol==='BTCUSDT').map(r=>[r.fundingTime,+r.fundingRate,+r.markPrice]):
     raw.data.filter(r=>r.asset==='btc').map(r=>[Date.parse(r.time)+172800000,+r.TxCnt]);
   const clean=a.filter(([t,v])=>Number.isSafeInteger(t)&&t<=Date.now()&&Number.isFinite(v)&&(key!=='chain'||v>0)).sort((a,b)=>a[0]-b[0]);
   if(!clean.length||clean.some((v,i)=>i&&v[0]===clean[i-1][0]))return;
   factors[key]=clean;factorAt[key]=Date.now();schedule()
  }).catch(()=>{}).finally(()=>busy.delete(key))
 }
}
const sideText=n=>n>0?'롱':n<0?'숏':'관망';
const sideColor=n=>n>0?'green':n<0?'red':'amber';
const sideBadge=n=>'<span class="tag '+sideColor(n)+'">'+sideText(n)+'</span>';
const sideName={ai:'AI 유사 구간',breakout:'거래량 돌파',pullback:'추세 눌림',reversal:'범위 복귀'};
const labelsWhy={
 funding:'유사 사례의 정산 자료가 불완전해 신호를 보류합니다.',
 stale:'최신 시세를 확인할 수 없어 방향 판단을 보류합니다.',
 sample:'겹치지 않는 과거 유사 구간이 16개보다 적습니다.',
 shock:'한 봉의 변동폭이 급증했거나 위아래 경계를 모두 넘었습니다.',
 edge:'거래비용과 손절 폭을 감안하면 뚜렷한 우위가 없습니다.',
 cost:'거래비용이 두 배가 되면 유사 구간의 평균 이점이 사라집니다.',
 trend:'유사 구간에서 앞선 방향이 현재 추세와 반대입니다.',
 flow:'최근 3봉의 체결 압력이 후보 방향과 반대입니다.',
 crowd:'약정이 늘고 같은 방향의 펀딩 부담이 높습니다.',
 reversal:'최근 범위로 복귀한 방향과 후보 방향이 다릅니다.'
};
function getAnalysis(){
 const k=keys(),a=closed(),end=last(a)[0]+step(k),now=Date.now(),period=oiPeriod(),cache=oiCache[period];
 const fresh=!!current(k)&&!!historyAt[k]&&now-end<step(k);
 const oi=cache&&now-last(cache.rows).timestamp<steps[period]+900000?cache.rows.map(x=>[x.timestamp,+x.sumOpenInterest]):[];
 const funding=factors.funding.length&&now-last(factors.funding)[0]<32400000?factors.funding:[];
 const chain=factors.chain.length&&now-last(factors.chain)[0]<172800000?factors.chain:[];
 const tag=[k,a.length,a[0][0],end,last(a).slice(1).join(','),fresh,...[oi,funding,chain].map(s=>s.length&&last(s).join(','))].join('/');
 if(!aiCache||aiCache.tag!==tag||aiCache.live!==!!current(k)){
  const input={step:step(k),market,tf,asof:now,rows:a,oi,funding,chain,stale:!fresh};
  const model=BTCModel.fit(input);
  aiCache={tag,model,eval:null,k,live:!!current(k),fresh,asof:now};
 }
 return aiCache
}
function getValidation(x){return x.eval||(x.eval=x.model.evaluate())}
function priceIf(n){return price(n)+' '+(market==='upbit'?'원':'USDT')}
function displayWhy(p) {
 const o=p.observation,both=p.long.edge<=0&&p.short.edge<=0;
 if(p.rejects.includes('stale'))return labelsWhy.stale;
 if(p.rejects.includes('funding'))return labelsWhy.funding;
 if(both)return (o.trend? (o.trend>0?'상승':'하락')+' 추세지만 ':'')+'유사 구간에서는 비용을 뺀 뒤 롱과 숏 모두 평균 손익이 0 이했습니다.';
 if(p.rejects.length)return labelsWhy[p.rejects[0]];
 return (o.trend===p.signal?'추세와 유사 구간의 결과가 일치합니다.':'유사 구간의 순손익이 '+sideText(p.signal)+' 쪽에 유리했습니다.')+' 비용을 두 배로 가정해도 평균 손익이 양수입니다.'
}
function contrary(p){
 const f=p.observation,s=p.signal||p.candidate;
 if(f.shock)return labelsWhy.shock;
 if(s*f.trend<0)return 'EMA 방향과 ADX는 '+(f.trend>0?'상승':'하락')+' 추세를 가리킵니다.';
 if(f.taker!=null&&s*f.taker<0)return '최근 3봉에서 '+(s>0?'매수호가에 바로 판':'매도호가에 바로 산')+' 비중이 높습니다.';
 if(f.fundPct!=null&&s*f.fundPct>0)return sideText(s)+' 쪽이 직전 펀딩비를 지불했습니다.';
 if(f.ratio<1)return '거래량이 직전 20봉 중앙값을 밑돕니다.';
 return '유사 구간도 손실 사례가 있어 손절 기준을 함께 봐야 합니다.'
}
function triggerPair(p){
 const f=p.observation;
 return [[1,p.next.above,'상단 초과 마감'],[-1,p.next.below,'하단 미만 마감']].map(([n,v,condition])=>
 '<div class="scenario"><b class="'+sideColor(n)+'">'+sideText(n)+' 재검토</b><strong>'+price(v)+'</strong><small>'+condition+'</small></div>').join('')
}
function aiHeadline(p,preview,fresh){
 const direction=fresh?p.signal:0;
 return '<div class="row"><strong class="direction '+sideColor(direction)+'">'+sideText(direction)+'</strong>'+
 '<span class="tag">'+labels[tf]+' 마감 기준</span></div><p>'+displayWhy(p)+'</p>'+
 '<div class="now"><span>지금 마감한다면</span>'+(preview?sideBadge(preview.signal):'<small>갱신 대기</small>')+'</div>'+
 (preview?'<div class="miniLive">가정 종가 '+price(last(rows())[4])+' &nbsp;·&nbsp; 롱 '+ink(preview.long.edge)+' &nbsp; 숏 '+ink(preview.short.edge)+'</div>':'')
}
function showAI(detail=false){
 let x;
 try{x=getAnalysis()}catch{
  $(detail?'strategyDetail':'analysis').innerHTML='<div class="panel pad"><h3>관망</h3><p>마감 봉의 개수와 가격을 확인 중입니다. 연속된 마감 봉 120개 이상이 필요합니다.</p></div>';
  aiCache=null;$('decisionStrip').innerHTML='';return
 }
 const p=x.model.signal,f=p.observation,now=last(rows()),preview=x.fresh?x.model.preview(now):null;
 const markup=aiHeadline(p,preview,x.fresh);
 const estimates='<div class="pairScore"><div><small>롱 평균</small><b>'+ink(p.long.edge)+'</b></div><div><small>숏 평균</small><b>'+ink(p.short.edge)+'</b></div></div>';
 const header='<div class="miniTitle">마감 기준 유사 구간 '+p.n+'개 · 비용 차감 후</div>';
 if(detail){renderStrategy(x,p,preview,markup,estimates);return}
 $('mlClock').textContent=short(f.time)+' KST';
 const result=getValidation(x).strategies.ai;
 const toneGrid=times().map(t=>{const k=market+':'+t,n=study(k).trend;return '<button data-t="'+t+'" title="'+short(study(k).end)+' 마감"><small>'+labels[t]+'</small><b class="'+sideColor(n)+'">'+icon(n>0?'up':n<0?'down':'flat',16)+verdict(n)+(waiting(k)?' *':'')+'</b></button>'}).join('');
 $('analysis').innerHTML='<div class="liveOpinion">'+markup+'</div>'+
 '<div class="break">'+header+estimates+'</div>'+
 '<div><div class="miniTitle">시간봉별 추세</div><div class="trendGrid">'+toneGrid+'</div></div>'+
 '<div class="next"><h4>AI 전략 검증 · '+result.count+'회 · '+pct(result.returnPct)+'</h4><p>'+(x.fresh?(result.fundingMissing?'펀딩 정산 누락으로 순손익이 불완전합니다.':result.count<10?'거래 표본이 적어 우위를 판단하기 어렵습니다.':result.returnPct<=0?'최근 검증 구간에서 비용 차감 후 수익을 내지 못했습니다.':contrary(p)):'저장본에서는 매매 판단을 중지합니다.')+'</p></div>'+
 '<button class="detailsButton" data-link="intelligence">'+icon('intelligence',16)+'판단 근거와 전략 성과 보기</button>';
 const plan=p.signal>0?p.plans[0]:p.plans[1];
 $('decisionStrip').innerHTML='<div class="panel scenarioBar"><div><h2>'+(p.signal?'AI 참고 · 모의 계획':'AI 참고 · 20봉 돌파 조건')+'</h2><small>'+(x.fresh?'다음 마감 '+short(f.time+steps[tf])+' KST':'저장 자료 · '+short(f.time))+'</small></div>'+
 (p.signal?'<div class="scenario"><b>무효화 가격</b><strong class="red">'+price(plan.stop)+'</strong></div><div class="scenario"><b>목표 가격</b><strong class="green">'+price(plan.target)+'</strong></div>':triggerPair(p))+
 '<div class="fine">'+(p.signal?'최대 3봉 보유 · 실제 다음 시가에 따라 가격이 달라집니다.':'다음 봉 거래량 '+fmt(p.next.volume,1)+' BTC 이상과 가격 돌파를 함께 확인하고 다시 평가합니다.')+'</div></div>';
 $('save').classList.toggle('active',book.some(b=>b.k===keys()&&b.end===f.time));
}
function renderStrategy(x,p,preview,markup,estimates){
 const f=p.observation,e=getValidation(x),a=e.strategies.ai;
 const isSpot=market!=='perp',sep=' · ';
 const fmtN=(n,places=2)=>n==null?'자료 없음':pct(n,places);
 const summary='<div class="panel pad"><div class="row"><h2>'+venues[market]+sep+labels[tf]+'</h2><small>'+short(f.time)+' 마감</small></div><div class="liveOpinion">'+markup+'</div><p>반대 근거 · '+contrary(p)+'</p><div class="miniTitle">유사 구간 '+p.n+'개 · 순손익 가중평균</div>'+estimates+'<p>최근 3봉 결과가 겹치지 않는 유사 사례를 비교합니다. '+(isSpot?'현물에서 숏은 하락 시나리오입니다.':'1배 무기한 선물 가격 기준입니다.')+'</p></div>';
 const evidence=[
  ['추세',f.shock?'변동성 급등':f.trend>0?'상승':f.trend<0?'하락':'혼조','ADX '+fmt(f.adx,1)+' · RSI '+fmt(f.rsi,1)],
  ['마감 봉',fmtN(f.movePct),'거래량 '+fmt(f.ratio,2)+'배'],
  ['호가별 체결량 차이',fmtN(f.taker),'최근 3봉 · (매도호가 체결량 − 매수호가 체결량) ÷ 전체 체결량'],
  ['미결제약정',fmtN(f.oiPct),'동일 시각 선물 수량'],
  ['정산 펀딩비',fmtN(f.fundPct,4),f.fundPct==null?'미반영':f.fundPct>0?'롱 지급':f.fundPct<0?'숏 지급':'중립'],
  ['온체인 거래 수',fmtN(f.chainPct),'주간 변화 · 48시간 지연']
 ];
 const evidenceBox=block('판단에 쓰인 지표',table(['항목','관측값','기준'],evidence)+'<p>선물은 바이낸스 무기한 기준입니다. 유사 구간 중 체결량 '+p.overlap[0]+'개, 약정 '+p.overlap[1]+'개, 펀딩 '+p.overlap[2]+'개, 온체인 '+p.overlap[3]+'개에 비교 자료가 있습니다. 빠진 자료는 현재 값으로 채우지 않습니다.</p>');
 const scenarios=block('롱·숏 시나리오', '<p>두 방향을 각각 마감가 '+priceIf(f.price)+'에서 가정합니다. 다음 봉의 실제 시가와 다를 수 있습니다. 관망 중에는 진입 신호가 아닙니다.</p>'+
 table(['관점','손절 기준','목표 기준','손절 폭','비용 2배 평균'],p.plans.map((plan,k)=>[sideBadge(k?-1:1),price(plan.stop),price(plan.target),fmt(100*plan.risk/plan.entry,2)+'%',ink((k?p.short:p.long).costStress)]))+
 '<div class="scenarioBar conditions">'+triggerPair(p)+'</div><p>다음 봉의 거래량이 '+fmt(p.next.volume,1)+' BTC 이상일 때 돌파를 다시 검토합니다. 반대로 범위 안에서 다시 마감하면 해당 돌파 해석을 거둡니다. AI는 유사 구간 손익과 반대 신호까지 보고 별도로 판단합니다.</p>','wide');
 const score=(label,z)=>[label,z.count+'회',z.count?ink(z.returnPct):'—',z.count?ink(z.drawdown):'—',z.count?pct(z.win,1):'—',z.count?ink(z.stressed):'—',e.perp&&z.count?ink(z.fundingPct,3)+(z.fundingMissing?' *':''):'—'];
 const missing=Object.values(e.strategies).some(b=>b.fundingMissing)||e.holdFunding.fundingMissing;
 const warn=missing?'정산 자료가 부족해 일부 펀딩비만 반영했습니다. 기간을 줄여 다시 확인하세요.':a.count===0?'모의 거래가 없어 성과를 판단할 수 없습니다.':a.returnPct<0?'이 구간에서 AI 전략은 비용 차감 후 손실이 났습니다.':a.stressed<0?'비용을 두 배로 올리면 AI 전략 수익이 사라집니다.':'다른 시기에도 같은 성과가 나온다는 보장은 없습니다.';
 const comparison=block('전략별 시간순 검증','<p>'+date(e.from)+' ~ '+date(e.to)+' KST · 마지막 '+e.bars+'봉 · 단순 보유 '+ink(e.hold)+'</p>'+
 table(['전략','거래','누적 손익','거래 종료 기준 낙폭','승률','비용 2배','펀딩 합산'],[score('AI 전체',a),score('　롱만',a.long),score('　숏만',a.short),...Object.keys(sideName).slice(1).map(k=>score(sideName[k],e.strategies[k]))])+
 '<div class="warning">'+warn+' '+(Math.min(a.long.count,a.short.count)<10?'한쪽 거래가 10회 미만이어서 방향별 비교에 주의가 필요합니다.':'')+'</div>'+
 '<p>마지막 30% 구간을 한 봉씩 진행하며 각 시점에 결과가 알려진 과거만 사용합니다. 거래당 최대 3봉, 비용은 편도 7bp입니다. '+(e.perp?'보유 중 정산된 펀딩을 반영합니다. 펀딩 합산은 건별 효과의 단순 합계이며 *는 일부 정산 누락입니다. ':'현물에는 펀딩이 없습니다. ')+' 비용 2배는 같은 거래에 14bp를 적용한 결과입니다. 손익과 낙폭은 거래 종료 시점 기준입니다.</p>','wide');
 const neighbors=block('가장 비슷한 과거 사례',table(['당시 마감 (KST)','롱 손익','숏 손익'],p.nearest.map(n=>[date(n.time),ink(n.long),ink(n.short)]))+'<p>모델이 고른 '+p.n+'개 중 가장 가까운 4개입니다. 이 비중은 향후 승률을 의미하지 않습니다.</p>');
 const checks=block('이번 판단을 바꿀 근거','<p>'+(p.rejects.length?p.rejects.map(k=>labelsWhy[k]).join(' '):'유사 구간의 손익 우위가 사라지거나 역방향 체결량이 늘면 관망으로 재평가합니다.')+'</p>'+
 table(['독립 비교 전략','현재 조건'],[['breakout','20봉 돌파'],['pullback','EMA20 눌림'],['reversal','범위 복귀']].map(([k,label])=>[label,sideBadge(f.shock?0:f[k])]))+'<p>비교 전략은 AI와 별도로 검증합니다. 성과가 가장 높았던 전략으로 자동 교체하지 않습니다.</p>');
 $('strategyDetail').innerHTML='<div class="grid">'+summary+evidenceBox+scenarios+comparison+neighbors+checks+'</div>';
}

