"""Run the frozen funding study. Cohorts are assigned by entry, in UTC.
Example: python3 -B scripts/event_report.py ../prior-bars.json ../intraday-data.json
"""
import csv
import json
import sys
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

from funding_screen import THRESHOLDS_BP, FRAMES, FEE, SLIP, START, CUT, END, STEP, SLOT, compound
from pattern_screen import accrual

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT/'research'
FIRST = 1577836800000
ASOF = 1798214400000
PHASES = dict(early=(FIRST,START),dev=(START,CUT),validation=(CUT,END),
              test=(END,ASOF),recent=(START,ASOF),full=(FIRST,ASOF))
CONFIG = json.loads((OUT/'selection.json').read_text())


def inputs(a,b):
    bars,events,proxies = [],[],set()
    for fn, start, stop in [(a,FIRST,START),(b,START,ASOF)]:
        data=json.loads(Path(fn).read_text())
        assert data['market']=='perp' and data['tf']=='5m' and not data['errors']
        assert data['asof']==stop
        if bars:
            assert bars[-2016:]==data['rows'][:2016]
        bars.extend(x for x in data.pop('rows') if (start==FIRST or x[0]>=start))
        events.extend([*x,t] for x,t in zip(data['funding'],data['fundingRawTimes'],strict=True) if x[0]>=start)
        proxies.update(t for t in data['markFallbackTimes'] if t>=start)
    a,f=np.asarray(bars),np.asarray(events)
    assert np.array_equal(a[:,0],np.arange(FIRST-7*86400000,ASOF,STEP))
    assert np.array_equal(f[:,0],np.arange(FIRST,ASOF,STEP*SLOT))
    assert np.all(np.isfinite(a)) and np.all(np.isfinite(f)) and np.all(a[:,1:5]>0) and np.all(f[:,2]>0)
    assert np.all((f[:,3]>=f[:,0]) & (f[:,3]<f[:,0]+STEP))
    return a,f,proxies,accrual(a,f)


