/*
 * From the repository root:
 *   python3 -B scripts/intraday_data.py --output ../intraday-data.json
 *   node scripts/intraday_report.cjs ../intraday-data.json [--write]
 *
 * One chronological simulation per timeframe and variant, one position at a time.
 * Directional figures reuse those fills. UTC entry cohorts are [start,end).
 * The only forced close is at the end of the complete dataset.
 */
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const {summarize} = require('../model.js');
const HOUR = 3600000, DAY = 24*HOUR, FUND = 8*HOUR;
const STEPS = {'5m':300000, '15m':900000, '1h':HOUR};
const START = Date.UTC(2023,0), VALIDATE = Date.UTC(2025,0), HOLDOUT = Date.UTC(2026,0);
const FEE = 5, SLIP = 2, BP = (FEE+SLIP)/100;
const iso = t => new Date(t).toISOString().replace('.000Z','Z');
const round = (v,n=6) => Number.isFinite(v) ? +v.toFixed(n) : null;
const total = (a,fn) => a.reduce((s,t)=>s+fn(t),0);
const mean = (a,fn) => a.length ? round(total(a,fn)/a.length) : null;
const compounded = (a,fn) => round(100*(a.reduce((s,t)=>s*(1+fn(t)/100),1)-1));
const phaseOf = t => t<VALIDATE ? 'development' : t<HOLDOUT ? 'validation' : 'holdout';

function verifySource(data) {
  assert.equal(data.market,'perp');
  assert.equal(data.tf,'5m');
  assert.equal(data.step,STEPS['5m']);
  assert(!data.errors?.length,'Missing market data');
  const end = data.rows.at(-1)[0]+data.step;
  assert(end>HOLDOUT && end<=data.asof && end%HOUR===0, 'Expected a complete hourly boundary');
  const first = data.rows[0][0];
  for (let i=0; i<data.rows.length; i++) {
    const [t,o,h,l,c,v,b] = data.rows[i];
    assert(t===first+i*data.step && [o,h,l,c,v,b].every(Number.isFinite) &&
      l>0 && l<=Math.min(o,c) && h>=Math.max(o,c) && v>=0 && b>=0 && b<=v, 'Bad 5m bar '+i);
  }
  const funding = new Map();
  for (const [t,rate,mark] of data.funding) {
    assert(Number.isSafeInteger(t) && t%FUND===0 && !funding.has(t) &&
      Number.isFinite(rate) && Number.isFinite(mark) && mark>0, 'Invalid funding event');
    funding.set(t,rate*mark);
  }
  for(let t=START; t<end; t+=FUND) assert(funding.has(t),'Missing funding '+iso(t));
  return {end,funding};
}

// Recompute cash flows separately from the engine. Include a settlement on a
// held bar's open, but none on a fresh entry at that exact instant. The 8h
// settlements align with all three bar durations. At each interim close,
// estimate equity including both entry and hypothetical exit costs.
function audit(rows,step,funding,trades) {
  let last = -Infinity;
  const first = rows[0][0], end = rows.at(-1)[0]+step;
  for (const t of trades) {
    const {entryTime:start,exitBar:finish,entry,exit,side,size} = t;
    assert(start>last && start>=START && finish>=start && finish<end &&
      start%step===0 && finish%step===0, 'Overlapping or off-grid trade');
    assert(Math.floor(start/DAY)===Math.floor(finish/DAY) && finish-start<12*step,
      'Position must close by the 12th bar or the UTC day boundary');
    assert.equal(entry,rows[(start-first)/step][1],'Trade must enter at next open');
    assert(Math.abs(side)===1 && exit>0 && size>0 && size<=1);
    let carry=0,count=0,peak=1,floor=1,worst=0;
    for(let at=start; at<=finish; at+=step) {
      if (at>start && funding.has(at)) {
        carry-=100*size*side*funding.get(at)/entry;
        count++;
      }
      const ratio=(at===finish ? exit : rows[(at-first)/step][4])/entry;
      const nav=1+(size*(100*side*(ratio-1)-BP*(1+ratio))+carry)/100;
      assert(Number.isFinite(nav) && nav>0,'Nonpositive equity');
      peak=Math.max(peak,nav);
      floor=Math.min(floor,nav);
      worst=Math.min(worst,nav/peak-1);
    }
    assert.equal(t.fundingCount,count);
    assert.equal(t.fundingMissing,0);
    const gross=100*side*size*(exit/entry-1), cost=BP*size*(1+exit/entry);
    for(const [key,value] of Object.entries({gross,cost,fundingPct:carry,net:gross-cost+carry}))
      assert(Math.abs(value-t[key])<1e-8,'Trade reconciliation failed on '+key+' at '+iso(start));
    t.path={peak,floor,worst};
    last=finish;
  }
}

