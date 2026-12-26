'use strict';
const $=id=>document.getElementById(id),last=a=>a.at(-1), green='#32d2a5',red='#ff707e',orange='#ffb051',purple='#b49bff',blue='#76afff',gray='#95a3b7';
const steps={'5m':300000,'15m':900000,'1h':3600000,'4h':14400000,'1d':86400000,'1w':604800000};
const labels={'5m':'5분','15m':'15분','1h':'1시간','4h':'4시간','1d':'일봉','1w':'주봉'};
const venues={spot:'Binance · 현물',perp:'Binance · 무기한',upbit:'업비트 · 현물'};
const opts={ema20:true,ema50:true,levels:true,volume:true,rsi:false,oi:false,funding:false,simulation:false,liquidations:false,aiTrades:false,channel:true,intraday:true};
let market='perp',tf='4h',page='chart',d={...SEED},seen={},via={},busy=new Set(),trades=[],force=false,book=[];
const keys=()=>market+':'+tf, rows=(k=keys())=>d[k], step=k=>steps[k.split(':')[1]],received=k=>seen[k]||SEED.at;
const closed=(k=keys())=>rows(k).filter(r=>r[0]+step(k)<=Math.min(received(k),Date.now()));
const times=()=>tf==='1w'||tf==='1d'?['1w','1d','4h']:tf==='4h'?['1d','4h','1h']:tf==='1h'?['4h','1h','15m']:['1h','15m','5m'];
const fmt=(v,n=0)=>Number.isFinite(+v)&&v!=null?(+v).toLocaleString('en-US',{minimumFractionDigits:n,maximumFractionDigits:n}):'—';
const price=(x,m=market)=>fmt(x,m==='upbit'?0:2),pct=(n,p=2)=>n==null||!isFinite(n)?'—':(n>0?'+':'')+fmt(n,p)+'%',tone=n=>n>0?'green':n<0?'red':'muted';
const date=(v,len=16)=>new Date(+v+32400000).toISOString().replace('T',' ').slice(0,len),clock=v=>date(v,19).slice(11),short=v=>date(v).slice(5);
const avg=a=>a.reduce((s,n)=>s+n,0)/a.length,lo=a=>Math.min(...a.map(r=>r[3])),hi=a=>Math.max(...a.map(r=>r[2]));
function ema(a,n,w=2/(n+1)){let e=0;return a.map((v,i)=>{if(i<n-1)return null;e=i===n-1?avg(a.slice(0,n)):e+w*(v-e);return e})}
function rsi(a){const delta=a.slice(1).map((v,i)=>v-a[i]),g=ema(delta.map(v=>Math.max(0,v)),14,1/14),l=ema(delta.map(v=>Math.max(0,-v)),14,1/14);return [null,...g.map((v,i)=>v+l[i]?100*v/(v+l[i]):null)]}
function study(k=keys()){
 const a=closed(k),base=a.slice(-80),close=last(a)[4],prior=a.slice(-21,-1),v=prior.map(r=>r[5]).sort((a,b)=>a-b),p=a.map(r=>r[4]),fast=ema(p,20),slow=ema(p,50);
 const pivot=(i,s)=>base.filter((r,j)=>j>=2&&j<base.length-2&&[-2,-1,1,2].every(n=>s*(r[i]-base[j+n][i])>0)).slice(-2).map(r=>r[i]);
 let h=pivot(2,1),l=pivot(3,-1),trend=h[1]>h[0]&&l[1]>l[0]?1:h[1]<h[0]&&l[1]<l[0]?-1:0;
 let top=hi(prior),bottom=lo(prior),power=last(rsi(p)),volume=2*last(a)[5]/(v[9]+v[10]);
 return {a,top,bottom,trend,h,l,close,volume,power,fast:last(fast),slow:last(slow),end:last(a)[0]+step(k)};
}
const historyAt={};
const FUT='https://fapi.binance.com', SPOT='https://api.binance.com/api/v3',MEM='https://mempool.space/api';
const resources={oi:FUT+'/fapi/v1/openInterest?symbol=BTCUSDT',oiHist:FUT+'/futures/data/openInterestHist?symbol=BTCUSDT&period=1h&limit=72',mark:FUT+'/fapi/v1/premiumIndex?symbol=BTCUSDT',fund:FUT+'/fapi/v1/fundingRate?symbol=BTCUSDT&limit=30',fees:MEM+'/v1/fees/recommended',pool:MEM+'/mempool',blocks:MEM+'/v1/blocks',hash:MEM+'/v1/mining/hashrate/3d'};
async function get(url){const r=await fetch(url,{credentials:'omit',cache:'no-store',signal:AbortSignal.timeout(8500)});if(!r.ok)throw Error('HTTP '+r.status);return r.json()}
const current=k=>seen[k]&&Date.now()-seen[k]<45000&&Math.abs(last(d[k])[0]+step(k)/2-Date.now())<=step(k)/2+5000;
let lastUp=0,ws=null,fw=null,quoteWS=0,active=false,quotes={},failure={},wsToken=0;
const period=()=>market==='upbit'?12000:8500;
function validBar(b){return (b.length===6||b.length===7&&b[6]>=0&&b[6]<=b[5])&&b.every(Number.isFinite)&&b[0]>0&&b[3]>0&&b[3]<=Math.min(b[1],b[4])&&b[2]>=Math.max(b[1],b[4])&&b[5]>=0}
async function pull(k){
 if(busy.has(k))return;
 const [m,t]=k.split(':'),at=Date.now();
 if(m==='upbit'&&at-lastUp<10500)return;
 busy.add(k);
 try{
  let a;
  if(m==='upbit'){
   lastUp=at;
   let unit=t==='1d'?'days':t==='1w'?'weeks':'minutes/'+steps[t]/60000;
   const raw=await get('https://api.upbit.com/v1/candles/'+unit+'?market=KRW-BTC&count=200');
   a=raw.reverse().map(x=>[Date.parse(x.candle_date_time_utc+'Z'),x.opening_price,x.high_price,x.low_price,x.trade_price,x.candle_acc_trade_volume]);
  }else{
   const path='/klines?symbol=BTCUSDT&interval='+t+'&limit=1000';
   let raw=await get((m==='spot'?SPOT:FUT+'/fapi/v1')+path).catch(e=>{if(m==='spot')return get('https://data-api.binance.vision/api/v3'+path);throw e});
   a=raw.map(r=>r.slice(0,6).map(Number).concat(+r[9]));
  }
  if(!a||a.length<55||!a.every((b,i)=>validBar(b)&&(!i||b[0]-a[i-1][0]===step(k)))||last(a)[0]>Date.now()+5000||last(a)[0]+step(k)<Date.now()-5000)throw Error('시각 또는 주기 불일치');
  if(seen[k]>at&&via[k]==='WS'&&last(a)[0]===last(d[k])[0])a[a.length-1]=last(d[k]);
  else{seen[k]=at; via[k]='API'}
  d[k]=a;historyAt[k]=at;delete failure[k];schedule();
 }catch(e){failure[k]=1}finally{busy.delete(k)}
}
async function extra(k){
 if(busy.has(k))return;busy.add(k);
 try{
  const v=await get(resources[k]);
  const ok={oi:()=>v.openInterest>0&&Math.abs(Date.now()-v.time)<120000,oiHist:()=>v.length>=25&&last(v).sumOpenInterest>0&&Math.abs(Date.now()-last(v).timestamp)<4500000,mark:()=>v.markPrice>0&&Math.abs(Date.now()-v.time)<120000&&isFinite(+v.lastFundingRate),fund:()=>v.length>=2&&Math.abs(Date.now()-last(v).fundingTime)<32400000&&isFinite(+last(v).fundingRate),blocks:()=>v.length>=2&&v[0].height>0,pool:()=>v.count>=0,fees:()=>v.fastestFee>=0,hash:()=>v.currentHashrate>0&&v.hashrates.length>1};
  if(!ok[k]())throw Error('invalid data');
  d[k]=v;seen[k]=Date.now();delete failure[k];schedule();
 }catch(e){failure[k]=1}finally{busy.delete(k)}
}
async function ticker(){
 const m=market;
 if(m==='upbit'||busy.has('ticker'+m))return;
 busy.add('ticker'+m);
 try{
  const v=await get((m==='spot'?SPOT:FUT+'/fapi/v1')+'/ticker/24hr?symbol=BTCUSDT');
  if(Math.abs(Date.now()-v.closeTime)<120000&&v.openPrice>0)quotes[m]={o:+v.openPrice,h:+v.highPrice,l:+v.lowPrice,v:+v.volume,time:+v.closeTime};
 }catch{}finally{busy.delete('ticker'+m)}
}
function connect(){
 const k=keys(),[m,t]=k.split(':'),token=++wsToken;
 if(ws)ws.close();quoteWS=0;
 if(m==='upbit'||dayActive())return;
 try{
 const sock=ws=new WebSocket((m==='spot'?'wss://stream.binance.com:443/ws/':'wss://fstream.binance.com/market/ws/')+'btcusdt@kline_'+t);
 sock.onmessage=msg=>{
  if(token!==wsToken)return;
  let e=JSON.parse(msg.data),x=e.k;
  if(!x||x.s!=='BTCUSDT'||x.i!==t||Math.abs(e.E-Date.now())>15000)return;
  const b=[x.t,+x.o,+x.h,+x.l,+x.c,+x.v,+x.V],a=d[k];if(!validBar(b))return;
  if(last(a)[0]===b[0])a[a.length-1]=b;
  else if(last(a)[0]+steps[t]===b[0]){a.push(b);a.shift();pull(k)}
  else{pull(k);return}
  via[k]='WS';quoteWS=seen[k]=Date.now();delete failure[k];schedule()
 };sock.onclose=()=>{if(token===wsToken)setTimeout(()=>{if(token===wsToken)connect()},12000)};
 }catch{}
}
function liquidation(){
 try{
 fw=new WebSocket('wss://fstream.binance.com/market/ws/btcusdt@forceOrder');
 fw.onopen=()=>{force=true;schedule()};fw.onclose=()=>{force=false;schedule();setTimeout(liquidation,18000)};
 fw.onmessage=msg=>{let v=JSON.parse(msg.data).o;if(v?.s!=='BTCUSDT'||!(+v.ap>0&&+v.z>0)||!['SELL','BUY'].includes(v.S)||!Number.isFinite(v.T))return;
 const id=[v.T,v.S,v.ap,v.z].join('/');if(!trades.some(t=>t.id===id))trades.unshift({id,t:v.T,p:+v.ap,q:+v.z,long:v.S==='SELL'});trades=trades.slice(0,100);schedule()};
 }catch{}
}
function mainKey(){return market+':'+(page==='backtest'?$('btTf').value:tf)}
const oiCache={},oiPeriod=()=>tf==='1w'?'1d':tf;
function alignedOI(){
 const p=oiPeriod(),fresh=oiCache[p];
 return fresh&&Date.now()-fresh.time<180000?fresh.rows:d.oiHist
}
async function loadOI(){

 const p=oiPeriod(),k='oi-'+p;
 if(busy.has(k)||oiCache[p]&&Date.now()-oiCache[p].time<55000)return;
 busy.add(k);
 try{
  const raw=await get(FUT+'/futures/data/openInterestHist?symbol=BTCUSDT&period='+p+'&limit=500');
  if(raw.length>1&&raw.every(r=>r.sumOpenInterest>0&&Number.isFinite(r.timestamp))&&Math.abs(Date.now()-last(raw).timestamp)<steps[p]+900000)oiCache[p]={time:Date.now(),rows:raw};
  schedule()
 }catch{}finally{busy.delete(k)}
}
function background(){
 loadOI();loadFactors();
 let list=[mainKey(),keys(),...times().map(t=>market+':'+t),market+':1h','perp:1h',...book.map(b=>b.k)];
 for(const k of new Set(list)){
  if(seen[k]&&Date.now()-seen[k]<55000)continue;
  if(k.startsWith('upbit:')&&Date.now()-lastUp<10500)continue;
  pull(k)
 }
}
function all(){pull(mainKey());background();ticker();Object.keys(resources).forEach(extra)}
// One combined public stream keeps all intraday cards on the same clock.
let daySocket,dayWS={};
function connectDay(){
 try{
  const url='wss://fstream.binance.com/market/stream?streams='+dayFrames.map(t=>'btcusdt@kline_'+t).join('/');
  const sock=daySocket=new WebSocket(url);
  sock.onmessage=event=>{
   if(daySocket!==sock)return;
   const data=JSON.parse(event.data),e=data?.data||data,x=e?.k;
   if(!x||x.s!=='BTCUSDT'||!dayFrames.includes(x.i)||!Number.isFinite(e.E)||Math.abs(e.E-Date.now())>12000)return;
   const k='perp:'+x.i,a=d[k],b=[x.t,+x.o,+x.h,+x.l,+x.c,+x.v,+x.V];
   if(!Intraday.TF[x.i]||!validBar(b)||b[0]%steps[x.i]||b[0]>Date.now()+1000)return;
   if(!historyAt[k]){if(!busy.has(k)&&Date.now()-(dayWS[k]||0)>8500){dayWS[k]=Date.now();pull(k)}return}
   if(b[0]<last(a)[0])return;
   if(last(a)[0]===b[0])a[a.length-1]=b;
   else if(last(a)[0]+steps[x.i]===b[0]){a.push(b);a.shift();pull(k)}
   else {if(Date.now()-(dayWS[k]||0)>8500){dayWS[k]=Date.now();pull(k)}return}
   if(x.x===true)daySources.set(k,b[0]+steps[x.i]);
   via[k]='WS';dayWS[k]=seen[k]=Date.now();if(k===keys())quoteWS=seen[k];delete failure[k];
   if(dayVisible()||k===keys())schedule()
  };
  sock.onclose=()=>{if(daySocket===sock)setTimeout(()=>{if(daySocket===sock)connectDay()},10000)};
 }catch{}
}
function syncDay(){
 for(const t of dayFrames){
  const k='perp:'+t;
  if(!historyAt[k]||Date.now()-(dayWS[k]||0)>6000||Math.max(historyAt[k]||0,daySources.get(k)||0)<last(rows(k))[0])pull(k);
 }
}
function start(){
 all();connect();liquidation();syncDay();connectDay();
 setInterval(()=>{if(!document.hidden&&(dayVisible()||page==='research'))syncDay()},8500);
 setInterval(()=>{if(!document.hidden&&Date.now()-quoteWS>6000)pull(keys())},8500);
 setInterval(()=>{if(!document.hidden&&market==='upbit')background()},11500);
 setInterval(()=>{if(!document.hidden){extra('oi');extra('mark');ticker()}},20000);
 setInterval(()=>{if(!document.hidden){background();['blocks','fees','pool','oiHist','fund'].forEach(extra)}},60000);
 setInterval(()=>{if(!document.hidden)extra('hash')},300000);
 document.addEventListener('visibilitychange',()=>{if(!document.hidden){all();syncDay()}});
}
