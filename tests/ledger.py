"""Independent event ledger. Signals at UTC close, funding before opening trades."""
import json
import datetime as dt
import subprocess
from pathlib import Path
from decimal import Decimal as D, getcontext
getcontext().prec=42
import gzip
p=Path(__file__).resolve().parents[1]/'research'/'btc4h.json.gz'
source=json.loads(gzip.decompress(p.read_bytes()),parse_float=D)
a=source['rows']
step=source['step']
fund={t:D(r)*D(m) for t,r,m in source['funding']}
assert len(fund)==len(source['funding']) and all(t%28800000==0 for t in fund)
zero=D('0')
def time(d):return int(dt.datetime.fromisoformat(d+'T00:00:00+00:00').timestamp()*1000)
def utc(t):return dt.datetime.fromtimestamp(t//1000,tz=dt.timezone.utc)
def candidate(k):
    # Use strictly older bars to form the signal for the open at index k.
    prev=a[k-1]
    if prev[4] <= max(x[2] for x in a[k-61:k-1]):return None
    if sum(x[4] for x in a[k-240:k]) >= prev[4]*240:return None
    if sum(x[4] for x in a[k-246:k-240]) >= sum(x[4] for x in a[k-6:k]):return None
    if sum(2*x[6]-x[5] for x in a[k-3:k])<=0:return None
    width=3*sum(max(a[j][2]-a[j][3],abs(a[j][2]-a[j-1][4]),abs(a[j][3]-a[j-1][4])) for j in range(k-20,k))/D(20)
    return width or None

def run(start,end):
    trades=[]
    equity=peak=D(1)
    mdd=zero
    before=stress=D(1)
    qty=zero
    intrabar=zero
    for k,(t,o,h,l,c,v,buy) in enumerate(a):
        if t<start or t>=end:continue
        # Settle once on the previous tick's position, before any fresh entry.
        if qty and t in fund:
            accrual-=qty*fund[t]
            nfund+=1
        if not qty:
            width=candidate(k)
            if width is None:continue
            assert k>=248
            entry=t
            reference=o
            qty=min(equity/o,equity*D('0.01')/width)
            initial=stop=reference-width
            nfund=0
            accrual=zero
            fee=qty*o*D('0.0007')
        ending=utc(t+step)
        exiting=False
        if o<=stop:price,reason=o,'gap'
        elif l<=stop:price,reason=stop,'stop'
        elif ending.month in (1,4,7,10) and ending.day==1 and ending.hour==0:price,reason=c,'quarter'
        elif t+step==end:price,reason=c,'end'
        else:
            # Current low only affects tomorrow's stop.
            stop=max(stop,min(x[3] for x in a[k-29:k+1]))
            continue
        pnl=(price-reference)*qty
        fee+=qty*price*D('0.0007')
        g=100*pnl/equity;cost=100*fee/equity;f=100*accrual/equity;net=g-cost+f
        trades.append(dict(entryTime=entry,exitBar=t,entry=reference,exit=price,gross=g,cost=cost,
                           net=net,fundingPct=f,fundingCount=nfund,reason=reason,
                           stop=stop,initialStop=initial,size=reference*qty/equity))
        before*=1+(g-cost)/100;stress*=1+(net-cost)/100
        equity+=pnl-fee+accrual
        peak=max(peak,equity)
        mdd=min(mdd,100*(equity/peak-1))
        qty=zero
    assert qty==0
    return trades,dict(count=len(trades),returnPct=100*(equity-1),drawdown=mdd,stressed=100*(stress-1),
                       fundingCount=sum(x['fundingCount'] for x in trades),fundingPct=sum(x['fundingPct'] for x in trades),
                       beforeFunding=100*(before-1),win=100*D(sum(x['net']>0 for x in trades))/len(trades) if trades else None)
ref=json.loads(subprocess.check_output(['node','-e',"""
const x=JSON.parse(require('zlib').gunzipSync(require('fs').readFileSync('./research/btc4h.json.gz'))), R=require('./scripts/research.cjs')
let rows={};for (const k of ['full','validation','holdout','development','recent']){
 let ts=R.trial(x,60,R.periods[k],1);rows[k]={stats:R.stats(ts),trades:ts}}
console.log(JSON.stringify(rows))
"""],cwd=p.parents[1]),parse_float=D)
results={}
for key,left,right in (('full','2020-07-01',None),('validation','2024-01-01','2025-01-01'),('holdout','2025-01-01','2026-11-01'),
                      ('development','2020-07-01','2024-01-01'),('recent','2026-11-01',None)):
    trades,s=run(time(left),time(right) if right else a[-1][0]+step)
    original=ref[key];maxerr=0
    assert len(trades)==len(original['trades']),(key,len(trades),len(original['trades']))
    assert original['stats']['fundingMissing']==0
    for i,(py,js) in enumerate(zip(trades,original['trades'])):
        for k,v in py.items():
            if isinstance(v,str) or isinstance(v,int):assert js[k]==v,(i,k,v,js[k])
            else:
                err=abs(v-js[k]);assert err<D('1e-8'),(i,k,v,js[k])
                if k in ('gross','cost','fundingPct','net'):maxerr=max(maxerr,err)
    for k,v in s.items():assert (v is None and original['stats'][k] is None) or abs(v-original['stats'][k])<D('0.00000051'),(key,k,v,original['stats'][k])
    print(key,{k:round(float(v),8) if v is not None else None for k,v in s.items()},'max per-trade pp error',float(maxerr))
    print('exit reasons',original['stats']['reason'])
    results[key]=trades
