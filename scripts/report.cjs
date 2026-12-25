// node scripts/report.cjs [history.json | history.json.gz] [--write]
// All evaluation intervals are UTC, right boundary excluded. Reruns without
// --write only print metrics and never overwrite the bundled experiment.
'use strict';
const fs=require('node:fs'), path=require('node:path'), zlib=require('node:zlib');
const M=require('../model.js'),T=require('../trend.js'),R=require('./research.cjs');
const file=process.argv.slice(2).find(v=>v!=='--write')||path.join(__dirname,'../research/btc4h.json.gz');
const raw=fs.readFileSync(file),x=JSON.parse(file.endsWith('.gz')?zlib.gunzipSync(raw):raw);
const dest=path.join(__dirname,'..'),a=x.rows,end=a.at(-1)[0]+T.STEP;
const write=process.argv.includes('--write');
if(x.errors?.length||x.fundingRawTimes?.length!==x.funding.length||x.funding.some((e,i)=>
 !Number.isFinite(e[1])||!(e[2]>0)||e[0]!==a[0][0]+i*2*T.STEP)||x.funding.at(-1)[0]<end-2*T.STEP)throw Error('불완전한 원본');
const round=n=>Math.round(n*1e6)/1e6;
const start=R.limits(x,R.periods.full).from;
const selection=R.select(x);
const slim=stats=>Object.fromEntries(Object.entries(stats).filter(([k])=>k!=='reason').map(([k,v])=>[k,typeof v==='number'?round(v):v]));
const directions=trades=>Object.fromEntries(Object.entries(R.split(trades)).map(([k,v])=>[k,slim(v)]));
const {n,long,short,side}=selection;
const selected=(p)=>long||short?R.trial(x,n,p,side):[];
const replay=(options)=>M.walkForward(x,{from:start,...options}).strategies.ai.trades;
const legacy=replay({legacy:true}), funded=replay({legacy:false});
const lastWindow={...x,rows:a.slice(-999)};
const old=M.walkForward(lastWindow,{from:699,legacy:true}).strategies.ai.trades;
const oldBreakdown=R.split(old);
const phases={},settle=M.createFunding(x.funding);
const oldFF=M.features(lastWindow);
const oldLoss=old.filter(t=>t.net<0).map(t=>{const f=oldFF[t.j-Math.round((t.exitBar-t.entryTime)/T.STEP)-1];
 return {...t,trend:f.trend,taker:f.taker}});
