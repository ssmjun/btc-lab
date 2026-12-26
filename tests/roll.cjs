/*
 * From the repository root: node tests/roll.cjs ../intraday-data.json
 * Replay every entry and closed trade as a 999-bar chart with at most
 * 500 previously settled funding observations. Also inspect intermediate
 * checkpoints, rollover at midnight, and complete-bar preview consistency.
 */
'use strict';
const fs=require('node:fs');
const zlib=require('node:zlib');
const assert=require('node:assert/strict');
const I=require('../intraday.js');
const filename=process.argv[2];
if(!filename)throw Error('Pass the 5m snapshot (.json or .json.gz).');
const raw=fs.readFileSync(filename);
const data=JSON.parse(filename.endsWith('.gz')?zlib.gunzipSync(raw):raw);
const start=Date.UTC(2023,0,1), eightHours=8*3600000;

function check(input,filtered){
  const {rows,step,tf,asof,funding}=input;
  const from=rows.findIndex(r=>r[0]===start),end=rows.at(-1)[0]+step;
  assert(from>=73&&end<=asof);
  const {trades}=I.run(input,{from,to:rows.length,stopAtEnd:true,filtered});
  const entries=new Map(trades.map(t=>[t.entryTime,t]));
  const exits=new Map(trades.map(t=>[t.exitBar+step,t]));
  const checkpoints=new Set();
  for(const t of trades){
    checkpoints.add(t.entryTime);
    checkpoints.add(t.exitBar+step);
    if(t.exitBar>t.entryTime)checkpoints.add(t.entryTime+step);
  }
  for(let t=start;t<end;t+=step*211)checkpoints.add(t);
  const times=[...checkpoints].sort((a,b)=>a-b);
  let n=0,closed=0,previews=0,settled=0;
  for(const t of times){
    const i=(t-rows[0][0])/step;
    const bars=rows.slice(Math.max(0,i-999),i);
    // No access to settlement events taking place at or after the signal.
    const count=Math.ceil((t-funding[0][0])/eightHours);
    const events=funding.slice(Math.max(0,count-500),count);
    assert(events.at(-1)[0]<t);
    const state=I.live({market:'perp',tf,step,rows:bars,asof:t,funding:events},{filtered});
    const where=tf+' '+(filtered?'filtered':'base')+' '+new Date(t).toISOString();
    assert(state,where);
    const entry=entries.get(t),exit=exits.get(t);
    if(entry)n++;
    if(t<end)assert.equal(state.confirmed,entry?.side||0,where);
    if(state.position)assert.equal(state.confirmed,0,where);
    if(exit&&exit.reason!=='end'){
      const latest=state.trades.at(-1);
      assert.deepEqual(latest,exit,where);
      closed++;
      settled+=latest.fundingCount;
    }
    if(t<end){
      const signal=state.confirmed;
      // Use the new candle as if it were viewed immediately before closing.
      const show=I.preview(state,rows[i]);
      assert.equal(state.confirmed,signal,where);
      if(entry){
        for(const key of ['entry','entryTime','side','stop','target','size'])
          assert.equal(show.position[key],entry[key],key+' '+where);
      }
      if(t+step<end)assert.equal(show.pending,entries.get(t+step)?.side||0,where);
      previews++;
    }
  }
  assert.equal(n,trades.length);
  assert.equal(closed,trades.filter(t=>t.reason!=='end').length);
  console.log(tf,filtered?'filtered':'base',{entries:n,closed,checkpoints:times.length,previews,settled});
}

for(const [tf,{step}] of Object.entries(I.TF)){
  const rows=I.aggregate(data.rows,tf);
  for(const filtered of [false,true])check({...data,rows,tf,step},filtered);
}
