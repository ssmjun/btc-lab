"""Recreate the earlier BTCUSDT USD-M 5m transfer sample.

    python3 -B scripts/earlier_data.py --output ../prior-bars.json

The first week (2019-12-25 through 2019-12-31 UTC) is warm-up only.
The evaluation interval is [2020-01-01, 2023-01-01) UTC. Funding starts
at the first evaluation timestamp. No missing candle is interpolated.
"""
import argparse
import csv
import gzip
import io
import json
import math
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from tempfile import NamedTemporaryFile, TemporaryDirectory
from zipfile import ZipFile

from intraday_data import (
    DAY, LIMIT, MONTHLY, REFERENCE, REST, STEP, archive, candle, require, rest,
)

START = 1_577_836_800_000
WARMUP = START - 7 * DAY
END = 1_672_531_200_000
SAMPLES = (START, 1_609_459_200_000, 1_640_995_200_000)
MONTHS = [f'{year}-{month:02}' for year in range(2020, 2023) for month in range(1, 13)]
# Confirmed against both 5m sources. Their summed BTC volume and taker buys
# differ from the separate 4h feed. Keep the 5m data and still enforce OHLC.
VOLUME_DIFFERENCES = {1_656_000_000_000, 1_656_921_600_000, 1_657_944_000_000}


def unpack(path):
    """Early exchange archives omit the column header."""
    name = path.with_suffix('.csv').name
    with ZipFile(path) as z:
        require(z.namelist() == [name] and z.getinfo(name).file_size <= 3_000_000,
                f'Unexpected ZIP contents for {path.name}')
        with z.open(name) as f:
            for n, raw in enumerate(csv.reader(io.TextIOWrapper(f, encoding='utf-8-sig', newline=''))):
                if not n and raw[0] == 'open_time':
                    require(raw[9] == 'taker_buy_volume', f'Invalid schema for {path.name}')
                    continue
                yield candle(raw)


def matches(rows, ref, count):
    start = (ref[0] - WARMUP) // STEP
    batch = rows[start:start + count]
    require(len(batch) == count and batch[0][0] == ref[0], 'Unaligned reference')
    return [batch[0][0], batch[0][1], max(b[2] for b in batch),
            min(b[3] for b in batch), batch[-1][4],
            round(math.fsum(r[5] for r in batch), 8),
            round(math.fsum(r[6] for r in batch), 8)] == ref


def collect(cache):
    cache.mkdir(parents=True, exist_ok=True)
    source = json.loads(gzip.decompress(REFERENCE.read_bytes()))
    rows = []
    with ThreadPoolExecutor(max_workers=5) as pool:
        paths = pool.map(lambda month: archive(cache, month), MONTHS)
        for start in range(WARMUP, START, STEP * LIMIT):
            rows.extend(rest(cache, '5m', start, min(start + STEP * LIMIT, START)))
        for path in paths:
            rows.extend(unpack(path))
    for i, r in enumerate(rows):
        t = WARMUP + i * STEP
        require(r[0] == t, f'Gap, duplicate or unordered row: expected {t}, found {r[0]}')
    require(len(rows) == (END - WARMUP) // STEP, 'Incomplete 5m series')
    reference = [r for r in source['rows'] if START <= r[0] < END]
    require(len(reference) == (END - START) // (48 * STEP), 'Incomplete 4h reference')
    refreshed, revised, conflicts = [], [], []
    for r in reference:
        t = r[0]
        first = (t - WARMUP) // STEP
        batch = rows[first:first + 48]
        if matches(rows, r, 48) and all(b[5] > 0 for b in batch):
            continue
        direct = list(rest(cache, '5m', t, t + 48 * STEP))
        revised.extend(b[0] for b, old in zip(direct, batch) if b != old)
        rows[first:first + 48] = direct
        refreshed.append(t)
        if not matches(rows, r, 48):
            require(t in VOLUME_DIFFERENCES and direct == batch and
                    [direct[0][1], max(b[2] for b in direct), min(b[3] for b in direct),
                     direct[-1][4]] == r[1:5], f'Unreviewed 4h discrepancy: {t}')
            conflicts.append(t)
    with ThreadPoolExecutor(max_workers=4) as pool:
        jobs = [(tf, n, pool.submit(list, rest(cache, tf, day, day + DAY)))
                for tf, n in [('15m', 3), ('1h', 12)] for day in SAMPLES]
        for tf, count, future in jobs:
            for ref in future.result():
                require(matches(rows, ref, count), f'{tf} sample mismatch at {ref[0]}')

    require(len(source['funding']) == len(source['fundingRawTimes']), 'Funding record mismatch')
    pairs = [(event, raw) for event, raw in zip(source['funding'], source['fundingRawTimes'])
             if START <= event[0] < END]
    ticks = range(START, END, 8 * 3_600_000)
    require(len(pairs) == len(ticks), 'Incomplete funding history')
    for t, ((slot, rate, mark), raw) in zip(ticks, pairs):
        require(slot == t and 0 <= raw - t < 1000 and abs(rate) < 1
                and mark > 0 and math.isfinite(mark), f'Invalid funding at {t}')
    proxy = [t for t in source['markFallbackTimes'] if START <= t < END]
    require(len(set(proxy)) == len(proxy) and set(proxy).issubset(ticks), 'Incorrect proxy timestamps')
    return dict(market='perp', tf='5m', step=STEP, asof=END, evaluationStart=START, rows=rows,
                funding=[r for r, _ in pairs], fundingRawTimes=[t for _, t in pairs],
                markFallbackTimes=proxy, markFallbackCount=len(proxy),
                refreshedWindows=refreshed, revisedRows=revised, conflicts4h=conflicts,
                zeroVolumeTimes=[r[0] for r in rows if r[5] == 0],
                sources=dict(archive=MONTHLY, archiveStart=START, archiveEnd=END,
                             rows=REST + '&interval=5m', funding=source['sources']['funding'],
                             mark=source['sources']['mark'], reference='research/btc4h.json.gz',
                             comparisonDaysUTC=SAMPLES), errors=[])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', '-o', type=Path, required=True)
    parser.add_argument('--cache', type=Path, help='Optional directory for exchange data')
    args = parser.parse_args()
    with TemporaryDirectory() as tmp:
        result = collect(args.cache or Path(tmp))
    with NamedTemporaryFile('w', dir=args.output.parent, delete=False, encoding='utf-8') as handle:
        json.dump(result, handle, allow_nan=False, separators=(',', ':'))
    Path(handle.name).replace(args.output)
    print(f"{len(result['rows'])} candles including warm-up, "
          f"{len(result['funding'])} settlements, {result['markFallbackCount']} proxy marks. "
          f"{len(result['revisedRows'])} revisions. Zero-volume timestamps {result['zeroVolumeTimes']}.",
          file=sys.stderr)


if __name__ == '__main__':
    main()