def replay(source, p, delay, threshold=None):
    bars,events,proxy,cash=source
    pair,mode,gate,horizon=p
    low,high=THRESHOLDS_BP[pair]
    if threshold is not None:
        low=threshold
    last=-1
    for i,(t,rate,_,published) in enumerate(events):
        d=1 if rate<low/10000 else -1 if rate>high/10000 and mode=='both' else 0
        if not d:
            continue
        k=int((t-bars[0,0])/STEP)
        e=k+delay
        if e<=last or e>=len(bars) or bars[e,5]<=0 or published>=bars[e,0]:
            continue
        if gate=='follow' and d*(bars[k-1,4]-bars[k-SLOT,1])<=0:
            continue
        j=k+horizon*SLOT
        while j<len(bars) and bars[j,5]<=0:
            j+=1
        active=j>=len(bars)
        j=min(j,len(bars))
        last=j
        a=bars[e,1]
        b=bars[-1,4] if active else bars[j,1]
        stop=ASOF if active else bars[j,0]
        stamp=int(bars[e,0])
        prices=bars[e:j,4]
        funded=cash[e:j]-cash[e]
        if not active:
            prices=np.r_[prices,b]
            funded=np.r_[funded,cash[j]-cash[e]]
        path=d*(prices/a-1)-d*funded/a-(FEE+SLIP)*(1+prices/a)
        gross=d*(b/a-1)
        fee,slip=FEE*(1+b/a), SLIP*(1+b/a)
        carry=-d*funded[-1]/a
        net=gross-fee-slip+carry
        assert abs(net-path[-1])<1e-12
        held=events[i+1:i+1+(int(stop-t)//(SLOT*STEP)),0]
        yield dict(entry_ms=stamp,exit_ms=int(stop),entry=a,exit=b,
                   side='long' if d==1 else 'short',gross=gross,fee=fee,slip=slip,
                   funding=carry,net=net,status='open' if active else 'closed',path=path,
                   payments=len(held),proxies=sum(x in proxy for x in held))


def stats(trades,a,b,weight=1):
    use=[r for r in trades if a<=r['entry_ms']<b]
    values=lambda key: np.array([x[key] for x in use]) * (weight if key in {'net','fee','slip','funding','gross'} else 1)
    net=values('net')
    cost=values('fee')+values('slip')
    path=[1.]
    for row in use:
        path.extend(path[-1]*(1+row['path']*weight))
    dd=100*(np.min(path/np.maximum.accumulate(path))-1)
    return dict(n=len(use),net=compound(net),stress=compound(net-cost),triple=compound(net-2*cost),
                less=compound(np.sort(net)[:-1]),lessTwo=compound(np.sort(net)[:-2]),
                joint=compound(np.delete(net-cost,net.argmax())) if len(use) else 0,
                win=100*float(np.mean(net>0)) if len(use) else 0,dd=float(dd),
                gross=compound(values('gross')),noFunding=compound(net-values('funding')),
                fundingPp=float(100*values('funding').sum()),feePp=float(100*values('fee').sum()),
                slipPp=float(100*values('slip').sum()),payments=int(values('payments').sum()),
                proxies=int(values('proxies').sum()),open=int(sum(x['status']=='open' for x in use)),
                exposure=float(100*(values('exit_ms')-values('entry_ms')).sum()/(b-a)),
                worst=float(100*net.min(initial=0)),short=sum(r['side']=='short' for r in use))


def month_check(trades):
    # Descriptive uncertainty only, NOT corrected for rule search.
    months=np.zeros(84)
    for r in trades:
        t=datetime.fromtimestamp(r['entry_ms']/1000,timezone.utc)
        months[(t.year-2020)*12+t.month-1]+=np.log1p(r['net'])
    rng=np.random.default_rng(617)
    blocks=rng.choice(months,(10000,len(months)),replace=True)
    return (100*np.expm1(np.quantile(blocks.mean(axis=1)*12,[.025,.975]))).tolist()


def save(trades):
    cols=['strategy','tf','side','entry_ms','exit_ms','entry','exit','gross_pct','fee_pct','slip_pct','funding_pct','net_pct','status']
    with (OUT/'event-trades.csv').open('w',newline='') as f:
        writer=csv.writer(f,lineterminator='\n')
        writer.writerow(cols)
        for name,tf,rows in trades:
            for row in rows:
                writer.writerow([name,tf,row['side'],row['entry_ms'],row['exit_ms'],row['entry'],row['exit'],
                                 *[format(row[x]*100,'.10f') for x in ('gross','fee','slip','funding','net')],row['status']])


def tidy(d):
    if isinstance(d,dict):
        return {k:tidy(v) for k,v in d.items()}
    if isinstance(d,list):
        return [tidy(x) for x in d]
    return round(d,5) if isinstance(d,float) else d


def report(source):
    with (OUT/'screen.csv').open() as f:
        grid=list(csv.DictReader(f))
    assert len(grid)==CONFIG['tested']
    passed=[r for r in grid if r['pass_both']=='1']
    chosen=CONFIG['parameters'][CONFIG['primary']]
    for tf in FRAMES:
        winner=max((r for r in passed if r['tf']==tf),key=lambda r:float(r['score']))
        assert winner['params']=='|'.join(map(str,chosen))
    report=dict(asof=ASOF,fee=FEE,slip=SLIP,tested=len(grid),passed=len(passed),
                candles=(ASOF-FIRST)//STEP,events=len(source[1]),proxies=len(source[2]),frames={})
    ledger=[]
    for label,p in CONFIG['parameters'].items():
        report['frames'][label]={}
        for tf in CONFIG['frames'].get(label,FRAMES):
            trades=list(replay(source,p,FRAMES[tf]))
            ledger.append((label,tf,trades))
            s={key:stats(trades,*bounds) for key,bounds in PHASES.items()}
            if label=='settlement':
                s['size']={}
                for w in [.25,.5]:
                    s['size'][str(w)]={phase:{k:v for k,v in stats(trades,*bounds,w).items()
                                               if k in ['net','dd','stress','lessTwo','joint']}
                                      for phase,bounds in PHASES.items()}
                s['years']=[stats(trades,*[int(datetime(year+i,1,1,tzinfo=timezone.utc).timestamp())*1000
                                          for i in [0,1]])['net'] for year in range(2020,2027)]
                s['bootstrap']=month_check(trades)
                s['sensitivity']={}
                sensitivity=CONFIG['sensitivity_primary_only']
                for key,shift,th in [('extra',sensitivity['delay_extra_bars'],None)]+[
                    (str(x),0,x) for x in sensitivity['lower_threshold_bp']]:
                    other=list(replay(source,p,FRAMES[tf]*(1+shift),th))
                    s['sensitivity'][key]={k:stats(other,*PHASES[k])['net'] for k in ['test','early','full']}
                rule=CONFIG['monitor_gate_primary_each_test_and_historical_check']
                s['passed']=all(s[k]['n']>=rule['n_min'] and all(s[k][c]>0 for c in rule['positive'])
                                for k in ['test','early'])
            report['frames'][label][tf]=s
            print(label,tf,*[f"{k} {s[k]['n']} {s[k]['net']:.2f}% / {s[k]['stress']:.2f}%"
                              for k in ['early','test','recent','full']])
    save(ledger)
    data=json.dumps(tidy(report),separators=(',',':'),allow_nan=False)
    (ROOT/'event-report.js').write_text("'use strict';\nconst EventReport="+data+
        ";\nif(typeof module!=='undefined')module.exports=EventReport;\n")
    return report


if __name__=='__main__':
    report(inputs(*sys.argv[1:]))