// Solve the cost threshold with the same fills, funding and risk sizing.
// Price moves and funding stay fixed. Null means no edge even at 0 bp.
function costSensitivity(trades) {
  const after=(t,bps)=>t.gross+t.fundingPct-bps*t.cost/(FEE+SLIP);
  const growth=bps=>total(trades,t=>Math.log1p(after(t,bps)/100));
  const result={zeroCost:compounded(trades,t=>after(t,0)),
    noSlip:compounded(trades,t=>after(t,FEE)),breakEvenBps:null};
  if(growth(0)<=0) return result;
  let lo=0,hi=FEE+SLIP;
  while(growth(hi)>0)hi*=2;
  for(let i=0; i<48; i++){
    const mid=(lo+hi)/2;
    if(growth(mid)>0)lo=mid;
    else hi=mid;
  }
  result.breakEvenBps=round((lo+hi)/2);
  return result;
}

function stats(trades,from,to,step) {
  const s=summarize(trades);
  let equity=1,peak=1,dd=0,best=null;
  const gaps=[],weekday=Array(7).fill(0),reason=Object.create(null);
  trades.forEach((t,i)=>{
    if(i) gaps.push((t.entryTime-trades[i-1].entryTime)/HOUR);
    weekday[(new Date(t.entryTime).getUTCDay()+6)%7]++;
    reason[t.reason]=(reason[t.reason]||0)+1;
    // The peak from earlier trades precedes every observation in this one.
    dd=Math.min(dd,equity*t.path.floor/peak-1,t.path.worst);
    peak=Math.max(peak,equity*t.path.peak);
    equity*=1+t.net/100;
    if(!best || best.net<t.net)best=t;
  });
  gaps.sort((a,b)=>a-b);
  const mid=Math.floor(gaps.length/2);
  const wins=trades.filter(t=>t.net>0),losses=trades.filter(t=>t.net<0);
  return {...s,...costSensitivity(trades), gross:compounded(trades,t=>t.gross),beforeFunding:compounded(trades,t=>t.gross-t.cost),
    closeDD:round(100*dd),withoutBest:s.count>1?summarize(trades.filter(t=>t!==best)).returnPct:null,
    avgWin:mean(wins,t=>t.net),avgLoss:mean(losses,t=>t.net),
    profitFactor:losses.length?round(total(wins,t=>t.net)/-total(losses,t=>t.net)):null,
    perMonth:round(s.count*30.436875*DAY/(to-from),3),
    medianGapHours:gaps.length?round((gaps[mid]+gaps[gaps.length-1-mid])/2,3):null,
    // This is occupied bar time, not an intrabar timestamp estimate.
    avgHoldHours:mean(trades,t=>(t.exitBar+step-t.entryTime)/HOUR),reason,weekday};
}
function cohort(trades,from,to,step) {
  const a=trades.filter(t=>t.entryTime>=from && t.entryTime<to);
  const roll=rows=>stats(rows,from,to,step);
  const long=roll(a.filter(t=>t.side===1)),short=roll(a.filter(t=>t.side===-1));
  const all=roll(a);
  assert.equal(all.count,long.count+short.count);
  assert(all.closeDD<=all.drawdown+1e-6);
  return {from,to,bars:(to-from)/step,all,long,short};
}
function recent(t) {
  return [t.entryTime,t.exitBar,t.side,t.entry,t.exit,t.reason,round(t.net),round(t.fundingPct)];
}
function generate(data) {
  const I=require('../intraday.js'),{end,funding}=verifySource(data);
  const frames={},filtered={},ledger=[];
  const included=t=>t>=START && t<end;
  const report={from:START,to:end,asof:data.asof,fee:FEE,slip:SLIP,
    settlements:[...funding.keys()].filter(included).length,
    proxy:data.markFallbackTimes.filter(included).length,frames,filtered};
  for(const [tf,step] of Object.entries(STEPS)) {
    const rows=I.aggregate(data.rows,tf);
    const from=rows.findIndex(r=>r[0]===START),to=rows.length;
    assert(from>0 && rows[to-1][0]+step===end && (to-from)*step===end-START);
    for(const [variant,target] of Object.entries({base:frames,filtered})){
      const {trades}=I.run({...data,tf,step,rows},{from,to,side:0,filtered:variant==='filtered',fee:FEE,slip:SLIP,stopAtEnd:true});
      audit(rows,step,funding,trades);
      const slice=(lo,hi)=>cohort(trades,lo,hi,step);
      const phases={full:slice(START,end),development:slice(START,VALIDATE),
        validation:slice(VALIDATE,HOLDOUT),holdout:slice(HOLDOUT,end)};
      const years={};
      for(let y=2023; Date.UTC(y,0)<end; y++)years[y]=slice(Date.UTC(y,0),Math.min(end,Date.UTC(y+1,0)));
      assert.equal(total(Object.values(years),v=>v.all.count),trades.length);
      target[tf]={step,bars:to-from,phases,years,recent:trades.slice(-8).map(recent)};
      for(const t of trades) ledger.push({variant,tf,phase:phaseOf(t.entryTime),...t});
    }
  }
  return {report,ledger};
}

