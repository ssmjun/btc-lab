'use strict';
const icons={
chart:'M4 5v14m8-17v19m8-15v12M2 9h4v6H2zM10 6h4v8h-4zM18 10h4v5h-4z',
futures:'M3 20V4m0 16h18M6 15l5-6 4 3 6-8',liq:'m12 3 10 5-10 5L2 8zM2 12l10 5 10-5M2 16l10 5 10-5',
chain:'M5 14a4 4 0 0 1 0-6l4-4a4 4 0 0 1 6 0M19 10a4 4 0 0 1 0 6l-4 4a4 4 0 0 1-6 0M8 16l8-8',
backtest:'M8 3h8m-6 0v7L4 19q-1 2 2 2h12q3 0 2-2l-6-9V3M8 14h8',journal:'M6 3h13v18H6a2 2 0 0 1-2-2V5q0-2 2-2M4 18h15M9 8h6m-6 4h5',
refresh:'M20 10a8 8 0 0 0-14-4L3 9m0-5v5h5m-5 5a8 8 0 0 0 14 4l3-3m0 5v-5h-5',
info:'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0M12 16v-5m0-4v.3',close:'M6 6l12 12M6 18 18 6',
expand:'M3 9V3h6M15 3h6v6m0 6v6h-6m-6 0H3v-6',shrink:'M9 3v6H3m18 0h-6V3M3 15h6v6m6 0v-6h6',
target:'M20 12a8 8 0 1 1-16 0 8 8 0 0 1 16 0M12 2v4m0 12v4M2 12h4m12 0h4m-10 0h.1',
pulse:'M2 12h5l3-9 4 18 3-9h5',bookmark:'M6 3h12a1 1 0 0 1 1 1v17l-7-4-7 4V4a1 1 0 0 1 1-1',
tune:'M4 6h5m4 0h7M4 12h10m4 0h2M4 18h2m4 0h10M9 4h4v4H9zM14 10h4v4h-4zM6 16h4v4H6z',
percent:'M4 20 20 4M10 7a3 3 0 1 1-6 0 3 3 0 0 1 6 0m10 10a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
up:'M3 17l6-6 4 4 8-9M15 6h6v6',down:'M3 6l6 6 4-4 8 9m-6 0h6v-6',flat:'M3 12h18m-4-4 4 4-4 4'
};
const icon=(k,size=18,color='currentColor')=>'<svg width="'+size+'" height="'+size+'" viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="'+color+'" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="'+icons[k]+'"/></svg>';
icons.intelligence='M12 2l2.8 7.2L22 12l-7.2 2.8L12 22l-2.8-7.2L2 12l7.2-2.8z';
icons.signals="M2 12h5l3-8 4 16 3-8h5";
icons.intraday='M13 2 4 14h7l-1 8 10-12h-8Z';
icons.research='M5 3v18M2 7h6m8-4v18m-3-6h6M8 16l4-6 4 1 5-7';
const pages={chart:'차트 분석',intraday:'단타',research:'펀딩 전략',signals:'4시간 전략',intelligence:'AI 전략',futures:'선물 지표',liq:'청산맵',chain:'온체인',backtest:'백테스트',journal:'복기'};
const $all=q=>Array.from(document.querySelectorAll(q)),item=(k,v)=>'<div><small>'+k+'</small><b>'+v+'</b></div>',ink=(n,p=2)=>'<span class="'+tone(n)+'">'+pct(n,p)+'</span>';
const block=(h,x,cls='')=>'<article class="panel pad '+cls+'"><h2>'+h+'</h2>'+x+'</article>';
const table=(cols,list)=>'<div class="scroll"><table><thead><tr>'+cols.map(c=>'<th>'+c+'</th>').join('')+'</tr></thead><tbody>'+list.map(r=>'<tr>'+r.map(c=>'<td>'+c+'</td>').join('')+'</tr>').join('')+'</tbody></table></div>';
const metric=(...list)=>'<div class="metrics">'+list.map(a=>item(...a)).join('')+'</div>';
const kst=k=>(seen[k]?(waiting(k)?'지연 · ':''):'저장본 · ')+short(received(k))+' KST';
const waiting=k=>!seen[k]||failure[k]||Date.now()-seen[k]>({hash:360000,oi:100000,mark:100000}[k]||150000);
const tickers=()=>{const m=market,b=closed(m+':1h').slice(-24),c=last(rows())[4],src=quotes[m],ok=src&&Date.now()-src.time<120000;
 const q=ok?src:{o:b[0][1],h:hi(b),l:lo(b),v:b.reduce((s,r)=>s+r[5],0)},change=((ok?c:last(b)[4])/q.o-1)*100,tag=ok?'24시간':'직전 24시간';
 $('venue').textContent=venues[m];$('quote').innerHTML='<strong>'+price(c)+'</strong>'+ink(change)+'<small>'+(ok?'24시간':'직전 24시간')+'</small>';
 $('stats').innerHTML=[[tag+' 고가',price(q.h)],[tag+' 저가',price(q.l)],[tag+' 거래량',fmt(q.v)+' <small>BTC</small>'],['미결제약정',fmt(d.oi.openInterest)+' <small>BTC</small>'],['표시 펀딩비',ink(100*d.mark.lastFundingRate,4)]].map(([n,v])=>'<div><label>'+n+'</label><b>'+v+'</b></div>').join('');
};
const verdict=t=>t===1?'상승':t===-1?'하락':'혼조';
let pinned=false,frame=0,lastPaint=0,alertTimer;
function toast(s){$('toast').textContent=s;clearTimeout(alertTimer);alertTimer=setTimeout(()=>$('toast').textContent='',2900)}
function summaries(){
 let change=(last(d.oiHist).sumOpenInterest/d.oiHist.at(-25).sumOpenInterest-1)*100;
 const card=(link,ic,color,name,v,other,plot,desc)=>'<button class="summary" data-link="'+link+'"><div class="row"><h2>'+icon(ic,17,color)+name+'</h2><span class="more">'+icon('expand',14)+'</span></div><div class="row"><strong>'+v+'</strong><small>'+other+'</small></div>'+plot+'<div class="caption">'+desc+'</div></button>';
 const series=closed('perp:1h').slice(-48).map(b=>b[4]);
 $('summaries').innerHTML=card('futures','futures',purple,'미결제약정',fmt(d.oi.openInterest)+' <small>BTC</small>',ink(change)+' · 24h',spark(d.oiHist.map(r=>+r.sumOpenInterest),purple),'바이낸스 무기한 · '+kst('oi'))+
 card('futures','percent',green,'펀딩비',pct(d.mark.lastFundingRate*100,4),'최근 30회 정산',spark(d.fund.map(r=>+r.fundingRate*100),green,true),'직전 정산 '+pct(last(d.fund).fundingRate*100,4)+' · '+(waiting('mark')?'저장본':clock(d.mark.time)))+
 card('liq','liq',orange,'청산맵',fmt(d.mark.markPrice,1)+' <small>USDT</small>','표시 가격',heatMap(series,true),'추정 구간 · '+(force?'체결 표본 '+trades.length+'건':'체결 연결 대기'))+
 card('chain','chain',blue,'온체인',fmt(d.pool.count)+' <small>건</small>','미확정 거래',spark(d.blocks.slice().reverse().map(b=>b.tx_count),blue),'최근 블록별 거래 수 · '+(waiting('blocks')?'저장본':clock(received('blocks'))))
}
const boot=Date.now();
function state(){
 const k=keys(),live=current(k),wsLive=live&&Date.now()-quoteWS<6000&&via[k]==='WS',st=$('status');
 st.innerHTML='<i></i>'+(wsLive?'실시간':live?'자동 갱신':seen[k]?'연결 지연':'저장본');st.classList.toggle('live',!!live);
 let issues=[];
 if(!live)issues.push((seen[k]?'연결 지연':'저장된 차트')+' · '+date(received(k))+' KST 기준');
 if([...times(),'1h'].some(t=>waiting(market+':'+t)))issues.push('일부 시간봉은 저장본');
 if(['mark','oi','oiHist','fund','perp:1h'].some(waiting))issues.push('선물 지표 일부 저장본');
 if(['blocks','hash','pool','fees'].some(waiting))issues.push('온체인 일부 저장본');
 $('notice').hidden=!issues.length;$('notice').textContent=Date.now()-boot<8000&&issues.length?'최신 데이터를 확인하고 있습니다. 현재는 저장된 값이 일부 포함됩니다.':issues.join('  /  ')+(issues.length?' · 상세 시각은 데이터 상태에서 확인하세요.':'');
 $('source').textContent=(wsLive?'WebSocket':live?'API 갱신':'마지막 시세')+' · '+clock(received(k))+' KST';
 let remaining=Math.max(0,Math.floor((last(rows())[0]+steps[tf]-Date.now())/1000)),hours=Math.floor(remaining/3600);
 $('timer').textContent=!live?'기준 '+short(received(k)):'봉 마감까지 '+(hours?String(hours).padStart(2,'0')+':':'')+[Math.floor(remaining/60)%60,remaining%60].map(x=>String(x).padStart(2,'0')).join(':');
}
function render(){
 tickers();state();
 if(page==='intraday')renderDay();
 if(page==='research')renderEvent();
 if(page==='signals'||page==='backtest'||(page==='chart'&&!dayActive()))renderSignals();
 if(page==='chart'){
  const intra=dayActive();$('shortStrip').hidden=!intra;$('dayNote').hidden=!intra;$('aiNote').hidden=intra;$('decisionStrip').hidden=intra;
  if(intra){dayChartStrip();dayInline();if(opts.aiTrades)try{getAnalysis()}catch{aiCache=null}}
  else showAI();
  summaries();draw()
 }
 if(page==='intelligence')showAI(true);
 if(page==='liq')drawLiq();
 if(page==='futures')futures();
 if(page==='chain')chain();
 if(page==='backtest')bt();
 if(page==='journal')review();
}
function schedule(){if(frame)return;frame=setTimeout(()=>{frame=0;render();lastPaint=Date.now()},Math.max(0,450-Date.now()+lastPaint))}

