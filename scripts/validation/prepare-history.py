"""Validate USD-M archive data and write Node-readable, ascending, UTC series.

    node fetch-history.cjs all <cache>
    python3 prepare-history.py --cache <cache> --output <out> --require-archives

OI is kept only for exact quarter-hour timestamps. Absent, zero, or
conflicting observations are excluded rather than forward-filled.
"""
from __future__ import annotations
import argparse, csv, hashlib, io, json, math, os
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path
from zipfile import ZipFile

STEP = 900000
DAY = 86400000
UTC = timezone.utc


def parse_date(text):
    return int(datetime.fromisoformat(text).replace(tzinfo=UTC).timestamp()) * 1000


def label(t):
    return datetime.fromtimestamp(t // 1000, UTC).isoformat()


def require(value, msg):
    if not value:
        raise ValueError(msg)


def csv_records(path):
    with ZipFile(path) as z:
        entry, = z.infolist()
        require(entry.filename == path.stem + '.csv' and entry.file_size < 5000000, path)
        with z.open(entry) as h:
            for record in csv.reader(io.TextIOWrapper(h, encoding='utf-8-sig')):
                if record and record[0] not in ('open_time', 'create_time'):
                    yield record


def candle(row):
    ts = int(row[0])
    op,hi,lo,cl,volume,buy = map(float, (row[1],row[2],row[3],row[4],row[5],row[9]))
    require(ts % STEP == 0 and int(row[6]) == ts + STEP - 1, row)
    require(0 < lo <= min(op,cl) <= max(op,cl) <= hi < math.inf, row)
    require(0 <= buy <= volume < math.inf, row)
    return [ts,op,hi,lo,cl,volume,buy]


def encoded(value):
    return json.dumps(value, separators=(',', ':'), allow_nan=False).encode()


def write_json(file, value):
    payload = encoded(value)
    tmp = file.with_suffix('.tmp.'+str(os.getpid()))
    tmp.write_bytes(payload)
    tmp.replace(file)
    return hashlib.sha256(payload).hexdigest()


def serialize(args,symbol):
    cache,out=args.cache,args.output
    start,end=parse_date(args.start),parse_date(args.end)
    require(start < end and not start % DAY and not end % DAY, 'Expected UTC day boundaries')
    bars,oi={},{}
    stats=Counter()
    manifest={}
    absent=[label(t)[:10] for t in range(start,end,DAY)
            if not (cache/(symbol+'-metrics-'+label(t)[:10]+'.zip')).is_file()]
    if args.require_archives:
        unexpected=[day for day in absent if not (symbol=='ETHUSDT' and day.startswith('2021-11'))]
        require(not unexpected, symbol+' missing OI archives: '+', '.join(unexpected[:8]))
    for p in sorted(cache.glob(symbol+'-*')):
        if p.suffix not in ('.json','.zip'):
            continue
        digest=hashlib.sha256(p.read_bytes()).hexdigest()
        manifest[p.name]=digest
        if '-15m-' in p.name:
            check=Path(str(p)+'.sha256')
            if check.exists():
                require(check.read_text().strip().split()[0] == digest, 'SHA-256 mismatch '+p.name)
                stats['verified_price_months']+=1
            elif not args.allow_pending:
                raise ValueError('Missing checksum for '+p.name)
        if '-15m-' in p.name or '-bars-' in p.name:
            records=csv_records(p) if p.suffix=='.zip' else json.loads(p.read_bytes())
            for raw in records:
                row=candle(raw)
                t=row[0]
                if start<=t<end:
                    require(t not in bars or bars[t]==row,'conflict '+label(t))
                    bars[t]=row
            continue
        if '-metrics-' in p.name:
            records=((parse_date(r[0]),r[1],r[2]) for r in csv_records(p))
            stats['oi_archives']+=1
        elif '-oi-' in p.name:
            records=((r['timestamp'],r['symbol'],r['sumOpenInterest']) for r in json.loads(p.read_bytes()))
        else:
            continue
        for t,s,raw in records:
            require(s==symbol,p.name)
            if t % STEP or not start<=t<end:
                continue
            value = float(raw) if raw else None
            if value is None or not math.isfinite(value) or value<=0:
                stats['oi_invalid']+=1
                continue
            if t in oi:
                if oi[t]!=value:
                    stats['oi_conflicting']+=1
                    value=None
                else:
                    stats['oi_confirmed_duplicate']+=1
            oi[t]=value
    missing=[t for t in range(start,end,STEP) if t not in bars]
    require(not missing,'Missing candles '+str(len(missing))+' at '+', '.join(map(label,missing[:10])))
    series=list(map(bars.get, range(start,end,STEP)))
    snapshots=[[t,oi[t]] for t in sorted(oi) if oi[t] is not None]
    coverage={}
    for t in range(start,end,STEP):
        bucket=coverage.setdefault(label(t)[:7],dict(bars=0,snapshots=0,pairs=0))
        bucket['bars']+=1
        if oi.get(t) is not None:
            bucket['snapshots']+=1
            if oi.get(t-3600000) is not None:
                bucket['pairs']+=1
    file=out/(symbol+'.json')
    data=dict(bars=series,oi=snapshots)
    digest=write_json(file,data)
    quality=dict(sha256=digest,barsSha256=hashlib.sha256(encoded(series)).hexdigest(),
        oiSha256=hashlib.sha256(encoded(snapshots)).hexdigest(),
        symbol=symbol,start=label(start),endExclusive=label(end),
        bars=len(series),oi=len(snapshots),hourlyPairs=sum(q['pairs'] for q in coverage.values()),
        missingOiArchives=absent,missingOi=len(series)-len(snapshots),
        counts=dict(stats),coverage=coverage)
    print(symbol,str(len(series))+' bars',str(len(snapshots))+' oi',quality['hourlyPairs'],'pairs',stats,digest,flush=True)
    write_json(out/(symbol+'.sources.json'),manifest)
    write_json(out/(symbol+'.audit.json'),quality)


def main():
    a=argparse.ArgumentParser()
    a.add_argument('--cache',type=Path,default=Path('cache'))
    a.add_argument('--output',type=Path,default=Path('.'))
    a.add_argument('--start',default='2021-11-01')
    a.add_argument('--end',default='2026-12-30')
    a.add_argument('--allow-pending',action='store_true',help='Permit kline ZIP files awaiting official checksum.')
    a.add_argument('--require-archives',action='store_true',help='Require OI archives except unavailable ETHUSDT Nov 2021.')
    args=a.parse_args()
    args.output.mkdir(parents=True,exist_ok=True)
    for symbol in ['BTCUSDT','ETHUSDT']:
        serialize(args,symbol)


if __name__=='__main__':
    main()