const full=selected(R.periods.full);
const tracker={};
// Mark open trades at each 4h close. Reserve round-trip costs as if closed there.
function risk(trades){
 let equity=1,peak=1,worst=0;
 for(const t of trades){
  for(let time=t.entryTime; time<=t.exitBar; time+=T.STEP){
   const price=a[(time-a[0][0])/T.STEP][4],ratio=price/t.entry;
   const cash=settle(t.entryTime,time+T.STEP,t.entry,t.side).fundingPct;
   const pnl=time===t.exitBar?t.net:t.size*(100*t.side*(ratio-1)-.07*(1+ratio)+cash);
   const nav=equity*(1+pnl/100);peak=Math.max(peak,nav);worst=Math.min(worst,nav/peak-1);
  }
  equity*=1+t.net/100;
 }
 const best=trades.reduce((b,t)=>!b||t.net>b.net?t:b,null);
 return {closeDD:round(100*worst),withoutBest:M.summarize(trades.filter(t=>t!==best)).returnPct};
}
function sameRisk(trades){
 return trades.map(t=>{
  const size=Math.min(1,.01*t.entry/t.risk);
  return {...t,...Object.fromEntries(['cost','net','gross','fundingPct'].map(k=>[k,t[k]*size]))};
 });
}
// Re-size at each quarter close, matching the trend strategy calendar.
// Reserve fees on exit and stop the benchmark at 0 if it exhausts capital.
function quarterlyHold(from,to){
 let equity=1;
 for(let i=from;i<to;){
  const start=i,price=a[i][1];let net=0;
  do{
   const r=a[i][4]/price;
   const funding=settle(a[start][0],a[i][0]+T.STEP,price,1);
   if(funding.fundingMissing)throw Error('벤치마크 정산 누락');
   net=(r-1)*100-.07*(1+r)+funding.fundingPct;
   if(net<=-100)return -100;
   i++;
  }while(i<to&&T.quarter(a[i][0])===T.quarter(a[start][0]));
  equity*=1+net/100;
 }
 return round((equity-1)*100);
}
function measure(p){
 const {from,to}=R.limits(x,p),strategy=selected(p),both=R.trial(x,n,p),fade=T.run(x,{n,from,to,stopAtEnd:true,fade:true}).trades;
 const lo=a[from][0],hi=a[to-1][0]+T.STEP;
 const inside=t=>t.entryTime>=lo&&t.exitBar<hi;
 const ratio=a[to-1][4]/a[from][1],fundedHold=settle(lo,hi,a[from][1],1);
 const pack={from:lo,to:hi,bars:to-from,cash:0,hold:quarterlyHold(from,to),priceChange:round((ratio-1)*100),
   selected:{...slim(R.stats(strategy)),...risk(strategy)},riskLegacy:slim(R.stats(sameRisk(legacy.filter(inside)))),both:directions(both),fade:slim(R.stats(fade)),
   legacy:directions(legacy.filter(inside)),funded:directions(funded.filter(inside))};
 for(const s of [pack.selected,pack.both.all,pack.legacy.all,pack.funded.all,pack.fade,fundedHold])
  if(s.fundingMissing)throw Error('미정산 시점 발견');
 return pack;
}
for(const [k,p] of Object.entries(R.periods)) phases[k]=measure(p);
for(let year=2020;year<=new Date(end-1).getUTCFullYear();year++){
 const begin=year===2020?'2020-07-01':year+'-01-01';
 const finish=Date.UTC(year+1,0)<end?(year+1)+'-01-01':null;
 const z=measure([begin,finish]);tracker[year]={selected:z.selected,both:z.both.all,short:z.both.short,legacy:z.legacy.all,hold:z.hold};
}
const ledger=t=>[t.entryTime,t.exitBar,t.side,t.entry,t.exit,round(t.net),round(t.fundingPct),t.reason,round(t.size)];
const result={asof:x.asof,end,bars:a.length,settlements:x.funding.length,proxy:x.markFallbackCount,
 oi:x.oi.length,chain:x.chain.length,selection:{n,long,short,side},
 candidates:selection.candidates.map(c=>[c.n,c.dev.all.stressed,c.dev.long.stressed,c.dev.short.stressed,c.val.long.stressed,c.val.short.stressed]),
 phases,years:tracker,old:oldBreakdown,oldStart:a.at(-300)[0],ledger:full.map(ledger),observed:R.trial(x,n,R.periods.full).map(ledger)};
const out='const BTCReport='+JSON.stringify(result)+';\nif(typeof module!=="undefined")module.exports=BTCReport;\n';
if(write){
 fs.writeFileSync(path.join(dest,'report.js'),out);
 const trades=[['legacy',old],['channel',R.trial(x,n,R.periods.full)],['selected',full]];
 const fields=['entryTime','exitBar','side','entry','exit','initialStop','size','reason','gross','cost','fundingCount','fundingPct','net'];
 const report=[['variant',...fields].join(','),...trades.flatMap(([name,tt])=>tt.map(t=>[name,...fields.map(k=>k==='size'?t.size??1:k==='initialStop'?t.initialStop??t.stop:k==='entryTime'||k==='exitBar'?new Date(t[k]).toISOString():t[k])].join(',')))];
 fs.writeFileSync(path.join(dest,'research/trades.csv'),report.join('\n')+'\n');
}
for(const [k,v] of Object.entries(phases))console.log(k,...[v.legacy.all,v.funded.all,v.selected,v.both.short,v.fade].map(z=>z.count+' / '+z.returnPct+'%'));
console.log('기존 롱 손실 당시 추세',oldLoss.filter(t=>t.side>0).map(t=>t.trend),'기존 숏 역체결 손실 건수',oldLoss.filter(t=>t.side<0&&t.taker>0).length);
console.log('선택',result.selection,'자료 끝',new Date(end).toISOString());