function risk(p,l){return [p*(1-1/l)/.995,p*(1+1/l)/1.005]}
function heatMap(series,mini=false){
 const w=mini?260:800,h=mini?54:348,x0=mini?0:65,H=mini?h:h-38,W=w-x0-6,n=series.length,bins=mini?18:58,
 low=Math.min(...series)*.895,high=Math.max(...series)*1.105,dy=H/bins,dx=W/n,cy=p=>H*(high-p)/(high-low),x=i=>x0+dx*(i+.5);
 let html='<svg width="100%" class="'+(mini?'spark':'responsive')+'" viewBox="0 0 '+w+' '+h+'" '+(mini?'preserveAspectRatio="none"':'')+'>';
 if(!mini)for(let i=0;i<6;i++){let v=low+(high-low)*i/5,y=cy(v);html+='<path d="M'+x0+' '+y+'H800" stroke="#2a313f"/><text x="0" y="'+Math.max(14,y+4)+'" fill="'+gray+'" font-size="15">'+fmt(v)+'</text>'}
 for(let i=0;i<n;i++){
  const sides=[new Map(),new Map()];
  for(let p of series.slice(Math.max(0,i-11),i+1))for(let l of [10,25,50,100])risk(p,l).forEach((v,j)=>{let b=Math.floor(cy(v)/dy);sides[j].set(b,(sides[j].get(b)||0)+1)});
  sides.forEach((buckets,j)=>buckets.forEach((v,b)=>{html+='<rect x="'+(x(i)-dx/2)+'" y="'+(b*dy)+'" width="'+(dx+.25)+'" height="'+dy+'" fill="'+(j?green:red)+'" opacity="'+Math.min(.93,.07+.125*v)+'">'+(mini?'':'<title>'+fmt(high-(b+.5)*(high-low)/bins)+' USDT 부근 · '+(j?'숏':'롱')+' 가정 '+v+'건</title>')+'</rect>'}))
 }
 html+='<polyline points="'+series.map((p,i)=>x(i)+','+cy(p)).join(' ')+'" fill="none" stroke="#f5f0dc" stroke-width="'+(mini?1.3:2.5)+'"/>';
 if(!mini){const a=closed('perp:1h').slice(-n);for(let i of [0,12,24,36,47])html+='<text fill="'+gray+'" x="'+x(i)+'" y="340" font-size="15" text-anchor="'+(i===0?'start':i===47?'end':'middle')+'">'+short(a[i][0]+3600000)+'</text>'}
 return html+'</svg>'
}
function ladder(){
 const p=$('entry').value===''?+d.mark.markPrice:+$('entry').value;
 $('ladder').innerHTML=!(p>0&&p<1e12)?'<p>진입가를 확인해 주세요.</p>':'<p>기준 '+price(p,'perp')+' USDT</p>'+table(['배율','롱 추정','숏 추정'],[10,25,50,100].map(l=>[l+'×',...risk(p,l).map((v,j)=>'<span class="'+(j?'green':'red')+'">'+price(v,'perp')+'</span>')]));
}
function drawLiq(){
 const a=closed('perp:1h').slice(-48);
 $('heat').innerHTML=heatMap(a.map(b=>b[4]));
 $('heatNote').textContent='최근 48시간 · 각 열은 그 시점까지 최대 12개 시간봉의 종가와 4개 배율을 동일 가중으로 집계합니다. 실제 포지션 수량은 알 수 없습니다. '+kst('perp:1h');
 $('entry').placeholder=price(d.mark.markPrice,'perp');ladder();
 $('forceState').innerHTML='<span class="tag '+(force?'green':'amber')+'">'+(force?'연결됨':'연결 대기')+'</span>';
 $('orders').innerHTML=trades.length?table(['한국 시간','청산 방향','평균 체결가','체결량 (BTC)','체결액 (USDT)'],trades.map(o=>[short(o.t)+':'+clock(o.t).slice(-2),o.long?'<span class="red">롱</span>':'<span class="green">숏</span>',fmt(o.p,2),fmt(o.q,3),fmt(o.q*o.p)])):'<p>'+(force?'아직 수신된 체결이 없습니다.':'실시간 수신이 시작되면 이곳에 체결을 표시합니다.')+'</p>';
}
function futures(){
 const a=d.oiHist,b=d.fund,v=d.mark,prices=closed('perp:1h'),index=prices.findIndex(r=>r[0]+3600000===last(a).timestamp),oi=n=>100*(last(a).sumOpenInterest/a.at(-1-n).sumOpenInterest-1),pr=n=>100*(prices[index][4]/prices[index-n][4]-1),aligned=index>=24&&last(a).timestamp-a.at(-25).timestamp===24*3600000;
 let interpretation='기준 시각이 달라 흐름 비교를 보류합니다.';
 if(aligned&&!waiting('perp:1h')&&!waiting('oiHist'))interpretation='최근 24시간에 선물 가격은 '+pct(pr(24))+', 미결제약정은 '+pct(oi(24))+' 움직였습니다. '+(oi(24)>0?'미결제 계약 수가 늘었지만 롱과 숏 중 어느 쪽이 주도했는지는 알 수 없습니다.':'미결제 계약 수가 줄었습니다. 자발적 정리와 강제청산은 구분할 수 없습니다.');
 $('futContent').innerHTML=block('미결제약정','<h3>'+fmt(d.oi.openInterest,2)+' BTC</h3><p>시간별 변화 · 1시간 '+ink(oi(1))+' &nbsp; 24시간 '+ink(oi(24))+'</p>'+graph([[a.map(z=>+z.sumOpenInterest),purple]],a.map(z=>short(z.timestamp)))+'<small>시간별 BTC 수량 · '+kst('oiHist')+'</small>')+
 block('펀딩비','<h3>'+ink(100*v.lastFundingRate,4)+'</h3><p>표시율 · 다음 정산 예정 '+short(v.nextFundingTime)+' KST</p>'+graph([[b.map(z=>100*z.fundingRate),green]],b.map(z=>short(z.fundingTime)),4,'%',true)+'<small>실제 정산 내역 · 최근 '+b.length+'회 · '+kst('fund')+'</small>')+
 block('가격과 계약 수','<p>'+interpretation+'</p>'+metric(['최근 비교 시각',short(last(a).timestamp)],['선물 표시 가격',price(v.markPrice,'perp')],['지수 대비',ink((v.markPrice/v.indexPrice-1)*100,3)])+'<small>단위 USDT · '+kst('mark')+'</small>')+
 block('최근 정산','<p>양수면 롱이 숏에게, 음수면 숏이 롱에게 지급합니다. 표시율은 정산 전까지 달라질 수 있습니다.</p>'+table(['정산 시각 (KST)','정산율'],b.slice(-4).reverse().map(z=>[date(z.fundingTime),ink(100*z.fundingRate,4)])));
}
function chain(){
 const b=d.blocks,a=b.slice().reverse(),f=d.fees;
 $('chainContent').innerHTML=block('네트워크 혼잡도','<h3>'+fmt(d.pool.count)+'건 대기</h3><p>미확정 거래 규모 '+fmt(d.pool.vsize/1e6,2)+' MvB · '+kst('pool')+'</p>'+metric(['다음 블록',fmt(f.fastestFee)],['30분 예상',fmt(f.halfHourFee)],['1시간 예상',fmt(f.hourFee)])+'<small>추천 수수료 (sat/vB) · '+kst('fees')+'</small><p>처리 시간을 추정하는 지표입니다. 거래소 입출금이나 매수세를 뜻하지 않습니다.</p>')+
 block('채굴 현황','<h3>'+fmt(d.hash.currentHashrate/1e18,1)+' EH/s</h3><p>네트워크 해시레이트 · '+kst('hash')+'</p>'+metric(['최근 블록 높이',fmt(b[0].height)],['난이도',fmt(d.hash.currentDifficulty/1e12,2)+' T'])+'<small>최근 블록 기록 시각 · '+date(b[0].timestamp*1000)+' KST</small>')+
 block('블록별 확정 거래','<p>최근 '+a.length+'개 블록 · '+fmt(a.reduce((s,z)=>s+z.tx_count,0))+'건</p>'+graph([[a.map(z=>z.tx_count),blue]],a.map(z=>clock(z.timestamp*1000).slice(0,5)))+'<small>블록에 포함된 거래 수 · '+kst('blocks')+'</small>')+
 block('최신 블록',table(['높이','기록 시각 (KST)','확정 거래','크기'],b.slice(0,6).map(z=>[fmt(z.height),clock(z.timestamp*1000),fmt(z.tx_count)+'건',fmt(z.size/1e6,2)+' MB'])))
}
let prevBT='';
function bt(){
 const target=market+':'+$('btTf').value,r=closed(target),st=$('strategy').value,fee=+$('fee').value,slip=+$('slip').value,oos=$('oos').value==='1';
 const key=[factorAt.funding,target,r.length,last(r)[0],st,fee,slip,oos,!!seen[target],$('btForm').checkValidity()].join('/');
 if(prevBT===key)return;prevBT=key;
 try{
  if(!$('btForm').checkValidity())throw Error('입력한 비용을 확인하세요.');
  const z=runBacktest(r,{strategy:st,fee,slip,oos,market,funding:factors.funding}),dates=z.equity.map((n,i)=>date(z.startTime+step(target)*i).slice(2,16));
  $('btStamp').textContent=venues[market]+' · '+labels[$('btTf').value]+' · '+(seen[target]?'마감 봉':'저장본')+' '+z.bars+'개 평가';
  $('results').innerHTML='<div class="panel pad lower">'+metric(['전략 수익률',ink(z.ret)],['단순 보유',ink(z.hold)],['최대 낙폭',ink(z.mdd)],['승률',pct(z.win,1)],['거래 횟수',z.count+'회'])+
  '<div class="legend"><span class="amber">● 전략</span><span class="purple">● 단순 보유</span><span>'+date(z.startTime)+' ~ '+date(z.endTime)+' KST</span></div>'+graph([[z.benchmark,purple],[z.equity,orange]],dates.map(x=>z.endTime-z.startTime>86400000*150?x.slice(0,8):x.slice(3,11)),1,'%')+
  '<p>'+(st==='ema'?'EMA20이 EMA50보다 높을 때만 보유합니다.':'직전 20봉 고가를 종가로 넘으면 매수하고 직전 10봉 저가를 종가로 밑돌면 정리합니다.')+' 신호 다음 봉의 시가에 체결하고 마지막 보유분은 최종 종가로 정산합니다. 두 방식 모두 1배 매수 또는 현금 기준이며 편도 '+fee+'bp의 수수료와 '+slip+'bp의 슬리피지를 적용합니다. 1bp는 0.01%입니다.</p><small>최대 낙폭은 종가 기준입니다. '+(market==='perp'?'실제 펀딩 '+z.fundingCount+'건 반영 · 거래별 합산 '+pct(z.fundingPct,3)+(z.fundingMissing||z.holdFunding.fundingMissing?' · 일부 정산 누락 (전략 '+z.fundingMissing+'건, 보유 '+z.holdFunding.fundingMissing+'건). 확인된 정산만 포함합니다.':' · 정산 누락 없음. ')+(z.holdExhaustedAt||z.exhaustedAt?'종가 기준 원금 소진 시 해당 계산을 중단했습니다. ':''):'현물은 펀딩비가 없습니다. ')+'진입 시 1배, 수량 고정. 강제청산·세금은 제외했습니다. 과거 결과로 미래 수익을 보장할 수 없습니다.</small></div>'+
  block('모의 거래 내역',z.count?table(['진입 (KST)','종료 (KST)','진입가','종료가','펀딩 효과','순수익률'],z.trades.slice().reverse().map(t=>[date(t.entryTime),date(t.exitTime)+(t.forced?' · 최종':''),price(t.entry),price(t.exit),market==='perp'?ink(t.fundingPct,3)+(t.fundingMissing?' *':''):'—',ink(t.ret)])):'<p>평가 기간에 진입 조건이 없었습니다.</p>','lower');
 }catch(e){$('results').textContent=e.message;prevBT=''}
}