function writeOutputs({report,ledger}) {
  const dest=path.resolve(__dirname,'..');
  const js='const IntradayReport='+JSON.stringify(report)+';\nif(typeof module!=="undefined")module.exports=IntradayReport;\n';
  const fields=['variant','tf','phase','entryTime','exitBar','side','entry','exit','stop','target','size',
    'reason','gross','cost','fundingCount','fundingPct','net'];
  const csv=[fields.join(',')];
  for(const t of ledger)csv.push(fields.map(k=>{
    if(k==='entryTime' || k==='exitBar')return iso(t[k]);
    if(typeof t[k]==='number'){assert(Number.isFinite(t[k]));return round(t[k],10)}
    assert(typeof t[k]==='string' && /^[a-z0-9_-]+$/i.test(t[k]), 'Bad ledger field '+k);
    return t[k];
  }).join(','));
  fs.writeFileSync(path.join(dest,'intraday-report.js'),js);
  fs.writeFileSync(path.join(dest,'research/intraday-trades.csv'),csv.join('\n')+'\n');
}
if(require.main===module) {
  const args=process.argv.slice(2),file=args.find(v=>!v.startsWith('--'))||'../intraday-data.json';
  const bytes=fs.readFileSync(file);
  const output=generate(JSON.parse(file.endsWith('.gz')?zlib.gunzipSync(bytes):bytes));
  if(args.includes('--write'))writeOutputs(output);
  console.log(iso(output.report.from),iso(output.report.to),'funding',output.report.settlements,'proxy',output.report.proxy);
  console.log('variant tf period direction trades gross afterTradingCosts afterFunding doubledCosts maxDD fundedEvents perMonth breakEvenBps');
  for(const [variant,target] of Object.entries({base:output.report.frames,filtered:output.report.filtered})){
    for(const [tf,f] of Object.entries(target)){
      const pre2026=cohort(output.ledger.filter(t=>t.tf===tf && t.variant===variant),START,HOLDOUT,f.step);
      for(const [period,p] of Object.entries({...f.phases,pre2026}))
        for(const k of ['all','long','short']){
          const s=p[k];
          console.log(variant,tf,period,k,s.count,s.gross,s.beforeFunding,s.returnPct,s.stressed,s.closeDD,s.fundingCount,s.perMonth,s.breakEvenBps);
        }
    }
  }
}
module.exports={generate,audit,cohort};
