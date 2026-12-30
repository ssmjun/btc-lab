#!/usr/bin/env node
// Binance USD-M Vision historical candles and 5m open-interest snapshots.
// Usage: node fetch-history.cjs [candles|oi|verify|live|tailbars|tailoi|all] [output/cache]
// Dates in UTC. SINCE (inclusive), UNTIL (first month after the last full
// month), TAIL (exclusive) may be overridden. Default snapshot covers
// 2021-11-01 through 2026-12-29. Archives can be revised; retain your audit.
// "all" obtains OI from archives including the final partial month. "live" is
// an optional REST cross-check for the last 30 days of open interest only.
// Retry after an interruption with the same cache directory.
// Cache raw files only. Run prepare-history.py to validate and combine.
'use strict'
const fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto')
const [mode='all',root='cache']=process.argv.slice(2)
const start=new Date(process.env.SINCE||'2021-11-01T00:00:00Z')
const end=new Date(process.env.UNTIL||'2026-12-01T00:00:00Z')
const tailEnd=new Date(process.env.TAIL||'2026-12-30T00:00:00Z')
const pairs=['BTCUSDT','ETHUSDT'],archive='https://data.binance.vision/data/futures/um/',api='https://fapi.binance.com/'
function check(ok,msg){if(!ok)throw new Error(msg)}
check(+start < +end && +end <= +tailEnd,'Expected SINCE < UNTIL <= TAIL')
check([start,end].every(at=>at.getUTCDate()===1 && +at%864e5===0),'SINCE/UNTIL must be UTC month boundaries')
check(+tailEnd%864e5===0,'TAIL must be a UTC day boundary')
const delay=ms=>new Promise(done=>setTimeout(done,ms))
const sha=b=>crypto.createHash('sha256').update(b).digest('hex')
let nextSlot=0
async function get(url,f,verify){
 const dest=path.join(root,f)
 if(fs.existsSync(dest)){verify(fs.readFileSync(dest));return}
 for(let n=0;n<3;n++){
  const t=nextSlot=Math.max(nextSlot+100,Date.now())
  await delay(Math.max(0,t-Date.now()))
  try{
   const r=await fetch(url,{signal:AbortSignal.timeout(45000)})
   if([418,429].includes(r.status)){nextSlot=Math.max(nextSlot,Date.now()+1000*(+r.headers.get('retry-after')||60))}
   if(!r.ok)throw Object.assign(new Error('HTTP '+r.status),{status:r.status})
   const b=Buffer.from(await r.arrayBuffer())
   check(b.length>0&&b.length<5e6,'unexpected response size')
   verify(b)
   const part=dest+'.'+process.pid+'.part'
   fs.writeFileSync(part,b);fs.renameSync(part,dest);return
  }catch(e){if(n===2||[400,403,404,418].includes(e.status))throw e;await delay((n+1)*1100)}
 }
}
async function archiveFile(sub,f,checkOnly=false){
 const zip=path.join(root,f),digest=zip+'.sha256'
 if(!checkOnly)await get(archive+sub+f,f,b=>check(b[0]===80&&b[1]===75,'bad zip signature'))
 if(checkOnly||fs.existsSync(digest)){
  const actual=sha(fs.readFileSync(zip))
  if(!fs.existsSync(digest))await get(archive+sub+f+'.CHECKSUM',f+'.sha256',b=>check(b.toString().trim().split(/\s+/)[0]===actual,'bad checksum'))
  check(fs.readFileSync(digest,'utf8').trim().split(/\s+/)[0]===actual,'bad local checksum')
 }
}
function tasklist(task){
 const out=[]
 if(task==='candles'||task==='verify'){
  for(let at=new Date(end);at>start;){
   at.setUTCMonth(at.getUTCMonth()-1)
   for(const s of pairs){
    const f=s+'-15m-'+at.toISOString().slice(0,7)+'.zip'
    out.push([f,()=>archiveFile('monthly/klines/'+s+'/15m/',f,task==='verify')])
   }
  }
 }
 if(task==='oi'||task==='tailoi'){
  const last=task==='oi'?+end:+tailEnd,first=task==='oi'?+start:+end
  for(let t=last-864e5;t>=first;t-=864e5)for(const s of pairs){
   // Vision returned HTTP 404 twice for all 30 ETHUSDT archives in Nov 2021.
   if(s==='ETHUSDT'&&t>=Date.parse('2021-11-01')&&t<Date.parse('2021-12-01')
     &&process.env.RETRY_UNAVAILABLE!=='1')continue
   const f=s+'-metrics-'+new Date(t).toISOString().slice(0,10)+'.zip'
   out.push([f,()=>archiveFile('daily/metrics/'+s+'/',f)])
  }
 }
 if(task==='live'||task==='tailbars'){
  for(const s of pairs)for(const kind of task==='live'?['oi','bars']:['bars']){
   const per=kind==='oi'?500:1000,step=9e5
   for(let t=+end;t<+tailEnd;t+=per*step){
    const stop=Math.min(+tailEnd,t+per*step)
    const f=s+'-'+kind+'-'+t+'.json'
    const u=(kind==='oi'?'futures/data/openInterestHist?symbol='+s+'&period=15m':'fapi/v1/klines?symbol='+s+'&interval=15m')+'&limit='+per+'&startTime='+t+'&endTime='+(stop-1)
    out.push([f,()=>get(api+u,f,b=>{const list=JSON.parse(b);check(Array.isArray(list)&&list.length>0,'empty REST page')})])
   }
  }
 }
 if(!out.length&&+tailEnd===+end&&['live','tailbars','tailoi'].includes(task))return []
 check(out.length,'no tasks for '+task)
 return out
}
async function run(mode){
 const jobs=tasklist(mode),startTime=Date.now();let done=0,errors=0
 const workers=+(process.env.WORKERS||6)
 check(Number.isInteger(workers)&&workers>0&&workers<=8,'WORKERS must be 1 to 8')
 await Promise.all(Array.from({length:workers},async()=>{
   for(;;){
    const job=jobs.shift();if(!job)return
    try{await job[1]()}catch(e){errors++;console.error(job[0],String(e))}
    if(++done%10===0||jobs.length===0)console.log(mode,done,'errors',errors,'remaining',jobs.length,'elapsed',(Date.now()-startTime)/1000)
   }
 }))
 if(errors)process.exitCode=1
}
fs.mkdirSync(root,{recursive:true})
;(async()=>{for(const k of mode==='all'?['candles','verify','tailbars','tailoi','oi']:[mode])await run(k)})()
