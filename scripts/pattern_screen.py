"""Fixed UTC, 5m underlying bars. Emit potential entry-open indices on completed bars.
No 2026 or 2020–22 outcomes in this screen. See research/EVENTS.md.
"""
import sys
from pathlib import Path
import json
from itertools import product

import numpy as np
import pandas as pd

from funding_screen import FRAMES, FEE, SLIP, STEP, START, CUT, END, analyze


def patterns(rows, size, funding):
    # All rolling windows are causal. A bar at t can first be used at t+size.
    bars = rows[:len(rows)//size*size].reshape(-1, size, rows.shape[1])
    clock = pd.to_datetime(bars[:, 0, 0], unit='ms', utc=True)
    o, h, l, c, v = [pd.Series(x) for x in (bars[:, 0, 1], bars[:, :, 2].max(1),
                                           bars[:, :, 3].min(1), bars[:, -1, 4], bars[:, :, 5].sum(1))]
    ma = c.rolling(20).mean()
    std = c.rolling(20).std(ddof=0)
    width = std / ma
    rv = v / v.shift().rolling(20).mean().replace(0, np.nan)
    atr = (np.maximum(h, c.shift()) - np.minimum(l, c.shift())).rolling(20).mean().shift()
    days = clock.floor('D')
    vwap = ((h+l+c)*v).groupby(days).cumsum() / (3*v.groupby(days).cumsum()).replace(0, np.nan)
    # Weekdays; BTC trades even on NYSE holidays. End of opening window is
    # 09:45 for fast frames, 10:00 ET for the first aligned hourly close.
    local = pd.to_datetime(rows[:, 0], unit='ms', utc=True).tz_convert('America/New_York')
    ny = pd.Series(clock.tz_convert('America/New_York').normalize())
    mins = pd.Series(clock.tz_convert('America/New_York').hour * 60 + clock.minute + size*5)
    nr = 3 if size < 12 else 6
    opening = np.nonzero((local.hour == 9) & (local.minute == 30) & (local.weekday < 5))[0]
    opening = opening[opening + nr <= len(rows)]
    bounds = np.stack([rows[j:j+nr, 2:4] for j in opening])
    dates = local[opening].normalize()
    window = (mins > 570+nr*5) & (mins <= 780)
    # Available rates only. No prediction of the funding at the next settlement.
    last = np.searchsorted(funding[:, 3], bars[:, -1, 0] + STEP, side='left') - 1
    rate = pd.Series(np.where(last >= 0, funding[last, 1], np.nan))
    for d in (1, -1):
        ceiling = (h if d == 1 else -l).shift().rolling(24).max()
        floor = (l if d == 1 else -h).shift().rolling(24).min()
        band = d*ma + 2*std
        bound = ny.map(pd.Series((d*bounds[:, :, 0 if d == 1 else 1]).max(1), index=dates))
        breach = window & (d*c > bound)
        first = breach & (breach.groupby(ny).cumsum() == 1)
        for level in (0, 1):
            def emit(name, mask):
                return (name, d, level), (np.flatnonzero(mask.fillna(False)) + 1) * size
            yield emit('opening', first & (d*(c-vwap)>0) & (rv >= (1, 1.8)[level]))
            tight = width.shift() < width.shift().rolling(96).quantile((.4, .2)[level])
            yield emit('squeeze', tight & (d*c > band) & (d*(c-vwap)>0) & (rv >= 1.5))
            yield emit('sweep', ((l if d == 1 else -h) < floor-(.5, 1.5)[level]*atr)
                       & (d*c > floor) & (d*(c-o)>0) & (rv >= 2))
            outside = d*(ma.shift()-c.shift()) > np.maximum(2*std.shift(), (2, 3)[level]*atr.shift())
            yield emit('flush', outside & (rv.shift() >= 2) & (d*(ma-c) < 2*std) & (d*(c-o)>0))
            dist = d*(vwap-c)/atr
            yield emit('vwap', (dist.shift() >= (3, 5)[level]) & (dist < (3, 5)[level])
                       & (d*(c-o)>0) & (days == pd.Series(days).shift()))
            # 4h impulse, then a directional or counter-directional high-volume close
            move = c/c.shift(48//size)-1
            yield emit('impulse', (d*move > (.015, .03)[level]) & (d*c>ceiling) & (rv>=2))
            yield emit('recoil', (-d*move.shift() > (.02, .04)[level]) & (rv.shift()>=1.5)
                       & (d*(c-o)>0) & (d*(c-c.shift())>0))
            yield emit('crowd', (d*rate < (0 if d == 1 else -.0001)) & (d*c > ceiling)
                       & (rv >= (1, 2)[level]) & (d*(c-vwap)>0))


def trades(rows, cash, signals, side, hold, start, end):
    first, limit = np.searchsorted(rows[:, 0], [start, end])
    last = -1
    for k in signals:
        j = int(k + 12*hold)
        if k <= last or k < first or j >= limit or not rows[k, 5]:
            continue
        while j < limit and not rows[j, 5]:
            j += 1
        if j >= limit:
            continue
        a, b = rows[k, 1], rows[j, 1]
        gross = side*(b/a-1)
        cost = (FEE+SLIP)*(1+b/a)
        carry = -side*(cash[j]-cash[k])/a
        yield (rows[k, 0], rows[j, 0], side, a, b, gross, cost, carry, gross-cost+carry)
        last = j


def accrual(rows, funding):
    arr = np.zeros(len(rows))
    idx = np.searchsorted(rows[:, 0], funding[:, 0])
    assert np.array_equal(rows[idx, 0], funding[:, 0])
    arr[idx] = funding[:, 1]*funding[:, 2]
    return arr.cumsum()


def score(p, tf, dev, val):
    ok = dev['n']>=45 and min(dev['year23'], dev['year24'], dev['stress'], dev['less'])>0
    passed = ok and val['n']>=15 and min(val['stress'], val['less'])>0
    rank = dev['stress']/max(1, -dev['dd'])*min(dev['n']/90, 1)
    return dict(tf=tf, p=p, train=dev, val=val, rank=rank, eligible=ok, confirmed=passed)


def prepare(path):
    data = json.loads(Path(path).read_text())
    rows = np.array([x for x in data['rows'] if x[0]<END])
    events = np.array([[*x,t] for x,t in zip(data['funding'], data['fundingRawTimes'],strict=True) if x[0]<END])
    assert rows[-1,0]==END-STEP and np.all(np.diff(rows[:,0])==STEP)
    assert np.all(np.diff(events[:,0])==96*STEP) and np.all(np.abs(events[:,3]-events[:,0])<STEP)
    return rows, events


def screen(path):
    rows, events = prepare(path)
    cash = accrual(rows, events)
    results = []
    for tf, size in FRAMES.items():
        for p, signals in patterns(rows, size, events):
            for hold in (2, 6, 12):
                dev, val = [analyze(list(trades(rows, cash, signals, p[1], hold, a, b)))
                            for a, b in [(START, CUT), (CUT, END)]]
                results.append(score([*p,hold], tf, dev, val))
    return results


if __name__ == '__main__':
    results = screen(sys.argv[1])
    Path(sys.argv[2]).write_text(json.dumps(results, allow_nan=False))
    for tf, d in product(FRAMES, (1, -1)):
        pool = [r for r in results if r['tf']==tf and r['p'][1]==d]
        print(tf, d, 'all/dev/confirmed', len(pool), sum(t['eligible'] for t in pool),
              sum(t['confirmed'] for t in pool))
        for row in sorted(pool, key=lambda r:(r['confirmed'],r['eligible'],r['rank']), reverse=True)[:2]:
            print(row['p'],[(row[p]['n'],round(row[p]['net'],2),round(row[p]['stress'],2)) for p in ['train','val']])
