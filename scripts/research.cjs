'use strict';
const fs=require('node:fs'),M=require('../model.js'),T=require('../trend.js');
const periods={
 development:['2020-07-01','2024-01-01'],validation:['2024-01-01','2025-01-01'],
 holdout:['2025-01-01','2026-11-01'],recent:['2026-11-01',null],full:['2020-07-01',null]
};
function limits(input,period){
 const [start,end]=period;
 const from=input.rows.findIndex(r=>r[0]===Date.parse(start)),to=end?input.rows.findIndex(r=>r[0]===Date.parse(end)):input.rows.length;
 if(from<999||to<=from)throw Error('구간 경계가 없거나 준비 자료가 부족합니다.');
 return {from,to};
}
function stats(trades){
 const s=M.summarize(trades);
 const compound=fn=>100*(trades.reduce((k,t)=>k*(1+fn(t)/100),1)-1);
 const losses=trades.filter(t=>t.net<0),wins=trades.filter(t=>t.net>0);
 return {...s,gross:compound(t=>t.gross),beforeFunding:compound(t=>t.gross-t.cost),
  wins:wins.length,losses:losses.length,avgLoss:losses.length?losses.reduce((s,t)=>s+t.net,0)/losses.length:null,
  avgWin:wins.length?wins.reduce((s,t)=>s+t.net,0)/wins.length:null,
  reason:Object.fromEntries(['stop','gap','target','time','quarter','end'].map(k=>{
   const group=trades.filter(t=>t.reason===k);return [k,[group.length,group.reduce((s,t)=>s+t.net,0)]]}))};
}
const split=trades=>({all:stats(trades),long:stats(trades.filter(t=>t.side>0)),short:stats(trades.filter(t=>t.side<0))});
function trial(x,n,period,side=0){
 return T.run(x,{n,...limits(x,period),stopAtEnd:true,side}).trades;
}
// Generate three predeclared channel lengths. Rank only by development period.
// The validation year is a veto, not a second optimization stage.
function select(x){
 const candidates=T.lengths.map(n=>({n,dev:split(trial(x,n,periods.development)),val:split(trial(x,n,periods.validation))}));
 const best=candidates.slice().sort((a,b)=>b.dev.all.stressed-a.dev.all.stressed)[0];
 const eligible=k=>best.dev[k].count>=15&&best.val[k].count>=5&&best.dev[k].stressed>0&&best.val[k].stressed>0;
 const long=eligible('long'),short=eligible('short');
 return {n:best.n,long,short,side:long&&!short?1:short&&!long?-1:0,candidates};
}
module.exports={limits,trial,periods,stats,split,select};
if(require.main===module){
 const x=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
 const s=select(x);
 console.log('selected',s.n,s.long,s.short);
 for(const c of s.candidates)for(const set of ['dev','val'])console.log(c.n,set,...['all','long','short'].map(k=>[c[set][k].count,c[set][k].returnPct,c[set][k].stressed]));
}
