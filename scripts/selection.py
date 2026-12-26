"""Run selection strictly on 2023–25. No use of 2026 or earlier market outcomes."""
import sys
from pathlib import Path
from itertools import product, groupby
import csv

import numpy as np

import short_screen as short
import funding_screen as event
import pattern_screen as pattern
from funding_screen import FRAMES, START, CUT, END, analyze


def timing(rows, sessions):
    """Isolate the first or last four hours, or the next 8h after settlement."""
    cash = pattern.accrual(rows, sessions)
    k = np.searchsorted(rows[:,0], sessions[:,0])
    k = k[(k>=288) & (rows[k,0]>=START)]
    for tf, side, pair, trend, lag in product(FRAMES, (1,-1), (0,1), (0,8,24), (0,4,8)):
        delay = FRAMES[tf]
        limit = event.THRESHOLDS_BP[pair][0 if side>0 else 1]/10000
        rates = sessions[np.searchsorted(sessions[:,0],rows[k,0]),1]
        hit = side*(rates-limit)<0
        if trend:
            hit &= side*(rows[k-1,4]-rows[k-trend*12,1]) > 0
        window = 8 if lag==8 else 4
        dev, val = [analyze(list(pattern.trades(rows,cash,k[hit]+lag*12+delay,side,
                                                 window-delay/12,a,b)))
                    for a,b in [(START,CUT),(CUT,END)]]
        yield pattern.score([side,pair,trend,lag,window],tf,dev,val)


def run(path):
    results = []
    for mod, family in [(event,'funding'),(short,'bear')]:
        rows, events = mod.prepare(path)
        for tf, delay in FRAMES.items():
            pool = mod.evaluate(rows,events,delay if mod is event else tf)
            for r in pool['trials']:
                results.append(dict(**r, tf=tf, family=family))
    for r in pattern.screen(path):
        results.append(dict(**r, family=r['p'][0]))
    for r in timing(*pattern.prepare(path)):
        results.append(dict(**r,family='timing'))
    return results


def compact(r):
    return dict(family=r['family'],tf=r['tf'],params='|'.join(map(str,r['p'])),
                dev_pass=int(r['eligible']),pass_both=int(r['confirmed']),score=round(r['rank'],6),
                **{g+'_'+k:round(r[g][k],6) for g in ['train','val']
                   for k in ['n','long','short','profit','net','stress','less','dd','cash','year23','year24']
                   if g=='train' or not k.startswith('year')})


if __name__=='__main__':
    results = run(Path(sys.argv[1]))
    path = Path(__file__).resolve().parents[1]/'research'
    with (path/'screen.csv').open('w', newline='') as f:
        writer=csv.DictWriter(f,list(compact(results[0])),lineterminator='\n')
        writer.writeheader()
        writer.writerows(map(compact,results))
    for family, grp in groupby(sorted(results,key=lambda r:r['family']),key=lambda r:r['family']):
        group=list(grp)
        print(family,len(group),sum(r['eligible'] for r in group),sum(r['confirmed'] for r in group))
        if family=='timing':
            for r in group:
                if r['confirmed']:
                    print(r['tf'],r['p'],r['rank'],r['train']['net'],r['val']['net'])
