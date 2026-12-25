'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const {createFunding,summarize,walkForward,fit,features,settle}=require('../model.js');
const HOUR=3600000, I=8*HOUR, step=4*HOUR, epoch=Date.UTC(2021,1,1);
const near=(actual,expected,eps=1e-9)=>assert.ok(Number.isFinite(actual)&&Math.abs(actual-expected)<=eps,
  'expected '+expected+', got '+actual);

test('funding is signed by side, weighted by mark price, and excludes both boundaries',()=>{
  const entries=[
    [epoch+3*I,.005,90],[epoch+2*I,-.0001,120],
    [epoch+I+2,.0004,110],[epoch+5,.003,95]
  ];
  const pay=createFunding(entries);
  for(const side of [1,-1]){
    const f=pay(epoch,epoch+3*I,100,side);
    near(f.fundingPct,-side*(.0004*110-.0001*120));
    assert.equal(f.fundingCount,2);
    assert.equal(f.fundingMissing,0);
    assert.equal(pay(epoch,epoch+I,100,side).fundingCount,0);
    near(pay(epoch,epoch+I+1,100,side).fundingPct,-side*.044);
  }
  for(const bad of [0,NaN,-1,Infinity])assert.throws(()=>pay(epoch,epoch+I,bad,1));
  assert.throws(()=>pay(epoch,epoch-1,100,1));
  assert.throws(()=>pay(epoch,epoch+I,100,0));
});

test('absent, invalid and conflicting entries are explicitly counted and never charged twice',()=>{
  const cash=createFunding([[epoch+I,.0005],[epoch+2*I,0,99],
    [epoch+3*I,.0002,0],[epoch+4*I,.0001,NaN],
    [epoch+5*I,.0001,100],[epoch+5*I+3,.0001,100],
    [epoch+6*I,.0001,100],[epoch+6*I,.0002,100]]);
  const f=cash(epoch,epoch+8*I,100,1);
  assert.equal(f.fundingCount,2);
  assert.equal(f.fundingMissing,5);
  near(f.fundingPct,-.01);
  assert.equal(createFunding([])(epoch,epoch+4*I,100,1).fundingMissing,3);
  assert.equal(createFunding([])(epoch,epoch+4*I+1,100,-1).fundingMissing,4);
});

test('time exits cover their last candle, stop and gap exits include its opening only',()=>{
  const DAY=24*HOUR;
  const rows=Array.from({length:4},(_,i)=>[epoch+i*DAY,100,101,99,100,1]);
  const events=Array.from({length:13},(_,i)=>[epoch+i*I,.0001,105]);
  const cash=createFunding(events);
  const f={longRisk:2,shortRisk:2};
  const full=settle(rows,0,f,1,7,cash);
  assert.equal(full.reason,'time');
  assert.equal(full.fundingCount,8);
  near(full.net,-.14-8*.0105);
  rows[2][3]=97;
  const stopped=settle(rows,0,f,1,7,cash);
  assert.equal(stopped.reason,'stop');
  assert.equal(stopped.fundingCount,3);
  near(stopped.net,-2-.07*1.98-3*.0105);
  rows[2][1]=97;
  const gap=settle(rows,0,f,1,7,cash);
  assert.equal(gap.reason,'gap');
  assert.equal(gap.fundingCount,3);
  assert.equal(gap.fundingMissing,0);
  const summary=summarize([full]);
  near(summary.stressed,full.net-full.cost);
  near(summary.fundingPct,full.fundingPct);
  assert.equal(summary.fundingCount,full.fundingCount);
  assert.equal(summary.fundingMissing,0);
});

function fixture(n=600){
  const rows=[],funding=[];
  for(let i=0;i<n;i++){
    const t=epoch+i*step;
    const c=1000+25*Math.sin(i/7)+9*Math.cos(i/2)+.1*i;
    const o=i?rows.at(-1)[4]:c-1;
    rows.push([t,o,Math.max(c,o)+2,Math.min(c,o)-2,c,200+i%35]);
    if(i%2===0)funding.push([t,.0001,c]);
  }
  return {market:'perp',rows,funding,step,asof:epoch+n*step};
}

