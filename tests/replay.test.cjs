'use strict';
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {spawnSync} = require('node:child_process');
const path = require('node:path');
require('../replay.js');
const replay = globalThis.runBacktest;
const tick = 28800000, epoch = Date.UTC(2025,0,1);
const near = (a,b) => assert.ok(Math.abs(a-b)<1e-9, a+' vs '+b);
function rising(n=54,step=tick) {
  return Array.from({length:n},(_,i)=>[epoch+i*step,100+i,101.5+i,99+i,101+i,100]);
}
const prices = rising();
const funding = prices.map(([t],i)=>[t+3, i===52 ? -.0002 : .0001, 150]);
const perp = {market:'perp',fee:0,slip:0,funding};

test('both strategies account for actual held units, timed funding and signed mark cash flows',()=>{
  for(const [strategy,start] of [['ema',50],['breakout',21]]) {
    const x = replay(prices,{...perp,strategy});
    assert.equal(x.trades.length,1);
    const t = x.trades[0], entry=100+start;
    assert.equal(t.entryTime,prices[start][0]);
    assert.equal(t.forced,true);
    assert.equal(x.fundingCount,53-start);
    assert.equal(x.fundingMissing,0);
    const expected=-(53-start-3)*.0001*150/entry*100;
    near(x.fundingPct,expected);
    near(t.fundingPct,expected);
    near(x.ret,(154/entry-1)*100+expected);
    near(x.ret,x.hold);
    near(x.ret,t.ret);
    near(x.holdFunding.fundingPct,expected);
    near(x.equity[1],100/entry);
    near(x.equity[2],(2-.0001*150)/entry*100);
    near(x.equity[2],x.benchmark[2]);
  }
});

test('an exit at the open excludes that tick and the flat period. Hold still pays',()=>{
  const p = rising(28);
  p[23][2]=130;p[23][3]=96;p[23][4]=97;
  const x=replay(p,perp);
  assert.equal(x.trades.length,1);
  assert.equal(x.trades[0].forced,false);
  assert.equal(x.trades[0].exitTime,p[24][0]);
  assert.equal(x.fundingCount,2);
  assert.equal(x.holdFunding.fundingCount,6);
  near(x.fundingPct,-.03/121*100);
  near(x.holdFunding.fundingPct,-.09/121*100);
  near(x.ret,(124/121-1)*100+x.fundingPct);
});

test('a missing rate or mark counts as unavailable, spot ignores funding cash flows',()=>{
  const rates=[[prices[51][0],.0001],[prices[52][0],-.0001,150]];
  const x = replay(prices,{...perp,strategy:'ema',funding:rates});
  assert.equal(x.fundingMissing,2);
  assert.equal(x.fundingCount,1);
  assert.equal(x.trades[0].fundingMissing,2);
  assert.equal(x.holdFunding.fundingMissing,2);
  near(x.fundingPct,.01);
  const y = replay(prices,{...perp,strategy:'ema',market:'spot',funding:rates});
  assert.equal(y.fundingCount,0);
  assert.equal(y.fundingMissing,0);
  near(x.ret-y.ret,.01);
  near(x.hold-y.hold,.01);
  const z = replay(prices,{...perp,funding:[],strategy:'ema'});
  assert.equal(z.fundingMissing,3);
  assert.equal(z.holdFunding.fundingMissing,3);
});

test('JS and Python agree on 4h and daily, full and OOS, with missing rates and trading costs',t=>{
  const cases=[];
  for(const step of [tick/2,3*tick]) {
    const rows=rising(130,step).map(([ms],i)=>{
      const p=100+i*.15+10*Math.sin(i/7);
      return [ms,p,p+1,p-1,p+.2,800];
    });
    const funding=Array.from({length:130*step/tick},(_,i)=>[
      epoch+i*tick+1,i%2===0?.0002:-.0001,i%13?100+i/10:null
    ]);
    for(const strategy of ['ema','breakout'])for(const oos of [true,false]) {
      const options={market:'perp',funding,strategy,oos,fee:5,slip:2};
      cases.push({rows,options});
    }
  }
  const py=spawnSync('python3',['-B','-c',`
import json, sys
from backtest import run_backtest
out=[]
for case in json.load(sys.stdin):
    rows=[(ms//1000,*rest) for ms,*rest in case["rows"]]
    out.append(run_backtest(rows,**case["options"]))
print(json.dumps(out))
`],{input:JSON.stringify(cases),cwd:path.join(__dirname,'../scripts'),encoding:'utf8'});
  if(py.error?.code==='ENOENT')return t.skip('python3 unavailable');
  assert.equal(py.status,0,py.stderr);
  const results=JSON.parse(py.stdout);
  function same(a,b){
    if(typeof a==='number'){assert.equal(typeof b,'number');near(a,b)}
    else if(a&&typeof a==='object'){
      assert.deepEqual(Object.keys(a).sort(),Object.keys(b).sort());
      for(const k of Object.keys(a))same(a[k],b[k]);
    }else assert.equal(a,b);
  }
  cases.forEach(({rows,options},i)=>same(replay(rows,options),results[i]));
});

test('capital exhausted at a close cannot recover without new deposits',()=>{
  const rates = [[prices[51][0],.005,31000],[prices[52][0],-.005,31000]];
  const x = replay(prices,{...perp,strategy:'ema',funding:rates});
  assert.equal(x.holdExhaustedAt, prices[52][0]);
  assert.equal(x.exhaustedAt, x.holdExhaustedAt);
  assert.equal(x.fundingCount, 1);
  assert.equal(x.holdFunding.fundingCount, 1);
  assert.equal(x.trades.length,1);
  assert.equal(x.trades[0].ret,-100);
  assert.deepEqual(x.equity.slice(-3),[-100,-100,-100]);
  assert.deepEqual(x.benchmark.slice(-3),[-100,-100,-100]);
});