function saveBook(){
 try{localStorage.setItem('btc-note.v1',JSON.stringify(book));return true}catch{toast('이 브라우저는 저장을 지원하지 않아 현재 탭에서만 유지됩니다.');return false}
}
function review(){
 $('journals').innerHTML=book.length?book.map(({k,end,top,bottom,close,side},i)=>{
  const a=closed(k).filter(b=>b[0]>=end&&b[0]<end+3*step(k)),[m,t]=k.split(':');
  const verdict=b=>b[4]>top?'<span class="green">상단 위 마감</span>':b[4]<bottom?'<span class="red">하단 아래 마감</span>':b[2]>top||b[3]<bottom?'꼬리 후 복귀':'범위 안';
  return block(venues[m]+' · '+labels[t]+' · '+date(end)+' KST','<p>'+(side===0||side===1||side===-1?'AI 마감 관점 '+sideText(side)+' · ':'')+'기준 종가 '+price(close,m)+' · 하단 '+price(bottom,m)+' · 상단 '+price(top,m)+'</p>'+
  table(['봉 마감','종가','판정'],[0,1,2].map(j=>{const b=a.find(v=>v[0]===end+j*step(k)),when=end+(j+1)*step(k);return [short(when),b?price(b[4],m):'—',b?verdict(b):when>Date.now()?'마감 전':'시세 미확인']}))+'<button class="secondary" data-del="'+i+'">기록 삭제</button>','lower')
 }).join(''):block('저장된 기준이 없습니다.','<p>차트의 분석 노트에서 책갈피를 누르면 직전 20봉의 상단과 하단을 고정해 이후 세 봉을 비교할 수 있어요.</p><button data-link="chart" class="secondary">차트 보기</button>');
}
function info(){
 const flags=[['선택 차트',keys()],...times().filter(t=>t!==tf).map(t=>[labels[t],market+':'+t]),['미결제약정','oi'],['시간별 약정','oiHist'],['표시 가격과 펀딩비','mark'],['펀딩 정산','fund'],['시간별 선물 가격','perp:1h'],['확정 거래','blocks'],['미확정 거래','pool'],['네트워크 수수료','fees'],['채굴','hash']];
 $('health').innerHTML='<p>한국 시간 기준입니다. 새 시세를 받지 못하면 마지막으로 확인한 자료를 남깁니다.</p>'+table(['항목','자료','마지막 수신'],flags.map(([n,k])=>[n,seen[k]?(waiting(k)?'지연':via[k]||'API'):'저장본',short(received(k))]))+
 '<h3>가격과 분석</h3><p>바이낸스 캔들은 실시간 스트림을 먼저 사용하고 끊기면 공개 API로 갱신합니다. 업비트는 호출 제한에 따라 주기적으로 조회합니다. 차트와 EMA는 진행 봉을 포함합니다. AI 전략 화면에서 마감 신호와 진행 중 임시 신호를 구분하세요. 롱·종료 표시는 4시간 돌파 전략의 모의 진입·종료입니다. L과 S는 각각 비교용 AI 모의 롱과 숏 진입입니다. 추세는 좌우 두 개의 완료 봉으로 확인한 최근 고점·저점 두 쌍으로 정합니다. 지지·저항은 마지막 판단 봉을 뺀 직전 20봉의 저가·고가입니다.</p><h3>선물과 백테스트 겹쳐 보기</h3><p>지표 메뉴에서 OI는 같은 시간축의 미결제약정 수량, F는 펀딩 정산이 있었던 봉입니다. 녹색은 양수, 빨강은 음수입니다. 여러 회차가 한 봉에 속하면 마지막 회차를 표시합니다. B와 S는 20봉 돌파 전략의 모의 진입과 종료, 끝의 별표는 표본 마지막 종가 정산입니다. 매매점은 전체 구간과 기본 비용으로 계산합니다. 무기한 차트의 청산 원은 연결 중 수신한 실제 체결 표본입니다. 빨강은 롱, 녹색은 숏 청산입니다.</p><h3>선물과 온체인</h3><p>선물 자료와 청산맵은 선택 시장에 관계없이 바이낸스 BTCUSDT 무기한 기준입니다. 청산 추정가는 격리 마진, 유지증거금률 0.5%를 가정하며 실제 계좌, 공제액, 수수료를 반영하지 않습니다. 미결제약정과 표시 펀딩비는 20초마다, 네트워크 자료는 1~5분마다 요청합니다.</p><p><a href="https://developers.binance.com/" target="_blank" rel="noreferrer">Binance</a> &nbsp; <a href="https://docs.upbit.com/kr" target="_blank" rel="noreferrer">업비트</a> &nbsp; <a href="https://mempool.space/" target="_blank" rel="noreferrer">mempool.space</a></p>';
 $('modal').showModal()
}
function choose(t){
 tf=t; $('btTf').value=tf;
 $all('#tfs button,#strategyTimes button').forEach(b=>b.classList.toggle('on',b.dataset.t===tf));
 resetView();render();connect();pull(keys());background()
}
function navigate(){
 const id=location.hash.slice(1);page=Object.hasOwn(pages,id)?id:'chart';
 $('market').disabled=['signals','intraday','research'].includes(page);
 if(page==='research'&&(market!=='perp'||tf!=='5m')){
  market='perp';$('market').value=market;choose('5m');ticker()
 }
 if(page==='intraday'&&!dayActive()){
  market='perp';$('market').value=market;choose(dayFrames.includes(tf)?tf:'5m');ticker()
 }
 if(page==='signals'&&!isSignalChart()){
  market='perp';$('market').value=market;choose('4h');ticker()
 }
 $all('.page').forEach(p=>p.hidden=p.id!==page);$all('nav a').forEach(a=>a.classList.toggle('on',a.hash==='#'+page));
 $('plotCard').classList.remove('big');$('expand').innerHTML=icon('expand');window.scrollTo(0,0);render();if(active)background()
}
function init(){
 try{const b=JSON.parse(localStorage.getItem('btc-note.v1'));if(Array.isArray(b))book=b.filter(v=>Object.hasOwn(d,v.k)&&Object.hasOwn(steps,v.k.split(':')[1])&&[v.end,v.close,v.top,v.bottom].every(Number.isFinite)).slice(0,36)}catch{}
 $all('[data-icon]').forEach(x=>x.innerHTML=icon(x.dataset.icon,19));
 $('nav').innerHTML=Object.keys(pages).map(k=>'<a href="#'+k+'">'+icon(k,17)+pages[k]+'</a>').join('');
 $('tfs').innerHTML=Object.keys(steps).map(k=>'<button data-t="'+k+'" class="'+(tf===k?'on':'')+'">'+labels[k]+'</button>').join('');
 $('strategyTimes').innerHTML=$('tfs').innerHTML;
 $('btTf').innerHTML=Object.keys(steps).map(k=>'<option value="'+k+'">'+labels[k]+'</option>').join('');$('btTf').value=tf;
 $('market').value=market;
 $('menu').innerHTML=Object.keys(opts).map((k,i)=>'<label><input type="checkbox" data-opt="'+k+'" '+(opts[k]?'checked':'')+'>'+['EMA 20','EMA 50','지지와 저항','거래량','RSI 14','미결제약정 (선물)','펀딩 정산 (선물)','돌파 전략 매매점','실제 청산 (무기한)','AI 롱·숏 모의 진입','4시간 돌파 시그널','단타 모의 매매점'][i]+'</label>').join('');
 $('menu').onchange=e=>{const key=e.target.dataset.opt;
 if(key==='liquidations'&&e.target.checked&&market!=='perp'){e.target.checked=false;toast('BTC/USDT.P 무기한 차트를 선택해 주세요.');return}
 opts[key]=e.target.checked;loadOI();draw()};
 $('overlay').onclick=()=>{$('menu').hidden=!$('menu').hidden;$('overlay').setAttribute('aria-expanded',String(!$('menu').hidden))};
 $('market').onchange=e=>{market=e.target.value;if(market!=='perp'){opts.liquidations=false;document.querySelector('[data-opt="liquidations"]').checked=false}choose(tf);ticker()};
 document.addEventListener('click',e=>{
  const elem=e.target.closest('button');if(!e.target.closest('.control')){$('menu').hidden=true;$('overlay').setAttribute('aria-expanded','false')}
  if(!elem)return;let a=elem.dataset;
  if(a.latest)openTrade();
  if(a.wait||a.sample||a.weight)eventClick(a);
  if(a.day||a.dmode||a.dphase||a.dchart)dayClick(a);
  if(a.stage&&Object.hasOwn(stageNames,a.stage)){signalStage=a.stage;showExperiment()}
  if(a.t)choose(a.t);if(a.link)location.hash=a.link;
  if(a.del!=null){if(elem.textContent==='삭제 확인'){book.splice(+a.del,1);saveBook();review()}else elem.textContent='삭제 확인'}
 });
 $('refresh').onclick=()=>{$('refresh').classList.add('rot');all();setTimeout(()=>$('refresh').classList.remove('rot'),1100);toast('최신 데이터 요청 중')};
 $('info').onclick=$('status').onclick=$('explain').onclick=info;$('dismiss').onclick=()=>$('modal').close();
 $('expand').onclick=()=>{const on=$('plotCard').classList.toggle('big');$('expand').innerHTML=icon(on?'shrink':'expand');$('expand').title=on?'원래 크기':'차트 확대'};
 document.addEventListener('keydown',e=>{if(e.key==='Escape'){$('menu').hidden=true;if($('plotCard').classList.contains('big'))$('expand').click()}});
 $('reset').onclick=$('home').onclick=resetView;
 $('entry').oninput=ladder;$('useMark').onclick=()=>{$('entry').value='';ladder()};
 $('btForm').onsubmit=e=>{e.preventDefault();prevBT='';bt();pull(mainKey());toast('마감 봉 기준으로 다시 계산했습니다.')};
 $('btForm').onchange=()=>{bt();pull(mainKey())};
 $('save').onclick=()=>{const {end,top,bottom,close}=study(),k=keys();if(book.some(x=>x.k===k&&x.end===end)){location.hash='journal';return}
 book.unshift({k,end,top,bottom,close,side:aiCache?.model?.signal.signal??0});book=book.slice(0,36);if(saveBook())toast('복기 기준을 저장했습니다. 복기 탭에서 확인하세요.');showAI()};
 window.addEventListener('hashchange',navigate);
 bindCanvas();navigate();active=true;start();setInterval(()=>{state();dayTick();if(page==='research'&&!document.hidden)renderEvent();if(page==='signals'||(page==='chart'&&!dayActive())){if(!!signalCache?.result&&!current(keys())){signalCache=null;renderSignals()}}if(((page==='chart'&&!dayActive())||page==='intelligence')&&aiCache&&aiCache.live!==!!current(keys()))schedule()},1000)
}
init();