test('normalized settlement times do not reveal a delayed rate to an earlier signal',()=>{
  const x=fixture(200);
  x.funding.push([x.asof,.01,1000]);
  const raw=x.funding.map(([t])=>t+2);
  const f=features({...x,fundingRawTimes:raw}).at(-1);
  near(f.fundPct,.01);
  near(features(x).at(-1).fundPct,1);
  assert.deepEqual(features({...x,fundingRawTimes:raw}),
    features({...x,funding:x.funding.map(([t,...rest])=>[t+2,...rest])}));
});

test('perpetual labels with unavailable marks trigger a veto, spot uses no funding cash flow',()=>{
  const x=fixture();
  const missing={...x,funding:x.funding.map(([t,r])=>[t,r])};
  const known=fit(x),unknown=fit(missing),spot=fit({...missing,market:'spot'});
  assert.equal(known.signal.long.fundingMissing,0);
  assert.ok(unknown.signal.long.fundingMissing>0);
  assert.ok(unknown.signal.rejects.includes('funding'));
  assert.equal(unknown.signal.signal,0);
  assert.equal(unknown.preview([x.asof,1000,1001,999,1000,20]).signal,0);
  assert.equal(spot.signal.long.fundingCount,0);
  assert.equal(spot.signal.short.fundingMissing,0);
  assert.equal(spot.evaluate().strategies.ai.fundingCount,0);
  assert.ok(known.signal.short.fundingCount>0);
  near(known.signal.short.edge,spot.signal.short.edge+known.signal.short.fundingPct);
  near(known.signal.long.edge,spot.signal.long.edge+known.signal.long.fundingPct);
  near(known.signal.long.costStress,spot.signal.long.costStress+known.signal.long.fundingPct);
});

test('rolling evaluation is causal, applies actual funding to both legacy and new test ledgers',()=>{
  const x=fixture();
  const from=170,to=500,window=160;
  const prefix={...x,rows:x.rows.slice(0,to),asof:epoch+to*step,
    funding:x.funding.filter(([t])=>t<epoch+to*step)};
  for(const legacy of [true,false]){
    const options={from,to,window,legacy};
    const e=walkForward(x,options),ai=e.strategies.ai;
    assert.deepEqual(e,walkForward(prefix,options));
    assert.ok(ai.long.count>0&&ai.short.count>0);
    assert.ok(ai.long.fundingPct<0&&ai.short.fundingPct>0);
    near(ai.fundingPct,ai.long.fundingPct+ai.short.fundingPct,2e-6);
    assert.equal(ai.fundingCount,ai.long.fundingCount+ai.short.fundingCount);
    assert.equal(ai.fundingMissing,0);
    assert.equal(e.holdFunding.fundingCount,(to-from)/2-1);
    for(const s of Object.values(e.strategies)){
      for(const t of s.trades){
        const end=t.exitBar+(t.reason==='time'?step:1);
        const events=x.funding.filter(([ms])=>t.entryTime<ms&&ms<end);
        const pct=events.reduce((a,[,r,m])=>a-t.side*r*m/t.entry*100,0);
        near(t.net,t.gross-t.cost+pct);
        assert.equal(t.fundingCount,events.length);
        assert.equal(t.fundingMissing,0);
      }
    }
    if(legacy){
      const spot=walkForward({...x,market:'spot'},options).strategies.ai;
      assert.deepEqual(spot.trades.map(t=>[t.signalTime,t.side]),ai.trades.map(t=>[t.signalTime,t.side]));
    }
  }
  assert.deepEqual(walkForward(x,{window:x.rows.length,from:420}),fit(x).evaluate());
  assert.throws(()=>walkForward(x,{from:50}));
  assert.throws(()=>walkForward(x,{from:200,window:50}));
});
