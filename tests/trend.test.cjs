'use strict';
const test=require('node:test'),assert=require('node:assert/strict');
const T=require('../trend'),M=require('../model'),R=require('../scripts/research.cjs'),report=require('../report');
const x=JSON.parse(require('node:zlib').gunzipSync(require('node:fs').readFileSync(__dirname+'/../research/btc4h.json.gz')));
const s=report.selection,A=x.rows;
const full=R.trial(x,60,R.periods.full,1);
function contextAt(t){
 const i=A.findIndex(r=>r[0]===t);
 return {...x,asof:t+5000,rows:A.slice(i-999,i),funding:x.funding.filter(r=>r[0]<=t).slice(-500)}
}
test('development and screening use only 2020–24 and reject shorts',()=>{
 const r=R.select({...x,rows:A.slice(0,A.findIndex(b=>b[0]===Date.UTC(2025,0,1))+1)});
 assert.deepEqual([r.n,r.long,r.short],[60,true,false]);assert.equal(s.side,1);
});
test('all 67 funded entries and exits replay with only data available on the chart',()=>{
 assert.equal(full.length,67);
 for(const t of full){
  const ctx=contextAt(t.entryTime);const z=T.live(ctx,s);
  assert.equal(z.confirmed,1);assert.equal(z.plan.time,t.entryTime);
  const end=T.live(contextAt(t.exitBar+T.STEP),s);
  const closed=end.trades.find(u=>u.entryTime===t.entryTime);
  assert.ok(closed);assert.equal(t.exit,closed.exit);
  assert.equal(t.reason,closed.reason);assert.ok(Math.abs(t.net-closed.net)<1e-9);
 }
});
test('blocked short signals, stale inputs and misaligned prices cannot signal an entry',()=>{
 const short=R.trial(x,60,R.periods.full,-1)[0];
 const ctx=contextAt(short.entryTime);
 assert.equal(T.live(ctx,s).confirmed,0);
 assert.equal(T.live({...ctx,stale:true},s),null);
 assert.equal(T.live({...ctx,asof:ctx.asof+T.STEP},s),null);
 assert.throws(()=>T.live({...ctx,market:'spot'},s));
 const gap=ctx.rows.slice();gap.splice(-5,1);assert.throws(()=>T.live({...ctx,rows:gap},s));
});
test('a later reversal cannot change the prior close or opening signal',()=>{
 const i=A.findIndex(t=>t[0]===full[0].entryTime);
 const a=A.slice(0,i); const expected=T.setup(a,i-1,60);
 a.push([A[i][0],1,1,1,1,1,0]);assert.deepEqual(T.setup(a,i-1,60),expected);
 assert.equal(expected.signal,1);
});
test('bar gaps realize losses at the open and position risk is capped at entry',()=>{
 const t=full[0],i=A.findIndex(v=>v[0]===t.entryTime),a=A.slice(0,i+2);
 const [d,o]=a[i];a[i]=[d,o,o,o,o,10,5];
 const low=o*.5;a[i+1]=[d+T.STEP,low,low,low,low,10,5];
 const z=T.run({...x,rows:a},{n:60,side:1,from:i});
 assert.equal(z.trades[0].reason,'gap');assert.equal(z.trades[0].exit,low);
 for(const t of full)assert.ok(t.size<=1&&t.size*(t.entry-t.initialStop)/t.entry<=.0100001);
});
test('archived holdout and full-period returns reconcile including all settlements',()=>{
 for(const key of ['holdout','full']){
 const a=R.trial(x,60,R.periods[key],1),result=M.summarize(a),saved=report.phases[key].selected;
 for(const field of ['count','fundingPct','fundingCount','returnPct','stressed','win'])assert.equal(result[field],saved[field]);
 assert.equal(result.fundingMissing,0);
 }
 assert.equal(report.phases.holdout.selected.withoutBest,-2.555776);
});
