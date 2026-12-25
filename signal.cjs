'use strict';
// python3 -B scripts/context.py --market perp --tf 4h | node signal.cjs
const fs=require('node:fs'),T=require('./trend.js'),R=require('./report.js');
try{
 const x=JSON.parse(fs.readFileSync(0,'utf8'));
 const z=T.live(x,R.selection);
 if(!z)throw Error('완전한 BTCUSDT 무기한 4시간 마감 자료 필요');
 const signal=z.confirmed>0?'모의 롱':z.confirmed<0?'모의 숏':z.eligiblePosition?'모의 보유':z.plan.signal?'검증 미통과 · 보류':'관망';
 console.log(JSON.stringify({asof:x.asof,source:x.source,errors:x.errors,signal,plan:z.plan,
   position:z.eligiblePosition,selection:R.selection,latest:z.trades.slice(-3),
   holdout:R.phases.holdout.selected,full:R.phases.full.selected,reportEnd:R.end},null,2));
}catch(e){console.error(e.message);process.exitCode=1}
