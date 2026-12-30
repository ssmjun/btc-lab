'use strict'
;(()=>{
const $=id=>document.getElementById(id), $$=q=>Array.from(document.querySelectorAll(q)), html=(id,s)=>{$(id).innerHTML=s}
const icons={info:'M12 11v6 M12 7v.5 M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0',tune:'M3 7h4m5 0h9M3 17h10m5 0h3M12 7a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0M18 17a2.5 2.5 0 1 1-5 0 2.5 2.5 0 1 1 5 0',code:'M8 6l-6 6 6 6m8-12 6 6-6 6M14 4l-4 16',prev:'M15 5l-7 7 7 7',next:'M9 5l7 7-7 7',x:'M5 5l14 14M5 19L19 5',save:'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4'}
const icon=name=>'<svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="'+icons[name]+'"/></svg>'
$$('[data-i]').forEach(e=>e.innerHTML=icon(e.dataset.i))
const slug=s=>s.slice(0,-4)
const badges={
SOL:['#10141d','<path fill="#38efbf" d="M9.2 7h16l-3.5 4h-16z"/><path fill="#69b6ff" d="M5.7 14h16l3.5 4h-16z"/><path fill="#ae83ff" d="M9.2 21h16l-3.5 4h-16z"/>'],
BTC:['#f7931a','<path fill-rule="evenodd" transform="rotate(12 16 16)" d="M7 6h5V2h2v4h3V2h2v4.2c4 .5 6 2.1 6 5 0 2-.9 3.5-3.1 4.3 2.8.6 4.2 2.5 4.2 4.9 0 3.9-3.2 5.4-7.1 5.6v4h-2v-4h-3v4h-2v-4H7v-3h2c1 0 1.3-.4 1.3-1.4V10.4C10.3 9.5 9.8 9 9 9H7zm7 3v5.4c3.8 0 6-.5 6-2.7S17.8 9 14 9zm0 8v6c4.1 0 7-.5 7-3s-2.9-3-7-3z"/>'],
ETH:['#607ce9','<path d="M16 3 8 16l8 4 8-4zM8 18l8 11 8-11-8 4z"/><path fill="#99adfb" d="M16 3v17l8-4zm0 19v7l8-11z"/>'],

}
function coin(s){const [bg,mark]=badges[slug(s)];return '<svg class="coin" viewBox="0 0 32 32" fill="white"><circle cx="16" cy="16" r="16" fill="'+bg+'"/>'+mark+'</svg>'}
const fmt=(n,d=2)=>Number.isFinite(n)?n.toLocaleString('en-US',{minimumFractionDigits:d,maximumFractionDigits:d}):'—'
const sign=n=>n>0?'+':'',tone=n=>n>0?'up':n<0?'down':'dim',pct=(n,d=2)=>sign(n)+fmt(n,d)+'%'
const kst=(ms,year=false)=>new Date(ms+32400000).toISOString().slice(year?0:5,16).replace('T',' ').replaceAll('-','.')
const dec={BTC:1,ETH:2,SOL:2}
const price=(n,s=pair)=>fmt(n,dec[slug(s)])
function spark(a,c,id,large=false){
  const w=large?1100:86,h=large?165:30,lo=Math.min(...a),hi=Math.max(...a)
  const points=a.map((v,i)=>(i*w/Math.max(1,a.length-1)).toFixed(2)+','+(3+(h-6)*(hi-v)/(hi-lo||1)).toFixed(2)).join(' ')
  return '<svg viewBox="0 0 '+w+' '+h+'" preserveAspectRatio="none" aria-hidden="true"><defs><linearGradient id="'+id+'" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stop-color="'+c+'" stop-opacity=".23"/><stop offset="100%" stop-color="'+c+'" stop-opacity="0"/></linearGradient></defs><polygon points="0,'+h+' '+points+' '+w+','+h+'" fill="url(#'+id+')"/><polyline vector-effect="non-scaling-stroke" points="'+points+'" fill="none" stroke="'+c+'" stroke-width="'+(large?2.1:1.45)+'" stroke-linecap="round" stroke-linejoin="round"/></svg>'
}
const {symbols,frames,grid}=Stream,names={15:'15분',60:'1시간',240:'4시간',1440:'일',10080:'주'}
const num=Number.isFinite, STEP=900000, periods=[20,60,120,240]
const palette=['#ffb752','#72a8ff','#be98fc','#f472b6']
const overlays=[...periods.map((n,i)=>['ma'+n,'MA '+n,palette[i]]),['vwap','VWAP','#5bd7e9'],['range','20봉 범위','#afc3da'],['volume','거래량','#9eb3c7'],['rsi','RSI','#d2b1ff'],['divergence','다이버전스','#88cabd']]
const visible=new Set(overlays.map(l=>l[0]).filter(k=>k!=='vwap'))
const mapSymbols=fn=>Object.fromEntries(symbols.map(s=>[s,fn(s)]))
const diff=(a,b)=>num(a)&&num(b)&&b>0?(a/b-1)*100:null
const labelPct=(n,d=2)=>num(n)?pct(n,d):'—'
const multiple=n=>num(n)?fmt(n)+'배':'—'
const ceiling=(v,min=0,max=100)=>Math.min(max,Math.max(min,v))
const green='#38d5ac',red='#ff7385',blue='#7fafff',amber='#ffb752'
const byTone=n=>n>0?green:n<0?red:'#b4c0cf'
let pair='BTCUSDT',minutes=15,cutoff=null,series,flows={},source='saved',liveWanted=false,notice='',epoch=0
let view,anchor,inflight={},base,runTimer,flowTimer,flowAt=0,updated=0,failed=false,transport='',type='sma',alertData=null
try{const pref=JSON.parse(localStorage.getItem('note.view.v4'));if(pref){if(symbols.includes(pref.pair))pair=pref.pair;if([...frames,1440,10080].includes(pref.minutes))minutes=pref.minutes;if(pref.type==='ema')type='ema';if(Array.isArray(pref.visible)){visible.clear();pref.visible.forEach(k=>visible.add(k))}}}catch{}
function remember(){try{localStorage.setItem('note.view.v4',JSON.stringify({pair,minutes:wanted,type,visible:[...visible]}))}catch{}}
const venueName={okx:'OKX',binance:'바이낸스'}
let selected='okx',flowPending=false,levels=[],preferredVenue='binance'
const latest=()=>series[pair][15].at(-1).closeTime
const endIndex=(a,t)=>a.findLastIndex(b=>b.closeTime<=t)
const longFrames=[1440,10080], allFrames=[...frames,...longFrames]
const histories=new Map(), fetching=new Set(), retryAt=new Map()
const longKey=(s,m,venue=base.venue)=>[venue,s,m].join('/')
const shownFrames=(s=pair)=>allFrames.filter(m=>series[s][m]?.length)
let wanted=minutes
function attachHistory(s,m){
 const record=histories.get(longKey(s,m))
 if(!record)return
 const at=LongBars.boundary(latest(),m)
 if(record.at!==at||record.type!==type){
   const bars=record.snapshot.bars.filter(b=>b.closeTime<=at)
   if(bars.length<25)return
   record.series=Indicators.native(bars,m,{type})
   record.at=at;record.type=type
 }
 series[s][m]=record.series
}
function longStatus(){
 const el=$('longStatus')
 if(!el)return
 const missing=longFrames.filter(m=>!series[pair][m]?.length||series[pair][m].at(-1).closeTime!==LongBars.boundary(latest(),m))
 const failed=missing.some(m=>retryAt.has(longKey(pair,m)))
 const short=longFrames.some(m=>histories.get(longKey(pair,m))?.snapshot.partial)
 el.hidden=!missing.length&&!short
 el.textContent=missing.length?missing.map(m=>names[m]+'봉').join('·')+(failed?' 조회 지연 · 다시 시도':liveWanted?' 불러오는 중':'은 거래소 연결이 필요합니다'):short?'장기 차트 과거 구간 불러오는 중':''
 if(short&&!missing.length&&longFrames.some(m=>retryAt.has(longKey(pair,m))))el.textContent='과거 구간 일부 누락 · 다시 시도'
}
async function requestLong(s,m){
 const venue=base.venue
 if(!liveWanted||venue!==selected||source!=='live')return
 const k=longKey(s,m,venue),snapshot=histories.get(k)?.snapshot
 const at=LongBars.boundary(latest(),m)
 if(fetching.has(k)||Date.now()<(retryAt.get(k)||0))return
 if(snapshot&&!snapshot.partial&&snapshot.bars.at(-1).closeTime===at)return
 fetching.add(k)
 retryAt.delete(k)
 function commit(x){
  if(x.bars.length<25)throw Error('장기 봉 자료 부족')
  histories.set(k,{snapshot:x})
  if(venue!==base.venue||!liveWanted||venue!==selected)return
  attachHistory(s,m)
  if(s===pair)paint()
  if(alertData?.symbol===s&&alertData.m===m)checkAlert()
 }
 try{
   const result=await LongBars.fetch(venue,s,m,{seed:snapshot,onPage:commit})
   if(result.partial)retryAt.set(k,Date.now()+60000)
   commit(result)
 }catch(e){
   retryAt.set(k,Date.now()+(e.retryMs||15000))
 }finally{fetching.delete(k);longStatus()}
}
function syncLong(){
 if(!liveWanted||document.hidden||source!=='live')return
 for(const s of symbols)for(const m of longFrames)requestLong(s,m)
}
function chooseFrame(m){
 if(!allFrames.includes(m))return
 wanted=m
 if(m>=1440&&!series[pair][m]?.length){
   if(!liveWanted){$('live').click();return}
   requestLong(pair,m)
 }
 paint()
}
$('longStatus').onclick=()=>{
 if(!liveWanted){$('live').click();return}
 syncLong()
}
const current=()=>view[minutes].at(-1)
const firstIndex=()=>{
 const list=series[pair][minutes],start=list.findIndex(b=>b.closeTime>=series[pair][15][240].closeTime)
 return start<0?list.length-1:start
}
const time=t=>new Date(t+32400000).toISOString().slice(11,19)
let feed=null,repaintTimer,flushed=0,modeKey='',lastRead=0
const restFresh=(s=pair)=>liveWanted&&selected===base.venue&&source==='live'&&Date.now()-updated<24000&&base.asOf>=Stream.boundary(Date.now(),15)&&base.asOf>=(feed?.received[s]||0)
const quoteFor=(s=pair)=>liveWanted&&feed?.venue===selected?feed.quote(s):null
const streaming=(s=pair)=>base.venue===selected&&!!quoteFor(s)
const fresh=()=>liveWanted&&base.venue===selected&&(streaming()||restFresh())
const aligned=(s,m)=>base.venue===selected&&series[s][m]?.at(-1)?.closeTime===LongBars.boundary(Date.now(),m)
function liveBar(s=pair,m=minutes){
 if(cutoff||!liveWanted||!aligned(s,m))return null
 if(m>=1440)return LongBars.live(histories.get(longKey(s,m))?.snapshot,mark(s,15),Date.now(),series[s][15],liveBar(s,15))
 const b=base.active[s][m]
 const push=streaming(s)?feed.active(s,m,b):null
 if(push)return push
 if(!restFresh(s)||!b||b.closeTime<=Date.now())return null
 const fast=base.active[s][15]
 if(m===15||!fast||fast.closeTime<=Date.now())return b
 return {...b,close:fast.close,high:Math.max(b.high,fast.close),low:Math.min(b.low,fast.close)}
}
const settling=(s=pair)=>liveWanted&&!cutoff&&base.venue===selected&&!restFresh(s)?feed?.settling?.(s):null
function mark(s=pair,m=minutes){
 if(cutoff||!liveWanted||base.venue!==selected)return null
 return quoteFor(s)?.price??liveBar(s,m)?.close??settling(s)?.price??null
}
function provisional(live=liveBar()){
 return Indicators.project?.(view[minutes],live,type)??null
}
function processData(next,reset){
 const old=base
 const computed=grid((s,m)=>!reset&&old?.bars[s][m]===next.bars[s][m]?series[s][m]:Indicators.native(next.bars[s][m],m,{type}))
 series=computed;base=next
 for(const s of symbols)for(const m of longFrames)attachHistory(s,m)
 if(base.venue==='okx')attachFlow()
 if(cutoff&&(cutoff>latest()||cutoff<series[pair][15][240].closeTime))cutoff=null
}
function attachFlow(){
 for(const s of symbols)for(const m of frames)series[s][m]=OKX.attach(series[s][m],flows[s])
}
let session=null,landmarks=[],chartLevels=false,tapeDrawn=0
try{chartLevels=localStorage.getItem('note.dayLevels')==='1'}catch{}
function drawTape(force=false){
 const now=Date.now(),data=liveWanted&&!cutoff&&base.venue===selected?feed?.tapes[pair]?.read(now):null
 $('ticker').hidden=!data
 if(!data||!force&&now-tapeDrawn<175)return
 tapeDrawn=now
 const prices=data.points.map(p=>p[1])
 const lo=Math.min(...prices),hi=Math.max(...prices)
 const y=v=>hi===lo?19:34-30*(v-lo)/(hi-lo)
 const left=now-60000
 const x=t=>Math.max(2,Math.min(318,2+316*(t-left)/60000))
 const path=data.points.map(([t,v],i)=>(i?'L':'M')+x(t).toFixed(1)+' '+y(v).toFixed(1)).join('')
 const change=diff(data.last,data.first),color=byTone(change)
 $('tickLine').setAttribute('d',path)
 $('tickShade').setAttribute('d',path+'L'+x(data.points.at(-1)[0])+' 38L'+x(data.points[0][0])+' 38Z')
 $('mini').style.color=color
 $('tickDot').style.left=x(data.points.at(-1)[0])/3.2+'%'
 $('tickDot').style.top=y(data.last)/0.38+'%'
 $('tickAge').textContent=data.elapsed?'최근 '+data.elapsed+'초':'체결 수신 중'
 $('tickMove').textContent=labelPct(change,3)
 $('tickMove').style.color=color
 const ask=num(data.buyPct)?Math.round(data.buyPct*10)/10:null
 $('pressure').textContent=ask==null?'—':fmt(ask,1)+'%'
 $('tapeHint').textContent=ask==null?'호가 구분 대기':'파는 쪽이 부른 가격에 거래'
 $('fillInfo').dataset.ask=ask??''
 $('fillInfo').dataset.move=change??''
 $('fillInfo').dataset.window=$('tickAge').textContent
 $('fillInfo').setAttribute('aria-label','매도호가 체결 '+$('pressure').textContent+' · 호가별 체결 비중 보기')
 document.querySelector('.split i').style.width=(data.buyPct??0)+'%'
 document.querySelector('.split').hidden=!num(data.buyPct)
}
function prepareLevels(){
 const ctx=minutes>=1440?MarketContext.read(view[15],view[15],15):MarketContext.read(view[15],view[minutes],minutes)
 // Use the active UTC session even if the newest 4h close belongs to yesterday.
 // Only the open of a running candle is known at its first trade.
 const day=86400000,edge=Math.floor(anchor/day)*day
 const last=minutes>=1440?view[15].at(-1):current()
 if(last.time<edge){
   const closed=view[15].at(-1)
   if(closed.time>=edge){
     const today=MarketContext.read(view[15],view[15],15)
     Object.assign(ctx,{open:today.open,high:today.high,low:today.low,event:null})
   }else{
     const group=view[15].slice(-96)
     if(group.length===96&&group[0].time===edge-day&&closed.closeTime===edge){
       const bar=liveBar(pair,15)
       Object.assign(ctx,{open:bar?.time===edge?bar.open:null,high:Math.max(...group.map(b=>b.high)),low:Math.min(...group.map(b=>b.low)),event:null})
     }
   }
 }
 session=ctx
 landmarks=[['전일 고가',ctx.high,'#72b6ff'],['당일 시가',ctx.open,'#ffcb82'],['전일 저가',ctx.low,'#baa2fb']]
}
function liveLevels(){
 const value=mark()??current().close,atr=session.atr
 const gap=landmarks.map(l=>num(l[1])?Math.abs(l[1]-value):Infinity)
 const nearest=Math.min(...gap)
 const live=liveBar(),enabled=!!live
 let tag=''
 if(live&&num(session.high)&&num(session.low)){
   if(value>session.high)tag='전일 고가 위 · 마감 전'
   else if(value<session.low)tag='전일 저가 아래 · 마감 전'
   else if(live.high>session.high)tag='전일 고가 돌파 후 복귀 · 마감 전'
   else if(live.low<session.low)tag='전일 저가 이탈 후 회복 · 마감 전'
 }
 $('sessionAlert').textContent=tag
 $('sessionAlert').hidden=!tag
 landmarks.forEach(([name,target],i)=>{
   const item=$('level'+i)
   if(!item)return
   const v=diff(target,value)
   const pc=item.querySelector('.levelPercent')
   pc.textContent=labelPct(v)
   pc.className='levelPercent '+tone(v)
   item.querySelector('.atrDist').textContent=atr&&num(target)?fmt(gap[i]/atr,2)+' ATR':'—'
   item.classList.toggle('near',gap[i]===nearest&&num(target))
   item.disabled=!enabled||!num(target)
   item.title=enabled?'가격 알림 설정 · '+name:'해당 시점의 기준 가격'
 })
}
function dayView(){
 const b=minutes>=1440?view[15].at(-1):current(),s=session
 $('showSession').hidden=minutes>=1440
 $('showSession').setAttribute('aria-pressed',String(chartLevels))
 $('showSession').textContent=chartLevels?'차트에서 숨기기':'차트에 표시'
 $('levelTime').textContent=kst(anchor).slice(0,5)+' · 09시 기준 · '+(mark()?'현재가':'종가')+' 대비'
 html('keyLevels',landmarks.map(([name,v,color],i)=>'<button class="level" id="level'+i+'" data-level="'+i+'"><span><i style="background:'+color+'"></i>'+name+'</span><b>'+price(v)+'</b><span class="levelPercent"></span><span class="atrDist"></span></button>').join(''))
 liveLevels()
 const v=s.pvo,r=b.relativeVolume,sgn=num(s.pvoPrev)?v-s.pvoPrev:0
 const seriesName=names[minutes>=1440?15:minutes]+'봉'
 const today=b.time>=Math.floor(anchor/86400000)*86400000
 const position=!today?'새 거래일 첫 '+seriesName+' 마감 대기':!num(s.high)||!num(s.low)?'전일 범위 확인 중':b.close>s.high?'전일 고가 위에서 마감':b.close<s.low?'전일 저가 아래에서 마감':num(s.open)?b.close>s.open?'전일 범위 안 · 시가 위 마감':b.close<s.open?'전일 범위 안 · 시가 아래 마감':'시가에서 마감':'전일 범위 안에서 마감'
 $('sessionView').textContent=s.event||position
 const vwap=num(b.vwap)?'VWAP '+(b.close>b.vwap?'위':b.close<b.vwap?'아래':'부근'):''
 const volume=num(r)?r>=1.5?'거래량이 직전 20봉 평균의 '+multiple(r)+'로 늘었습니다.':r<0.8?'거래량이 직전 20봉 평균의 '+multiple(r)+'에 그쳤습니다.':'거래량은 직전 20봉 평균의 '+multiple(r)+'입니다.':''
 const slope=!num(v)?'':v===0?'두 거래량 평균이 같습니다.':v>0?'단기 거래량이 장기 평균보다 많습니다.':sgn>0?'단기 거래량은 장기 평균보다 적지만 격차가 줄었습니다.':'단기 거래량이 장기 평균을 밑돕니다.'
 $('sessionWhy').textContent=seriesName+'이 '+(vwap?vwap+'에서 ':'')+'마감했습니다. '+volume+' '+slope
 $('volState').textContent=kst(b.closeTime)+' 마감'
 const focus=today&&b.close>=s.high&&num(s.high)?['전일 고가',s.high]:today&&b.close<=s.low&&num(s.low)?['전일 저가',s.low]:['당일 시가',s.open]
 const level=focus[1]
 $('sessionTake').textContent=!today||!num(level)?'새 거래일의 첫 '+seriesName+' 마감으로 시가 위아래를 확인합니다.':
  b.close===level?'기준선에서 마감했습니다. 다음 종가로 방향을 확인하세요.':
  focus[0]+' '+price(level)+(b.close>level?' 아래로 다시 마감하면 이 선의 지지력이 약해집니다.':' 위로 다시 마감하면 이 선이 저항으로 작용한다는 해석이 약해집니다.')
 html('contextStats','<span>ATR 14 <b>'+price(s.atr)+'</b></span><span>거래량 PVO <b>'+labelPct(v)+'</b></span><span>직전 <b>'+labelPct(s.pvoPrev)+'</b></span>')
}
$('keyLevels').onclick=e=>{
 const hit=e.target.closest('[data-level]')
 if(!hit||!liveBar())return
 const value=landmarks[Number(hit.dataset.level)][1]
 if(num(value))openAlert({value,op:value>=mark()?'gte':'lte'})
}
$('showSession').onclick=()=>{
 chartLevels=!chartLevels
 try{localStorage.setItem('note.dayLevels',chartLevels?'1':'0')}catch{}
 dayView();chart()
}
function guides(){
 if(minutes>=1440||!chartLevels||!session)return []
 return landmarks.filter(l=>num(l[1])).map(([name,value,color])=>({name:name.replace('전일 ','전').replace('당일 ',''),value,color,day:true}))
}

function structure(b){
  if(!num(b.priorHigh))return '자료 부족'
  if(b.close>b.priorHigh)return '상단 돌파'
  if(b.close<b.priorLow)return '하단 이탈'
  if(b.high>b.priorHigh&&b.low<b.priorLow)return '양쪽 복귀'
  if(b.high>b.priorHigh)return '상단 돌파 실패'
  if(b.low<b.priorLow)return '하단 이탈 후 회복'
  if(b.close===b.priorHigh)return '상단 마감'
  if(b.close===b.priorLow)return '하단 마감'
  return '범위 안'
}
function trend(b){
 const a=periods.map(n=>b['ma'+n])
 if(!a.every(num))return '자료 부족'
 if(a[0]>a[1]&&a[1]>a[2]&&a[2]>a[3])return '정배열'
 if(a[0]<a[1]&&a[1]<a[2]&&a[2]<a[3])return '역배열'
 return '혼조'
}
const standardTitle=document.title
const solHeading=$('solMessage').textContent
function updateReminder(value){
 const banner=$('solReminder'),distance=$('solDistance')
 const mode=cutoff?'replay':!liveWanted?'saved':fresh()?'live':'waiting'
 const hint=solReminder(pair,value,mode)
 if(banner.hidden!==!hint)banner.hidden=!hint
 const message=hint?.text||''
 if(distance.textContent!==message)distance.textContent=message
 if(hint&&distance.dataset.kind!==hint.kind)distance.dataset.kind=hint.kind
 const title=hint?(hint.short?hint.short+' · ':'')+solHeading+' · BTC Note':standardTitle
 if(document.title!==title)document.title=title
}
function status(){
 updateReminder(mark())
 const push=streaming(),live=mark()!=null,closing=settling()
 const synced=aligned(pair,minutes)&&aligned(pair,15)
 $('venue').value=liveWanted?selected:base.venue
 $('origin').textContent=venueName[base.venue]+' USDT 무기한'
 $('saved').classList.toggle('on',!liveWanted)
 $('live').classList.toggle('on',liveWanted&&!cutoff)
 $('live').classList.toggle('live',live&&!cutoff)
 $('live').textContent=cutoff?'실시간 복귀':liveWanted&&!live?(notice?'다시 연결':'연결 중'):'실시간'
 $('state').className=!live||!push?'accent':'up'
 $('state').textContent=cutoff?'과거 복기':!liveWanted?'저장본':closing?'봉 전환 중':push?'스트리밍':live?'주기 조회':source==='saved'?'저장본':'수신 지연'
 $('stamp').textContent=closing?'마지막 수신 '+time(closing.at)+' KST':cutoff||!live?kst(anchor,true)+' KST 마감':(push?'수신 ':transport+' · ')+time(push?feed.received[pair]:base.asOf)+' KST'
 const msg=cutoff||closing?'':live?(!synced||!liveBar()?'진행가 수신 중 · 마감 봉 동기화 중':push?'':'스트리밍 재연결 중 · 거래소 시세를 주기적으로 조회합니다.'):notice||(liveWanted?'최신 시세 확인 중 · 마지막 마감 자료를 표시합니다.':'')
 $('notice').hidden=!msg
 $('notice').textContent=msg
 $('resume').hidden=!cutoff
 $('resume').textContent=liveWanted?'복기 중 · 실시간 복귀':'복기 중 · 최신 봉으로'
 clock()
}
function clock(){
 const b=liveBar()
 if(!b&&(fresh()||settling())&&!cutoff){
   $('tickerLabel').textContent=names[minutes]+'봉'
   $('timer').textContent='체결 대기'
   return
 }
 $('tickerLabel').textContent=b?names[minutes]+'봉 마감까지':names[minutes]+'봉 마감 시각'
 const t=b?Math.ceil(Math.max(0,b.closeTime-Date.now())/1000):0
 $('timer').textContent=b?(t>=86400?Math.floor(t/86400)+'일 ':'')+[Math.floor(t/3600)%24,Math.floor(t/60)%60,t%60].map(x=>String(x).padStart(2,'0')).join(':'):time(current().closeTime)
}
function marketTiles(){
 html('markets',symbols.map(s=>{
  const a=series[s][15],i=endIndex(a,anchor),live=mark(s,15),c=live??a[i].close
  const change=diff(c,a[i-96]?.close)
  const points=a.slice(i-96,i+1).filter((_,k)=>k%2===0).map(b=>b.close)
  if(live)points.push(c)
  return '<button class="pair '+(s===pair?'current':'')+'" data-pair="'+s+'" aria-pressed="'+(s===pair)+'"><span class="row">'+coin(s)+'<b class="sym">'+slug(s)+'</b></span><span class="digits row"><span class="pairPrice">'+price(c,s)+'</span>'+spark(points,byTone(change),'pr'+s)+'</span><span class="end rate '+tone(change)+'">'+labelPct(change)+'<small> 24h</small></span></button>'
 }).join(''))
}
function distances(){
 const b=current(),prev=view[minutes].at(-2),p=provisional()
 const max=Math.max(0.5,...periods.map(n=>Math.abs(b['gap'+n]||0)))*1.1
 $('maLabel').textContent=names[minutes]+'봉 · '+trend(b)+' · '+kst(b.closeTime)+' 마감'
 $$('[data-ma]').forEach(el=>{el.classList.toggle('on',el.dataset.ma===type);el.setAttribute('aria-pressed',el.dataset.ma===type)})
 html('distance',periods.map((n,i)=>{
  const key='gap'+n,v=b[key],old=prev[key]
  const drift=!num(old)||!num(v)?'—':v===old?'유지':v*old<0?(v>0?'상향 돌파':'하향 이탈'):Math.abs(v)>Math.abs(old)?'확대':'축소'
  return '<article class="ma"><div class="row maTop"><span style="color:'+palette[i]+'">'+type.toUpperCase()+' '+n+'</span><b>'+price(b['ma'+n])+'</b></div><div class="gaps"><span>종가 이격</span><b class="'+tone(v)+'">'+labelPct(v)+'</b></div>'+rail(50+50*v/max,byTone(v),[50],50)+'<div class="now"><span>직전 '+labelPct(old)+'</span><span>'+drift+'</span></div>'+(p?'<div class="now" data-live-gap><span>진행 이격</span><b class="'+tone(p[key])+'">'+labelPct(p[key])+'</b></div>':'')+'<p class="lineHint">'+interpretation.byPeriod[n]+'</p></article>'
 }).join(''))
 html('spreads','<span>이평선 간 이격</span>'+[[20,60],[60,120],[120,240]].map(([n,m])=>{
   const gap=diff(b['ma'+n],b['ma'+m]),before=diff(prev['ma'+n],prev['ma'+m])
   const state=!num(gap)||!num(before)?'':gap*before<0?(gap>0?'상향 교차':'하향 교차'):Math.abs(gap)>Math.abs(before)?'확대':Math.abs(gap)<Math.abs(before)?'축소':'유지'
   return '<div>'+n+' / '+m+' <b class="'+tone(gap)+'">'+labelPct(gap)+'</b> <span>'+state+'</span></div>'
 }).join(''))
}
function emphasize(text){return text.replace(/[0-9]{1,3}(?:,[0-9]{3})+(?:[.][0-9]+)?/g,x=>'<em>'+x+'</em>')}
function singleOutlook(){
 return Outlook.read(view,minutes,type,overview?.allRows?.find(r=>r.minutes===minutes))
}
function readBar(b){
 const r=singleOutlook(),dir=r.bias
 const c=dir==='up'?'up':dir==='down'?'down':'accent'
 const next=dir==='neutral'?['상방','하방']:['강화',r.breakout>0?'돌파 무효':r.breakout<0?'이탈 무효':'무효']
 const tag=cutoff?'복기':!liveWanted?'저장본':!aligned(pair,minutes)||!fresh()?'직전 마감':'마감'
 $('readLabel').textContent=names[minutes]+'봉 해석 · '+tag
 const d=b.divergence
 html('divergence','<div class="row"><b>RSI 다이버전스</b>'+(d?'<b class="'+(d.kind==='bullish'?'up':'down')+'">'+d.label+'</b>':'<span>최근 확정 없음</span>')+'</div>'+(d?'<small>'+kst(d.confirmedAt)+' 확정 · '+d.age+'봉 전 · RSI '+fmt(d.from.rsi,1)+' → '+fmt(d.to.rsi,1)+'</small>':''))
 levels=r.levels||[]
 const live=liveBar()
 const cases=[r.confirm,r.invalidate].map((text,index)=>{
    const up=(index===0)!==(dir==='down')
    const target=levels[index]
    let hint=''
    if(target&&live){
     const limit=Number(target.value.toFixed(dec[slug(pair)]))
     const reached=target.op==='gt'?live.close>limit:target.op==='lt'?live.close<limit:target.op==='gte'?live.close>=limit:live.close<=limit
     hint='<button class="notify" data-threshold="'+index+'" title="이 기준으로 마감 알림 설정">'+(reached?'충족 중 · 마감 대기':'현재가에서 '+labelPct(diff(limit,live.close)))+' <span>알림 설정</span></button>'
    }
    return '<div class="case"><b class="'+(up?'up':'down')+'">'+next[index]+'</b><div>'+emphasize(text)+hint+'</div></div>'
 }).join('')
 return '<strong class="'+c+'">'+r.title+'</strong><p>'+r.why+'</p><p class="counter">'+r.counter+'</p>'+cases
}
function rail(value,color,refs=[],origin=0,kind=''){
  if(!num(value))return '<div class="rail"></div>'
  const v=ceiling(value)
  return '<div class="rail '+kind+'"><div style="color:'+color+';left:'+Math.min(origin,v)+'%;width:'+Math.abs(v-origin)+'%"></div>'+refs.map(r=>'<i class="ref" style="left:'+r+'%"></i>').join('')+'<i class="pin" style="left:'+v+'%"></i></div>'
}
function row(title,info,n,track){
  return '<div class="stat"><div class="row"><span>'+title+'<small>'+info+'</small></span><b>'+n+'</b></div>'+track+'</div>'
}
function readout(){
  const b=current(),prev=view[minutes].at(-2)
  $('readLabel').textContent=names[minutes]+'봉 해석'
  $('readTime').textContent=kst(b.closeTime)+' 마감'
  html('story',readBar(b))
  const width=b.priorHigh-b.priorLow,pos=width?100*(b.close-b.priorLow)/width:50
  html('extent','<div class="row"><b>직전 20봉 범위</b><span class="'+(pos>100?'up':pos<0?'down':'accent')+'">'+structure(b)+'</span></div>'+rail(pos,'transparent',[],0,'range')+'<div class="row ends"><span>하단 <b>'+price(b.priorLow)+'</b></span><span>상단 <b>'+price(b.priorHigh)+'</b></span></div>')
  const v=diff(b.close,b.vwap),vol=b.relativeVolume,rsi=b.rsi,buy=b.buyPct
  const rsiText=rsi==null?'계산 대기':rsi>=70?'70 이상':rsi<=30?'30 이하':rsi>prev.rsi?'직전보다 상승':rsi<prev.rsi?'직전보다 하락':'변화 없음'
  const asVol=vol==null?'자료 없음':vol>1?'평균 이상':vol<1?'평균 미만':'평균 수준'
  const volPct=vol==null?null:vol*50
  html('measures',(minutes>=1440?row('20선 이격',type.toUpperCase()+' 20',labelPct(b.gap20),rail(50+b.gap20*2,byTone(b.gap20),[50],50)):row('VWAP 이격',v==null?'계산 대기':v>0?'평균가 위':v<0?'평균가 아래':'평균가 일치',labelPct(v),rail(v==null?null:50+v*25,byTone(v),[50],50)))+
    row('RSI 14',rsiText,fmt(rsi,1),rail(rsi,'transparent',[30,50,70],0,'rsi'))+
    row('상대 거래량',asVol,multiple(vol),rail(volPct,vol>=1?amber:'#889bb8',[50]))+
    row('매도호가 체결',buy==null?(flowPending&&!cutoff?'집계 대기':'자료 없음'):'마감 봉 거래량 중',buy==null?'—':fmt(buy,1)+'%',rail(buy,'#88bcff',[50],50)))
}
function chart(){
  const bars=view[minutes],b=bars.at(-1)
  const live=liveBar()
  html('quote',coin(pair)+'<h2>'+slug(pair)+'<small> / USDT</small></h2><b>'+price(mark()??b.close)+'</b><span class="basis">'+(live?'진행 중 · 직전 종가 '+price(b.close):settling()?'최근 체결 · 봉 전환 중':mark()!=null?'진행가 · 이력 동기화 중':'마감 종가')+'</span>')
  $$('[data-min]').forEach(el=>{el.classList.toggle('on',+el.dataset.min===minutes);el.setAttribute('aria-pressed',+el.dataset.min===minutes)})
  html('legend',overlays.filter(([k])=>k!=='vwap'||minutes<1440).map(([key,label,color])=>'<button style="color:'+color+'" data-line="'+key+'" aria-pressed="'+visible.has(key)+'" class="'+(visible.has(key)?'':'off')+'"><i></i>'+label+'</button>').join(''))
  Exploration.show({type,replay:!!cutoff,bars,...viewportOptions(),price,visible,jump:cutoff||!liveWanted?jump:null,minutes,live,projected:provisional(live),guides:guides()},base.venue,pair,minutes)
  const min=firstIndex(),max=series[pair][minutes].length-1,i=bars.length-1
  $('cursor').min=min;$('cursor').max=max;$('cursor').value=i
  $('cursor').setAttribute('aria-valuetext',kst(b.closeTime,true)+' 마감')
  $('prev').disabled=i<=min;$('next').disabled=i>=max;$('latest').disabled=cutoff===null&&i<=min
  $('latest').textContent=cutoff?'최신 봉':'복기'
  $('latest').title=cutoff?'최신 봉으로 돌아가기':'직전 마감봉에서 복기 시작'
  $('when').textContent=kst(b.closeTime)+' 마감'
}
function compare(){
  const available=shownFrames()
  const states=available.map(m=>trend(view[m].at(-1)))
  const unanimous=states.every(s=>s===states[0])
  $('alignment').textContent=unanimous?states.length+'개 주기 모두 '+states[0]:states.includes('표본 부족')?'일부 EMA 계산 대기':states.includes('정배열')&&states.includes('역배열')?'상승·하락 배열 공존':'주기별 배열이 다름'
  const cols=['시간봉','종가','이평 배열','20선 이격','RSI 14','상대 거래량','20봉 범위','다이버전스']
  html('matrix','<div class="matrix-row headings">'+cols.map(label=>'<span>'+label+'</span>').join('')+'</div>'+available.map((m,i)=>{
    const b=view[m].at(-1),v=b.gap20,a=states[i]
    const sides=[0,0,a==='정배열'?1:a==='역배열'?-1:0,v,0,0,b.close>b.priorHigh?1:b.close<b.priorLow?-1:0,b.divergence?(b.divergence.kind==="bullish"?1:-1):0]
    const values=['<b>'+names[m]+(m>=1440?'봉':'')+'</b><small>'+kst(b.closeTime).slice(...(m>=1440?[0,5]:[-5]))+'</small>',price(b.close),a,labelPct(v),fmt(b.rsi,1),multiple(b.relativeVolume),structure(b),b.divergence?(b.divergence.kind==="bullish"?"상승":"하락"):"없음"]
    return '<button data-frame="'+m+'" class="matrix-row '+(minutes===m?'current':'')+'" aria-pressed="'+(minutes===m)+'">'+values.map((text,j)=>'<span class="'+(sides[j]?tone(sides[j]):'')+'">'+(j?'<span class="k">'+cols[j]+'</span>':'')+text+'</span>').join('')+'</button>'
  }).join(''))
}
function drawFlow(){
  const b=current(),t=b.closeTime,buy=b.buyPct
  const a=flows[pair],f=Flow.read(a,t)
  const previous=view[15].findLast(v=>v.closeTime===t-3600000)
  const chg=diff(b.close,previous?.close)
  const oi=(a?.oi||[]).filter(([x])=>x<=t&&x>t-86400000)
  const values=(a?.funding||[]).filter(([x])=>x<=t).slice(-12)
  const wait=(inflight[pair]||flowPending)&&!cutoff?'거래소 집계 대기 중':'해당 마감 자료 없음'
  $('flowTime').textContent=slug(pair)+' · '+kst(t)+' 마감'
  const oiLine=num(f.oi)&&oi.length===96?spark(oi.map(x=>x[1]),blue,'oiSpark'):''
  const fundLine=num(f.fundingPct)&&values.length>1?spark(values.map(x=>x[1]),amber,'fundSpark'):''
  const oiExplanation=num(f.oiChange1h)?'1시간 동안 가격 '+labelPct(chg)+', 미결제약정 '+labelPct(f.oiChange1h)+'입니다.':wait
  const fundingExplanation=f.fundingPct===null?wait:interpretation.funding
  if(!num(f.oiChange1h)&&wait.includes('대기'))$('flowNote').textContent='거래소에서 마감 시점의 수급을 집계하고 있습니다. 가격과 미결제약정이 함께 확인되면 해석을 표시합니다.'
  function card(title,tag,text,body){
    return '<article class="panel flowCard"><div class="row"><h3>'+title+'</h3><small class="end">'+tag+'</small></div><div class="row value">'+text+'</div>'+body+'</article>'
  }
  const oiNow=liveWanted&&!cutoff&&base.venue===selected&&selected==='okx'&&Math.abs(Date.now()-a?.currentOi?.time)<120000?a.currentOi:null
  const noTaker=base.venue==='okx'?'OKX 마감 통계 미제공 · 최근 체결은 차트 위에서 확인하세요.':wait
  html('flows',card('호가별 체결 비중',names[minutes]+'봉',
    num(buy)?'<span class="askFill">매도호가 <b>'+fmt(Math.round(buy*10)/10,1)+'%</b></span><span class="bidFill end">매수호가 <b>'+fmt(100-Math.round(buy*10)/10,1)+'%</b></span>':'<b>—</b>',
    num(buy)?'<div class="balance"><span style="width:'+buy+'%"></span></div><p>매도호가에 바로 산 수량 '+fmt(b.buy,2)+' '+slug(pair)+'<br>매수호가에 바로 판 수량 '+fmt(b.volume-b.buy,2)+' '+slug(pair)+'</p><p class="meaning">'+interpretation.taker+'</p>':'<p>'+noTaker+'</p>')+
    (oiNow?card('미결제약정',time(oiNow.time)+' KST','<b>'+fmt(oiNow.value,2)+'</b><small>'+slug(pair)+'</small>','<p>현재 수량 · 마감 기준 변화율은 제공되지 않습니다.</p>'):
    card('미결제약정 변화','1시간', '<b>'+labelPct(f.oiChange1h)+'</b><small>'+ (num(f.oi)?fmt(f.oi,0)+' '+slug(pair):'')+'</small>'+oiLine,'<p>'+oiExplanation+'</p>'+(num(f.oiChange1h)?'<p class="meaning">'+interpretation.oi+'</p>':'' )))+
    card('확정 펀딩률',f.fundingTime?kst(f.fundingTime)+' 정산':'정산 자료 확인','<b>'+labelPct(f.fundingPct,5)+'</b>'+fundLine,'<p>'+fundingExplanation+'</p>'))
}
function details(){
  const b=current()
  $('detailLabel').textContent=slug(pair)+' '+names[minutes]+'봉 · 봉 모양과 지표 원값'
  const fields=[['시가',price(b.open)],['고가',price(b.high)],['저가',price(b.low)],['종가',price(b.close)],['거래량 · '+slug(pair),fmt(b.volume)],['ATR 14',price(b.atr)],...periods.map(n=>[type.toUpperCase()+' '+n,price(b['ma'+n])]),['VWAP',price(b.vwap)],['상단까지 변화율',labelPct(diff(b.priorHigh,b.close))],['하단까지 변화율',labelPct(diff(b.priorLow,b.close))],['윗꼬리',fmt(b.upperWickRatio*100,1)+'%'],['몸통',fmt(b.bodyRatio*100,1)+'%'],['아랫꼬리',fmt(b.lowerWickRatio*100,1)+'%']]
  html('raw',fields.map(([name,v])=>'<div class="rawval"><small>'+name+'</small><b>'+v+'</b></div>').join(''))
}
let overview,interpretation,decision
const marketStale=()=>liveWanted&&!cutoff&&(!fresh()||!aligned(pair,15)||base.venue!==selected)
const timeLabel=t=>kst(t).slice(-5)
function summarize(){
 const b=current(),previous=view[15].findLast(v=>v.closeTime===b.closeTime-3600000)
 interpretation=Insights.read(view[minutes],{type,minutes,digits:dec[slug(pair)],flow:Flow.read(flows[pair],b.closeTime),change1h:diff(b.close,previous?.close)})
 overview=Timeframes.read(view,{anchor,digits:dec[slug(pair)],type})
 decision=Reading.read(view,overview,flows[pair])
 const q=decision
 $('method').textContent=pair==='SOLUSDT'?'BTC·ETH 검증':'검증 결과'
 overview.limits=Reading.thresholds(overview,dec[slug(pair)])
 const pending=liveWanted&&!cutoff&&(base.venue!==selected||!aligned(pair,15)||source==='saved'&&!streaming())
 const tag=cutoff?'복기':!liveWanted?'저장본':marketStale()?'직전 자료':'마감'
 const unavailable=!q.ready||pending
 $('scope').textContent=slug(pair)+' 마감 요약'
 $('basisTime').textContent=pending?'마감 확인 중':tag+' · '+kst(anchor)+' KST'
 $('stance').className=unavailable?'dim':'accent'
 $('stance').textContent=pending?'동기화 중':q.title
 $('tempo').textContent=unavailable?'':q.tag
 $('reason').textContent=pending?'최근 마감 봉을 거래소와 맞추고 있습니다.':q.why
 html('contributions',unavailable?'':q.factors.map(f=>
    '<button type="button" data-factor="'+f.id+'" aria-haspopup="dialog"><span>'+f.name+'<i aria-hidden="true">›</i></span><small>'+f.summary+'</small></button>'
 ).join(''))
 $('frameBias').innerHTML=unavailable?'':q.rows.map(row=>{
   const m=row.minutes,d=row.dir
   return '<button data-horizon="'+m+'" aria-pressed="'+(m===minutes)+'" title="'+row.name+' · '+kst(row.closeTime)+' 마감 · 20선 대비">'+row.name+' <b class="'+tone(d)+'">'+(d>0?'위':d<0?'아래':'일치')+'</b></button>'
 }).join('')
 const active=!cutoff&&liveWanted&&!marketStale()
 html('closeRules',unavailable?'':overview.limits.map((l,i)=>{
   const up=l.op==='gte',frame=l.m>=1440?names[l.m]+'봉':names[l.m]
   const label=frame+' '+(l.m>=1440?kst(l.when):timeLabel(l.when))+' 마감',clause=price(l.value)+(up?' 이상':' 이하')
   const action=active?'<button class="ruleAlarm" aria-label="'+label+' '+clause+' 알림 설정" title="해당 봉 마감 알림" data-rule="'+i+'"><svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8"><path d="M5 10a7 7 0 0 1 14 0c0 4 2 5 2 7H3c0-2 2-3 2-7M10 21h4"/></svg></button>':''
   return '<div class="closeRule'+(l.m===minutes?' keyRule':'')+'"><div class="ruleTime"><span>'+label+'</span>'+action+'</div><b class="ruleValue">'+price(l.value)+' <small>'+(up?'이상':'이하')+'</small></b><strong class="'+(up?'up':'down')+'">20선 '+(up?'상향 돌파':'하향 이탈')+'</strong><span class="ruleGap" id="distance'+i+'"></span></div>'
 }).join(''))
 $('compareNote').textContent=unavailable?'최근 마감 자료를 확인 중입니다.':q.rows.map(r=>r.name+' 20선 '+(r.dir>0?'위':r.dir<0?'아래':'일치')).join(' · ')+'. '+q.why.split('. ').slice(1).join('. ')
 $('maNote').textContent=interpretation.moving
 $('spreadNote').textContent=interpretation.spread
 $('momentumNote').textContent=interpretation.momentum
 $('candleNote').textContent=interpretation.candle
 $('flowNote').textContent=interpretation.flow
 ruleStatus()
}
function ruleStatus(){
 const v=marketStale()||source==='saved'&&!streaming()?null:mark(pair,15)
 const row=decision.rows.find(r=>r.minutes===minutes)
 const show=!!row&&num(v)&&!!liveBar()&&row.next>Date.now()
 $('ifClose').hidden=!show
 if(show){
   const text='현재가로 '+names[minutes]+'봉 마감 시'
   if($('ifWhen').textContent!==text)$('ifWhen').textContent=text
   const dir=Math.abs(v-row.pivot)<1e-8?0:Math.sign(v-row.pivot)
   const label='20선 '+(dir?(dir>0?'위':'아래')+(row.dir===dir?' 유지':' 전환'):'일치')
   if($('ifOutcome').textContent!==label){
     $('ifOutcome').textContent=label
     $('ifOutcome').className=tone(dir)
   }
 }
 for(const [i,l] of (overview?.limits||[]).entries()){
   const item=$('distance'+i)
   if(!item)continue
   const hit=num(v)&&(l.op==='gte'?v>=l.value:v<=l.value)
   const message=!num(v)?'종가로 확인':hit?'도달 · 마감 대기':'현재가에서 '+labelPct(diff(l.value,v))
   if(item.textContent!==message)item.textContent=message
   item.classList.toggle('reached',hit)
 }
}
$('frameBias').onclick=e=>{
 const hit=e.target.closest('[data-horizon]')
 if(!hit)return
 chooseFrame(Number(hit.dataset.horizon))
 $('frameBias').querySelector('[data-horizon="'+minutes+'"]')?.focus({preventScroll:true})
}
$('closeRules').onclick=e=>{
 const hit=e.target.closest('[data-rule]')
 if(!hit||marketStale()||cutoff)return
 const l=overview.limits[Number(hit.dataset.rule)]
 if(l&&l.when>Date.now()&&liveBar(pair,l.m))openAlert(l)
 else modal('마감 조건 갱신 중','<p>해당 시간봉의 새 시세를 확인한 뒤 다시 알림을 설정할 수 있습니다.</p>')
}
const how='<h3>마감 요약 읽기</h3><p>각 주기에서 마지막으로 확정된 종가가 20선 위인지 아래인지 비교합니다. 직전 20봉의 고저, 거래량, 이격과 RSI 다이버전스는 따로 확인할 수 있습니다. 단기는 15분·1시간·4시간, 장기는 일봉·주봉입니다. 일봉은 매일 오전 9시, 주봉은 월요일 오전 9시에 마감합니다.</p><p>마감 조건은 종가가 20선 반대편으로 처음 넘어가는 가격입니다. SMA는 최근 19개 종가의 평균, EMA는 직전 20선이 경계이며 선과 같으면 중립입니다. 다른 지표나 이후 가격 방향까지 바뀐다는 뜻은 아닙니다.</p>'
$('method').onclick=()=>modal('BTC·ETH 방향 점수 검증',(pair==='SOLUSDT'?'<p>이 검증은 BTC와 ETH만 대상으로 했습니다. SOL은 포함되지 않았습니다.</p>':'')+Validation.report()+how)
$('contributions').onclick=e=>{
 const b=e.target.closest('[data-factor]')
 const f=b&&decision.factors.find(t=>t.id===b.dataset.factor)
 if(!f)return
 modal(f.name+' · 마감 기준','<p>'+slug(pair)+' · '+kst(anchor,true)+' KST · '+type.toUpperCase()+'</p>'+
   (f.id==='flow'?'<p>'+f.detail+'</p>':decision.rows.map(r=>'<div class="proofRow"><b>'+r.name+'</b><span>'+r.txt[f.id]+'</span></div>').join(''))+
   '<p class="explainRule">'+f.note+'</p>')
}
function paint(){
  minutes=series[pair][wanted]?.length?wanted:15
  longStatus()
  modeKey=viewKey()
  anchor=cutoff??latest()
  view=Object.fromEntries(shownFrames().map(m=>{
    const list=series[pair][m]
    return [m,cutoff?list.slice(0,endIndex(list,anchor)+1):list]
  }))
  const focused=document.activeElement?.closest?.('[data-line],[data-pair],[data-frame],[data-horizon],[data-rule],[data-factor]')
  prepareLevels();status();summarize();marketTiles();drawTape(true);chart();readout();dayView();compare();drawFlow();details();distances();remember()
  if(focused)for(const key of ['line','pair','frame','horizon','rule','factor'])if(focused.dataset[key])document.querySelector('[data-'+key+'="'+focused.dataset[key]+'"]')?.focus({preventScroll:true})
}
function jump(i){
  const seriesForFrame=series[pair][minutes]
  const index=ceiling(i,firstIndex(),seriesForFrame.length-1)
  cutoff=seriesForFrame[index].closeTime
  if(index===seriesForFrame.length-1)cutoff=null
  paint()
}
function step(n){
  const target=view[minutes].length-1+n
  if(target>=firstIndex()&&target<series[pair][minutes].length)jump(target)
}
$('prev').onclick=()=>step(-1);$('next').onclick=()=>step(1)
$('resume').onclick=()=>{cutoff=null;paint()}
$('latest').onclick=()=>cutoff?$('resume').click():step(-1)
$('cursor').oninput=e=>jump(Number(e.target.value))
const initialSpan=window.innerWidth<600?48:96
function syncViewport(v){
  $('plus').disabled=!v.canZoomIn
  $('minus').disabled=!v.canZoomOut
  $('panBack').disabled=!v.canPanLeft
  $('panForward').disabled=!v.canPanRight
  $('rightEdge').disabled=v.atLatest
  $('rightEdge').textContent=cutoff?'복기 시점':'최신으로'
  $('chartNav').classList.toggle('panned',!v.atLatest)
  $('zoomSize').textContent=v.span+'봉'
  $('windowHint').hidden=v.atLatest
  $('windowHint').textContent=v.atLatest?'':'차트 '+kst(v.from,true)+' – '+kst(v.to,true)+' · 분석은 '+kst(v.asOf,true)+' 기준'
  $('windowHelp').hidden=!v.atLatest
}
const viewportOptions=()=>({span:initialSpan,asOf:anchor,key:[pair,minutes,base.venue,cutoff??'current'].join('/'),onViewport:syncViewport})
$('plus').onclick=()=>IndicatorChart.zoom(1)
$('minus').onclick=()=>IndicatorChart.zoom(-1)
$('panBack').onclick=()=>IndicatorChart.pan(-1)
$('panForward').onclick=()=>IndicatorChart.pan(1)
$('rightEdge').onclick=()=>Exploration.latest()
$('zoomSize').onclick=()=>Exploration.reset()
$('windowHelp').onclick=()=>modal('차트 이동과 확대','<h3>원하는 구간으로 이동</h3><p>차트를 누른 채 좌우로 끌거나 트랙패드로 가로 스크롤하세요. 키보드의 좌우 방향키와 Shift + 휠도 사용할 수 있습니다. 휴대폰에서는 한 손가락으로 미세요.</p><h3>확대와 축소</h3><p>원하는 봉 위에서 휠을 굴리거나 두 손가락을 벌리고 오므리세요. 봉 개수 버튼이나 0 키로 처음 배율로 돌아갑니다. 실시간 차트에서는 더블클릭도 가능합니다.</p><h3>과거 봉 보기</h3><p>차트를 이동해도 지표와 종합 관점의 기준 시각은 유지됩니다. 기준까지 바꾸려면 아래 복기 슬라이더를 사용하세요. 최신으로 버튼이나 End 키로 오른쪽 끝에 돌아갑니다.</p>')
$('legend').onclick=e=>{
  const key=e.target.closest('[data-line]')?.dataset.line
  if(!key)return
  if(visible.has(key))visible.delete(key);else visible.add(key)
  chart();remember();$('legend').querySelector('[data-line="'+key+'"]').focus({preventScroll:true})
}
$('markets').onclick=e=>{
  const s=e.target.closest('[data-pair]')?.dataset.pair
  if(s){pair=s;paint();$('markets').querySelector('[data-pair="'+s+'"]').focus({preventScroll:true})}
}
$('frames').onclick=e=>{
  const m=e.target.closest('[data-min]')?.dataset.min
  if(m){chooseFrame(Number(m))}
}
$('matrix').onclick=e=>{
  const m=e.target.closest('[data-frame]')?.dataset.frame
  if(m){chooseFrame(Number(m));$('board').scrollIntoView({block:'start'})}
}
function modal(title,content){
  $('modal').querySelector('h2').textContent=title;html('content',content);$('modal').showModal()
}
$('dismiss').onclick=()=>$('modal').close()
const fillGuide='<p>거래 한 건에는 산 사람과 판 사람이 모두 있습니다. 여기서는 어느 쪽이 상대가 부른 가격에 바로 거래했는지, 체결 수량으로 나눠 봅니다. 거래한 사람 수나 호가창에 남은 주문량은 여기서 알 수 없습니다.</p>'
$('fillInfo').onclick=()=>{
  const d=$('fillInfo').dataset
  const v=d.ask===''?null:Number(d.ask),move=Number(d.move)
  const note=!num(v)?'호가별 체결 자료를 기다리고 있습니다.':
    v>45&&v<55?'두 호가에 체결된 수량이 비슷합니다.':
    v>=55?(move>0?'매도호가에 바로 산 비중이 높고 같은 구간에 가격도 올랐습니다.':'매도호가에 바로 산 비중이 높아도 가격은 오르지 않았습니다.'):
    (move<0?'매수호가에 바로 판 비중이 높고 같은 구간에 가격도 내렸습니다.':'매수호가에 바로 판 비중이 높아도 가격은 내리지 않았습니다.')
  modal('호가별 체결 비중','<p>'+slug(pair)+' · '+d.window+' · '+time(Date.now())+' KST 기준</p>'+
    '<h3 class="askFill">매도호가 체결 '+(num(v)?fmt(v,1)+'%':'—')+'</h3><p>사는 쪽이 파는 쪽의 가격을 받아 바로 산 수량입니다.</p>'+
    '<h3 class="bidFill">매수호가 체결 '+(num(v)?fmt(100-v,1)+'%':'—')+'</h3><p>파는 쪽이 사는 쪽의 가격을 받아 바로 판 수량입니다.</p>'+
    '<h3>같은 구간의 가격 변화 '+(d.move===''?'—':labelPct(move,3))+'</h3><p>'+note+'</p>'+fillGuide)
}
$('help').onclick=()=>modal('지표 읽기',
  how+'<p>위의 검증 결과는 바이낸스 과거 자료 기준입니다. 차트 날짜 이동과 좌우 이동은 차트에만 적용합니다. 최근 구간은 복기로 전체 분석 시점을 바꿀 수 있습니다. 일봉과 주봉의 5년 전체 버튼으로 장기 흐름을 볼 수 있습니다.</p>'+
  '<p>이평 이격을 ATR 14로 나눠 0.25배 이내를 근접, 2배 이상을 큰 이격으로 표시합니다. 호가별 체결 비중은 어느 한쪽이 55% 이상일 때 그 가격에 체결이 몰렸다고 표시합니다.</p>'+
  '<h3>시간을 맞춰 비교하기</h3><p>BTC·ETH·SOL 시세는 진행 봉 기준이며 등락률은 24시간 전 15분 마감 종가와 비교합니다. 차트에서 진행 봉을 구분해 표시하고 관점은 마감된 봉만 사용합니다. 시간대마다 마지막 마감 시각이 다를 수 있습니다. 이전 봉 버튼이나 아래 슬라이더로 복기하면 그 시점까지의 자료로 모든 지표를 다시 표시합니다.</p>'+
  '<h3>직전 20봉의 경계</h3><p>선택한 봉을 제외한 직전 20봉의 최고가와 최저가입니다. 종가가 범위 밖에서 끝나야 돌파나 이탈로 표시합니다. 꼬리만 경계를 넘고 돌아온 경우는 따로 표시합니다. 차트 위 지표 이름을 누르면 각 선을 숨기거나 켤 수 있습니다.</p>'+
  '<h3>EMA와 VWAP</h3><p>이동평균이 20봉 &gt; 60봉 &gt; 120봉 &gt; 240봉이면 정배열, 반대는 역배열입니다. 일·주봉에는 당일 VWAP을 적용하지 않습니다. VWAP은 매일 한국시간 09시부터 선택한 주기의 고가·저가·종가 평균을 거래량으로 가중한 가격입니다. 이격 막대는 중앙이 VWAP이고 양 끝이 ±2%입니다. 범위를 넘으면 끝에 표시합니다.</p>'+
  '<h3>이격과 다이버전스</h3><p>넓은 구간에서는 다이버전스를 고점·저점 옆의 작은 점으로 표시합니다. 확대하면 선과 설명이 나타납니다. 이격률은 (종가 ÷ 이평 − 1) × 100입니다. 이격 막대 네 개는 같은 축을 씁니다. 이평선 간 이격은 (짧은 이평 ÷ 긴 이평 − 1) × 100이며 직전 봉과 비교해 확대·축소를 표시합니다. 차트 끝 점선과 진행 RSI, 진행 이격은 지금 가격으로 봉이 마감된다고 가정한 값입니다. 마감봉 관점과 다이버전스는 확정된 봉만 사용합니다. 단순평균인 SMA와 최근 값에 가중치를 주는 EMA를 선택할 수 있습니다. RSI 14와 가격의 저점 또는 고점이 반대로 움직이면 다이버전스를 표시합니다. 좌우 두 봉씩 마감한 가격 변곡점만 비교하고 간격은 4~40봉입니다. 확정 후 10봉까지 유지하며 두 번째 저점·고점이 종가로 깨지면 해제합니다.</p><h3>RSI와 상대 거래량</h3><p>RSI 14는 최근 상승·하락 폭을 0~100으로 비교합니다. 막대의 선은 30·50·70이고 높은 값만으로 반전을 판단하기 어렵습니다. 상대 거래량은 직전 20봉 평균 대비 배수입니다. 막대 중앙은 1배, 오른쪽 끝은 2배 이상입니다. ATR 14는 가격이 움직인 폭을 나타냅니다.</p>'+
  '<h3>호가별 체결 비중</h3><p>매도호가 체결은 파는 쪽이 부른 값에 바로 산 수량, 매수호가 체결은 사는 쪽이 부른 값에 바로 판 수량입니다. 각 수량을 같은 구간의 전체 체결량으로 나눕니다.</p>'+fillGuide+'<h3>선물 수급</h3><p>미결제약정은 같은 시각의 계약 수량을 1시간 전과 비교합니다. 증가만으로 어느 쪽이 늘었는지는 구별할 수 없습니다. 확정 펀딩률은 마감 이전 또는 해당 시각의 최근 8시간 이내 정산 자료입니다.</p>'+
  '<h3>최근 체결과 마감 봉</h3><p>차트 위 작은 선은 이 탭에서 수신한 최근 최대 60초의 체결가입니다. 수신한 구간만 그리고, 9초 넘게 체결이 들어오지 않으면 새로 집계합니다. 차트 위 비율은 이 구간의 체결량 기준이고, 봉 해석과 선물 수급 카드는 직전 마감 봉 기준입니다.</p>'+
  '<h3>오늘의 기준선</h3><p>한국시간 09시에 하루를 나눕니다. 전일 고가와 저가는 직전 하루의 마감된 15분봉 96개에서 구하고, 당일 시가는 첫 봉의 시가입니다. 가장 가까운 가격을 강조하고, 각 가격까지의 거리와 선택한 시간봉의 ATR 14 대비 거리를 표시합니다. 기준선을 눌러 알림을 설정할 수 있습니다.</p>'+
  '<h3>거래량 흐름</h3><p>거래량 PVO는 (거래량 EMA 12 ÷ 거래량 EMA 26 − 1) × 100입니다. 양수는 단기 거래량이 더 많다는 뜻입니다. 가격의 방향과는 별개입니다.</p>'+
  '<h3>참고한 공개 프로젝트</h3><p class="sourceLinks"><a href="https://github.com/joshyattridge/smart-money-concepts" target="_blank" rel="noopener noreferrer">Smart Money Concepts · 전일 고저</a><a href="https://github.com/mehmeterenyasar/tradingview-key-levels-indicator" target="_blank" rel="noopener noreferrer">Key Levels · 기준선 표시</a><a href="https://github.com/Kepani/vwap-liquidity-indicator" target="_blank" rel="noopener noreferrer">VWAP Liquidity Sweep · 이탈 후 복귀</a><a href="https://github.com/bukosabino/ta" target="_blank" rel="noopener noreferrer">ta · 거래량 PVO</a></p>'+
  '<h3>데이터 범위</h3><p>OKX 또는 바이낸스의 USDT 무기한 선물 공개 자료입니다. 종목과 시간대를 바꿔도 선택한 거래소를 유지합니다. OKX의 호가별 체결 비중은 두 호가의 체결량 합계가 마감 거래량과 일치할 때 표시합니다. 저장본은 OKX 자료입니다. 이 데모는 브라우저에서 거래소로 직접 연결합니다. OKX의 과거 수급은 브라우저 조회가 제한되어 실시간 화면에 현재 미결제약정과 시각을 따로 표시합니다. 복기에 현재 수치는 포함되지 않습니다. 스트리밍은 거래소에서 새 체결과 캔들이 올 때마다 갱신합니다. 연결이 끊기면 주기 조회로 전환합니다. 연결 지연 시 마지막 확인 자료를 유지합니다. 보조 자료가 없거나 계산 기간이 짧으면 해당 값이 비어 있습니다. 관점은 공개 시세에 조건을 적용한 가설입니다. 시간대별 마감 자료와 최근 1시간의 수급을 분리해 보여줍니다. 기준 가격은 해당 마감 시점에 고정합니다.</p>')
$('json').onclick=()=>{
  const packets=mapSymbols(s=>Object.fromEntries(shownFrames(s).map(m=>{
    const a=series[s][m],b=a[endIndex(a,anchor)]
    return [m,{...b,...Flow.read(flows[s],b.closeTime)}]
  })))
  const payload={symbol:pair,combined:decision,ma20:{levels:overview.limits,rows:overview.allRows},nextClosePreview:$('ifClose').hidden?null:$('ifOutcome').textContent,interpretation,source:cutoff?'replay':streaming()?'websocket':source,session,receivedAt:cutoff?null:streaming()?feed.received[pair]:base.asOf,observedAt:anchor,live:liveBar(),projected:provisional(),outlook:singleOutlook(),market:venueName[base.venue]+' USDT perpetual',asOf:anchor,minutes,observations:packets}
  modal('마감봉 지표 JSON','<div class="row"><b>'+pair+' · '+names[minutes]+'</b><button id="save" class="outline end">세 종목 저장</button></div><pre id="packet"></pre>')
  $('packet').textContent=JSON.stringify(packets[pair][minutes],null,2)
  $('save').onclick=()=>{
    const link=document.createElement('a'),url=URL.createObjectURL(new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}))
    link.href=url;link.download='BTC-Note-indicators-'+payload.asOf+'.json';link.click();setTimeout(()=>URL.revokeObjectURL(url),30000)
  }
}
const sideText={up:'이상',down:'이하',gt:'초과',lt:'미만'}
const match=(a,v)=>a.side==='gt'?v>a.target:a.side==='lt'?v<a.target:a.side==='up'?v>=a.target:v<=a.target
function noteAlert(){
 const info=$('alertInfo')
 $('alarm').classList.toggle('armed',!!alertData)
 $('alarm').textContent=alertData?(alertData.hit?'알림 확인':'알림 설정됨'):'가격 알림'
 info.hidden=!alertData?.hit
 if(alertData?.hit)info.textContent=alertData.hit
}
function checkAlert(){
 const a=alertData
 if(!a||a.hit||!liveWanted||base.venue!==selected)return
 let p,t
 if(a.kind==='last'){
  const quote=quoteFor(a.symbol)
  if(!quote&&!restFresh(a.symbol))return
  p=quote?.price??base.active[a.symbol][15]?.close;t=quote?.ts??base.asOf
 }
 else{
  const bars=series[a.symbol][a.m]
  if(!bars?.length)return
  const hit=bars.find(b=>b.closeTime>a.start&&match(a,b.close))
  if(a.deadline&&bars.at(-1).closeTime>=a.deadline&&hit?.closeTime!==a.deadline){
    a.hit=slug(a.symbol)+' '+names[a.m]+'봉 · '+kst(a.deadline)+' 마감 · '+(bars.some(b=>b.closeTime===a.deadline)?'설정한 가격 조건 미충족':'해당 봉 확인 불가')
    noteAlert();return
  }
  if(!hit){a.start=Math.max(a.start,bars.at(-1).closeTime);return}
  p=hit.close;t=hit.closeTime
 }
 if(t>a.start&&num(p)&&match(a,p)){
  a.hit=slug(a.symbol)+' '+(a.kind==='last'?'관측가':names[a.m]+'봉 종가')+' '+price(p,a.symbol)+' · '+price(a.target,a.symbol)+' '+sideText[a.side]+' 도달 · '+kst(t)+' KST'
  noteAlert()
 }
}
$('alarm').onclick=()=>openAlert()
$('story').onclick=e=>{
 const index=e.target.closest('[data-threshold]')?.dataset.threshold
 if(index!==undefined&&levels[index]&&liveBar())openAlert({...levels[index],when:current().closeTime+minutes*60000,m:minutes})
}
function openAlert(level){
 const m=level?.m||minutes
 const deadline=level?.when||null
 const checkPrice=()=>liveBar(pair,m)&&(!deadline||Date.now()<deadline)
 const p=level?Number(level.value.toFixed(dec[slug(pair)])):liveBar()?.close??current().close
 modal('가격 알림', (alertData?'<p>'+slug(alertData.symbol)+' '+price(alertData.target,alertData.symbol)+' '+sideText[alertData.side]+' · '+(alertData.kind==='last'?'관측가':names[alertData.m]+'봉 종가')+'</p><button id="removeAlert" class="outline">알림 해제</button>':'')+
  '<form id="setAlert"><label>'+pair+' 기준가 · USDT<input name="value" type="number" min="0.0001" step="any" value="'+p+'" required></label><label>방향<select name="side"><option value="up">이상</option><option value="down">이하</option><option value="gt">초과</option><option value="lt">미만</option></select></label><label>확인 방식<select name="kind"><option value="close">'+names[m]+'봉 마감'+(deadline?' · '+kst(deadline)+' 한 번':'')+'</option>'+(deadline?'':'<option value="last">관측가</option>')+'</select></label><p>이 탭에서 실시간 수신 중인 동안 한 조건을 화면에 표시합니다. 새 조건은 기존 알림을 대체합니다. 저장본으로 전환하거나 거래소를 바꾸면 해제됩니다. 새로고침하면 해제됩니다. 수신 사이의 순간적인 가격은 놓칠 수 있습니다.</p><button class="solid" '+(!checkPrice()?'disabled':'')+'>알림 설정</button></form>')
 if(level)$('setAlert').elements.namedItem('side').value=({gte:'up',lte:'down',gt:'gt',lt:'lt'})[level.op]
 if($('removeAlert'))$('removeAlert').onclick=()=>{alertData=null;noteAlert();$('modal').close()}
 $('setAlert').onsubmit=e=>{e.preventDefault();if(!checkPrice()){ $('modal').close();return }
 const f=new FormData(e.target)
 alertData={symbol:pair,m,deadline,kind:f.get('kind'),side:f.get('side'),target:Number(f.get('value')),start:Date.now()}
 $('modal').close();noteAlert()}
}
$('maType').onclick=e=>{
 const next=e.target.closest('[data-ma]')?.dataset.ma
 if(!next)return
 type=next;processData(base,true);paint()
}
function toggleExpand(){
 const expanded=document.querySelector('.chart').classList.toggle('big')
 document.body.classList.toggle('wide',expanded);$('expand').setAttribute('aria-label',expanded?'큰 화면 닫기':'큰 화면으로 보기');IndicatorChart.redraw()
}
$('expand').onclick=toggleExpand
window.addEventListener('keydown',e=>{if(e.key==='Escape'&&document.body.classList.contains('wide')&&!$('modal').open)toggleExpand()})
$('state').onclick=()=>{
 modal('데이터 수신 내역','<p>'+ (cutoff?'복기 기준':streaming()?'웹소켓 · 누적 수신 '+(feed.counts[pair]||0)+'건':source==='saved'?'저장 시각':transport+' 수신')+' · '+kst(cutoff|| (streaming()?feed.received[pair]:base.asOf),true)+' KST</p>'+symbols.map(s=>shownFrames(s).map(m=>{
 const a=series[s][m],b=a.at(-1),live=liveBar(s,m)
 return '<div class="record row"><b>'+slug(s)+' '+names[m]+'</b><span>'+kst(b.closeTime)+' 마감</span><span>'+a.length+'개 봉'+(live&&fresh()?' · 진행 '+price(live.close,s):'')+'</span></div>'}).join('')).join('')+
 '<p>거래소 웹소켓에서 체결가와 진행 봉을 받습니다. 스트리밍 연결이 끊기면 시세를 주기적으로 조회하고 자동으로 재연결합니다. 거래소의 마지막 마감이 확인되면 이평·RSI·거래량·다이버전스와 관점을 다시 계산합니다. OI와 정산 자료는 별도로 확인하며 누락되면 재시도합니다.</p>')
}
function viewKey(){
 const push=streaming()
 return [pair,minutes,source,base.venue,cutoff,aligned(pair,15),push,!!settling(),!!liveBar(),restFresh()&&!push,mark()!=null].join('|')
}
function showPrice(el,value){
 if(!el||el.textContent===value)return
 const old=Number(el.textContent.replaceAll(',',''))
 el.textContent=value
 const delta=Number(value.replaceAll(',',''))-old
 if(delta&&el.animate&&!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches){
   el.animate([{color:delta>0?green:red},{color:'#f3f6fa'}],{duration:420})
 }
}
// Keep focus, drag state and modal controls in place during incoming trades.
function repaint(){
 repaintTimer=null;flushed=Date.now()
 if(!liveWanted||cutoff||document.hidden)return
 if(modeKey!==viewKey()){paint();return}
 const b=liveBar(),projected=provisional(),value=mark()
 drawTape()
 if(pair==='SOLUSDT')updateReminder(value)
 if(value==null)return
 liveLevels();ruleStatus()
 for(const s of symbols){
   const v=mark(s,15),tile=$('markets').querySelector('[data-pair="'+s+'"]')
   if(!tile)continue
   if(v==null){tile.querySelector('.pairPrice').textContent=price(series[s][15].at(-1).close,s);continue}
   showPrice(tile.querySelector('.pairPrice'),price(v,s))
   const delta=diff(v,series[s][15].at(-97)?.close),el=tile.querySelector('.rate')
   el.firstChild.nodeValue=labelPct(delta);el.className='end rate '+tone(delta)
 }
 showPrice($('quote').querySelector('b'),price(value))
 if(streaming())$('stamp').textContent='수신 '+time(feed.received[pair])+' KST'
 if(!b)return
 if(projected)$$('.ma .now[data-live-gap] b').forEach((el,i)=>{
   const v=projected['gap'+periods[i]]
   el.textContent=labelPct(v);el.className=tone(v)
 })
 $$('[data-threshold]').forEach(el=>{
   const t=levels[el.dataset.threshold]
   if(!t)return
   const limit=Number(t.value.toFixed(dec[slug(pair)]))
   const hit=t.op==='gt'?value>limit:t.op==='lt'?value<limit:t.op==='gte'?value>=limit:value<=limit
   el.firstChild.nodeValue=(hit?'충족 중 · 마감 대기':'현재가에서 '+labelPct(diff(limit,value)))+' '
 })
 Exploration.show({type,replay:!!cutoff,bars:view[minutes],...viewportOptions(),price,visible,jump:null,minutes,live:b,projected,guides:guides()},base.venue,pair,minutes)
}
function queuePaint(){
 if(repaintTimer!=null||document.hidden||cutoff)return
 repaintTimer=setTimeout(repaint,Math.max(0,95-(Date.now()-flushed)))
}
function scheduleFlow(run){
 if(flowAt===latest())return
 flowAt=latest();clearTimeout(flowTimer)
 flowPending=true
 const edge=flowAt
 flowTimer=setTimeout(()=>flowUpdate(run,edge),selected==='okx'?3100:1)
}
function acceptClose(run){
 if(run!==epoch||!feed||base.venue!==selected||!series||Date.now()<latest()+STEP)return false
 const next=feed.completed(base)
 if(!next)return false
 processData(next,false);source='live';notice=''
 scheduleFlow(run);syncLong();paint();checkAlert()
 return true
}
function startFeed(run){
 feed=MarketWire.listen(selected,event=>{
   if(run!==epoch)return
   if(document.hidden&&event.s===pair&&pair==='SOLUSDT')updateReminder(mark())
   if(event.done)acceptClose(run)
   else if(flowAt!==latest()&&event.s===pair&&base.venue===selected&&aligned(pair,15))scheduleFlow(run)
   if(alertData&&(event.s===alertData.symbol||event.done))checkAlert()
   queuePaint()
 })
}
function stopLive(){
 feed?.close();feed=null
 clearTimeout(repaintTimer);repaintTimer=null

 flowPending=false;epoch++;clearTimeout(runTimer);clearTimeout(flowTimer);flowAt=0;inflight={}
}
function saved(){
 stopLive();selected=OBSERVATION.venue;liveWanted=false;notice='';cutoff=null;failed=false;source='saved'
 alertData=null;noteAlert()
 flows=OBSERVATION.flows;processData(Stream.merge(OBSERVATION),true);paint()
}
async function request(kind){
 if(selected==='binance')return Stream.fetchMarket(kind)
 return OKX.fetchMarket(kind,kind==='history'?OBSERVATION:null,kind==='history')
}
function mergeFlow(a=[],b=[]){
 const records=new Map(a.concat(b).map(row=>[row[0],row]))
 return [...records.values()].sort((x,y)=>x[0]-y[0]).slice(-1800)
}
async function flowUpdate(run,at,attempt=0){
 if(run!==epoch||at!==flowAt)return
 inflight=mapSymbols(()=>true);flowPending=true
 let retry=attempt<2?18000:45000
 try{
   const resp=await request('flow')
   if(run!==epoch||at!==flowAt)return
   flows=mapSymbols(s=>Object.fromEntries(['oi','funding','taker'].map(k=>[k,mergeFlow(flows[s]?.[k],resp.flows[s]?.[k])])))
   if(base.venue==='okx'){
     for(const s of symbols)flows[s].currentOi=resp.flows[s]?.currentOi||null
     attachFlow()
   }
 }catch(e){if(e.status===429||e.status===418)retry=Math.max(120000,e.retryMs||0)}
 if(run!==epoch||at!==flowAt)return
 inflight={}
 flowPending=symbols.some(s=>{
    const f=Flow.read(flows[s],at)
    if(selected==='okx')return !flows[s]?.currentOi||!num(f.fundingPct)
    return !num(f.oiChange1h)||!num(f.fundingPct)||!num(series[s][15].at(-1).buyPct)
 })&&attempt<14
 paint()
 if(flowPending)flowTimer=setTimeout(()=>flowUpdate(run,at,attempt+1),retry)
 else if(selected==='okx')flowTimer=setTimeout(()=>flowUpdate(run,at,0),Math.max(60000,retry))
}
async function sync(run,full){
 if(run!==epoch)return
 let delay=2200
 const start=Date.now()
 if(!full&&base.venue===selected&&latest()===Stream.boundary(start,15)&&symbols.every(s=>streaming(s)&&frames.every(m=>!!feed.active(s,m,null)))&&start-lastRead<90000){
  runTimer=setTimeout(()=>sync(run,false),Math.min(2500,latest()+STEP-start+150));return
 }
 try{
   const reuse=base.venue===selected&&selected==='okx'&&Date.now()<latest()+STEP*4
   const pulse=reuse&&Date.now()<latest()+STEP-800
   const history=full&&!reuse
   const payload=await request(pulse?'pulse':history?'history':'tick')
   if(run!==epoch)return
   if(history&&Date.now()-payload.asOf>23000&&Stream.boundary(payload.asOf,15)===Stream.boundary(Date.now(),15)){
     // The history is still valid for this exact boundary. Fetch another fresh live snapshot next.
     payload.active=grid(()=>null)
   }else if(Math.abs(payload.asOf-Date.now())>24000)throw Error('거래소 시각 불일치')
   if(base.venue===selected&&base.asOf>payload.asOf){runTimer=setTimeout(()=>sync(run,false),2000);return}
   const next=pulse?OKX.advance(payload,base):Stream.merge(payload,history?null:base)
   if(source==='live'&&base.venue===next.venue&&next.asOf<base.asOf)throw Error('이전 시세')
   const newClose=full||Stream.boundary(next.asOf,15)!==latest()
   if(base.venue!==next.venue){flows={};cutoff=null}
   processData(next,history)
   transport='거래소 직접'
   source='live';updated=Math.min(next.asOf,Date.now());failed=false;notice=''
   lastRead=Date.now()
   scheduleFlow(run)
   syncLong()
   if(newClose||modeKey!==viewKey())paint()
   else if(!cutoff){status();queuePaint()}
   checkAlert()
   full=false
   delay=Math.min(Math.max(600,2500-(Date.now()-start)),Math.max(400,STEP-Date.now()%STEP+250))
 }catch(error){
   if(run!==epoch)return
   if(error.resync)full=true
   failed=true;delay=[418,429].includes(error.status)?Math.max(error.retryMs||0,selected==='okx'?30000:120000):error.rollover?600:5000
   notice=venueName[selected]+' 실시간 수신 지연 · '+venueName[base.venue]+(source==='saved'?' 저장본':' 직전 마감 자료')+' 표시 중 · '+(delay>=30000?Math.ceil(delay/1000)+'초 뒤 재시도':'자동 재연결 중')
   paint()
 }
 if(run===epoch)runTimer=setTimeout(()=>sync(run,full),delay)
}
function connect(){
 stopLive();liveWanted=true;notice='';failed=selected!==base.venue||!fresh()
 if(selected!==base.venue){
   alertData=null;noteAlert();cutoff=null
   notice=venueName[selected]+' 연결 중 · '+venueName[base.venue]+'의 마지막 마감 자료입니다.'
 }
 lastRead=0;startFeed(epoch);paint();sync(epoch,true)
}
$('venue').onchange=e=>{preferredVenue=selected=e.target.value;connect()}
$('saved').onclick=saved;$('live').onclick=()=>{if(cutoff&&liveWanted){cutoff=null;paint();return}cutoff=null;selected=preferredVenue;connect()}
document.addEventListener('visibilitychange',()=>{
 if(!document.hidden&&liveWanted){
   if(!streaming()&&Date.now()-updated>18000)connect()
   else paint()
 }
})
window.addEventListener('pagehide',stopLive)
window.addEventListener('pageshow',e=>{if(e.persisted&&liveWanted)connect()})
window.addEventListener('online',()=>{if(liveWanted&&!streaming())connect()})
setInterval(()=>{
 if(liveWanted&&!acceptClose(epoch)&&modeKey!==viewKey())paint()
 else clock()
 if(liveWanted&&!cutoff)drawTape()
 if(pair==='SOLUSDT')updateReminder(mark())
},1000)
setInterval(syncLong,15000)
function navigation(){
 const id=['#averages','#compare','#flow'].includes(location.hash)?location.hash:'#top'
 $$('nav a').forEach(a=>a.classList.toggle('on',a.hash===id))
}
window.addEventListener('hashchange',navigation)
navigation();saved()
if(location.protocol!=='file:'){
 selected=preferredVenue
 connect()
}
})()
