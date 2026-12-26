'use strict';
const test=require('node:test'), assert=require('node:assert/strict');
const I=require('../intraday.js'),M=require('../model.js'),R=require('../intraday-report.js');
const base=Date.UTC(2025,0,1);
const input=(tf='5m',count=600)=>{
 const step=I.TF[tf].step;
 return {market:'perp',tf,step,asof:base+count*step+5,rows:Array.from({length:count},(_,i)=>[base+i*step,100,101,99,100,20,10]),funding:[]};
};
test('UTC aligned aggregation preserves OHLC, volume and market buy quantity',()=>{
 const a=input().rows.slice(0,3);a[1][2]=105;a[2][3]=94;a[2][4]=95;
 assert.deepEqual(I.aggregate(a,'15m'),[[base,100,105,94,95,60,30]]);
 assert.throws(()=>I.aggregate(a.slice(1),'15m'));
 a[2][0]+=300000;assert.throws(()=>I.aggregate(a,'15m'));
});
test('long and short thresholds work on each frame and require actual directional buys',()=>{
 for(const tf of Object.keys(I.TF)){
  const x=input(tf),n=x.rows.length,l=I.levels(x.rows,n,tf,true),t=x.rows.at(-1)[0]+x.step;
  for(const side of [1,-1]){
   const bar=[t,100,103,97,100+side*2,100,50+side*10];
   const z=I.setup(l,bar);assert.equal(z.signal,side);
   const key=side===1?'long':'short';assert.ok(z[key].ready);
   bar[6]=50+side*2.5;
   const eq=I.setup(l,bar);assert.equal(eq.signal,0);
   assert.equal(eq[key].checks.find(r=>r.key==='flow').ok,false);
   assert.equal(I.setup(I.levels(x.rows,n,tf),bar).signal,side);
  }
 }
});
test('intrabar changes are provisional, previous signal remains immutable, stale quotes blocked',()=>{
 const x=input(),z=I.live(x,{filtered:true});
 const before=JSON.stringify(z);
 const b=[x.asof-5,100,102,97,101,45,40];
 assert.equal(I.preview(z,b).pending,1);b[4]=98;b[6]=5;
 assert.equal(I.preview(z,b).pending,-1);assert.equal(JSON.stringify(z),before);
 b[6]=null;assert.equal(I.preview(z,b),null);
 assert.equal(I.live({...x,stale:true}),null);
 assert.equal(I.live({...x,asof:x.asof+x.step}),null);
 assert.throws(()=>I.live({...x,market:'spot'}));
});
test('fixed volatility requirement is not affected by the current spike',()=>{
 const x=input();for(const r of x.rows){r[2]=100.01;r[3]=99.99}
 const z=I.live(x,{filtered:true}),p=I.preview(z,[x.asof-5,100,110,80,108,500,450]);
 assert.equal(p.candidate.long.checks.find(c=>c.key==='atr').ok,false);
 assert.equal(p.pending,0);
});
test('gap, ambiguous exit and daily close obey fill rules and lock simulated positions',()=>{
 const b=input('15m'),step=b.step,p=I.enter(1,base,100,1,step);
 assert.equal(I.exitFor(p,[base,100,105,95,100],step).exit,99);
 assert.equal(I.exitFor(p,[base,90,100,89,98],step).exit,90);
 assert.equal(I.exitFor(p,[base,103,104,100,101],step).exit,101.8);
 const last=base+86400000-step,atEnd=I.enter(-1,last,100,1,step);
 assert.equal(I.exitFor(atEnd,[last,100,100,100,100],step).reason,'day');
 assert.equal(I.exitFor(p,[base+11*step,100,100,100,100],step).reason,'time');
 const x=input(),z=I.live(x);z.position=I.enter(1,x.asof-5,100,5,x.step);
 const prev=I.preview(z,[x.asof-5,100,102,97,101,45,40]);
 assert.equal(prev.candidate.signal,1);assert.equal(prev.blocked,true);assert.equal(prev.pending,0);
});
test('funding is booked once against a held position and costs are symmetric',()=>{
 const x=input('1h',120);const i=103;
 x.rows[i-1]=[base+(i-1)*x.step,100,103,97,102,80,70];
 x.funding=[[base+104*x.step,.001,100]];
 const row=I.run(x,{from:100,to:108,stopAtEnd:true,filtered:true}).trades[0];
 assert.equal(row.entryTime,base+103*x.step);assert.equal(row.fundingCount,1);
 assert.ok(Math.abs(row.net-(-.14-.1)*row.size)<1e-10);
 assert.equal(M.summarize([row]).fundingMissing,0);
});
test('both archived variants contain all directions with no missing funding',()=>{
 for(const set of [R.frames,R.filtered])for(const tf of Object.keys(I.TF)){
  const p=set[tf].phases.full;
  assert.equal(p.long.count+p.short.count,p.all.count);
  assert.equal(p.all.fundingMissing,0);assert.ok(p.all.stressed<p.all.returnPct);
 }
});
