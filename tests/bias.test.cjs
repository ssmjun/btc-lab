'use strict'
const test=require('node:test'),assert=require('node:assert/strict')
const {sample,decision,grid,group}=require('../scripts/bias-test.cjs')
const report=require('../research/bias-audit.json')
const begin=Date.UTC(2022,0,1),width=900000
test('only new non-overlapping directions count and no split-crossing outcomes enter the primary metric',()=>{
 const entries=new Int8Array(60)
 entries.fill(1,2,11);entries[14]=-1;entries[18]=-1;entries[42]=1;entries[47]=1
 const d={prices:Array.from({length:60},(_,i)=>100+i),signals:[entries],start:1}
 const r=sample(d,begin,begin+57*width,0)
 assert.equal(r.up.n,1);assert.equal(r.down.n,1);assert.equal(r.up.hits,1);assert.equal(r.down.hits,0)
 assert.equal(r.up.reference,100)
 const all=sample(d,begin,begin+57*width,0,{all:true})
 assert.equal(all.up.n,9);assert.equal(all.down.n,2)
})
test('old weights, threshold and confirmation filter survive the study',()=>{
 const blank={trend:0,structure:0,volume:0,divergence:0,gap:0},a={...blank,trend:3,structure:2}
 assert.equal(decision([blank,blank,a],{points:0},grid[0]),1)
 assert.equal(decision([a,blank,blank],{points:0},grid[0]),0)
 assert.equal(decision([a,a,a].map(v=>({...v,structure:0})),{points:0},grid[0]),0)
 assert.equal(decision([a,a,a].map(v=>({...v,structure:0})),{points:1,discount:true},grid[0]),0)
})
test('aggregate excludes partial bucket and sums quantities exactly once',()=>{
 const a=Array.from({length:7},(_,i)=>({time:i*width,open:100+i,high:102+i,low:90-i,close:101+i,volume:5,buy:i}))
 assert.deepEqual(group(a,4),[{time:0,open:100,high:105,low:87,close:104,volume:20,buy:6}])
})
test('study is consistent with the retired signal UI',()=>{
 assert.equal(report.pass,false);assert.equal(report.ranking.length,36)
 assert.equal(report.selection.id,report.ranking[0].id)
 for(const r of report.results){
   assert.equal(r.covered[1],r.counts[1]);assert.ok(r.checks>1700)
   for(const mode of ['old','candidate'])for(const v of Object.values(r[mode].test)){
     assert.ok(Math.abs(v.hits/v.n*100-v.rate)<.00001)
     assert.ok(v.rate<v.reference)
   }
 }
})
