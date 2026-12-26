"""Rebuild the BTCUSDT USD-M 5m intraday backtest snapshot, Python 3.10+.

Run in the repository root:
    python3 -B scripts/intraday_data.py --output ../intraday-data.json

Use --cache DIR to reuse public archive files and REST responses. Times are UTC
in Unix milliseconds. The output is a half-open [START, END) series. It has
seven warm-up days before 2023. No trading decisions rely on future bars.
"""
import argparse
import csv
import gzip
import hashlib
import io
import json
import math
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPException
from pathlib import Path
from tempfile import NamedTemporaryFile, TemporaryDirectory
from urllib.error import HTTPError
from urllib.request import urlopen
from zipfile import ZipFile

START = 1_671_926_400_000  # 2022-12-25 00:00
TAIL = 1_796_083_200_000   # 2026-12-01 00:00
END = 1_798_214_400_000    # 2026-12-25 16:00
DAY = 86_400_000
STEP = 300_000
MONTHLY = 'https://data.binance.vision/data/futures/um/monthly/klines/BTCUSDT/5m/'
REST = 'https://fapi.binance.com/fapi/v1/klines?symbol=BTCUSDT'
REFERENCE = Path(__file__).resolve().parents[1] / 'research' / 'btc4h.json.gz'
SAMPLES = (1_672_531_200_000, 1_735_689_600_000, 1_798_070_400_000)  # Three UTC days
LIMIT = 1500


def require(ok, reason):
    if not ok:
        raise ValueError(reason)


def fetch(url, path):
    if path.exists():
        return path
    for attempt in range(4):
        try:
            with urlopen(url, timeout=30) as response:
                raw = response.read(3_000_000)
            require(0 < len(raw) < 3_000_000, f'Unexpected response size for {url}')
            with NamedTemporaryFile(dir=path.parent, delete=False) as tmp:
                tmp.write(raw)
            Path(tmp.name).replace(path)
            return path
        except (HTTPException, OSError) as exc:
            wait = 2 ** attempt
            if isinstance(exc, HTTPError):
                if exc.code < 500 and exc.code != 429:
                    raise
                retry = exc.headers.get('Retry-After', '')
                if retry.isdecimal():
                    wait = max(wait, int(retry))
            if attempt == 3 or wait > 120:
                raise
            time.sleep(wait)


def archive(cache, month):
    name = f'BTCUSDT-5m-{month}.zip'
    path = fetch(MONTHLY + name, cache / name)
    check = fetch(MONTHLY + name + '.CHECKSUM', cache / (name + '.CHECKSUM'))
    digest = hashlib.sha256(path.read_bytes()).hexdigest()
    require(check.read_text().split()[0] == digest, f'Archive checksum mismatch at {month}')
    return path


def candle(raw, step=STEP):
    t = int(raw[0])
    require(t % step == 0 and int(raw[6]) == t + step - 1, f'Invalid candle time at {t}')
    o, h, l, c, v, buy = (float(raw[k]) for k in (1, 2, 3, 4, 5, 9))
    require(all(math.isfinite(x) for x in (o, h, l, c, v, buy))
            and 0 < l <= min(o, c) <= max(o, c) <= h and 0 <= buy <= v,
            f'Invalid OHLCV or taker buy volume at {t}')
    return [t, o, h, l, c, v, buy]


def unpack(path):
    name = path.with_suffix('.csv').name
    with ZipFile(path) as z:
        require(z.namelist() == [name] and z.getinfo(name).file_size <= 3_000_000,
                f'Unexpected ZIP contents for {path.name}')
        with z.open(name) as f:
            rows = csv.reader(io.TextIOWrapper(f, encoding='utf-8-sig', newline=''))
            fields = next(rows)
            require(fields[:7] == ['open_time', 'open', 'high', 'low', 'close', 'volume', 'close_time']
                    and fields[9] == 'taker_buy_volume', f'Invalid schema for {path.name}')
            for raw in rows:
                if int(raw[0]) >= START:
                    yield candle(raw)


def rest(cache, tf, start, end):
    path = cache / f'BTCUSDT-{tf}-{start}-{end}.json'
    url = f'{REST}&interval={tf}&startTime={start}&endTime={end-1}&limit={LIMIT}'
    raw = json.loads(fetch(url, path).read_bytes())
    step = {'5m': STEP, '15m': 3 * STEP, '1h': 12 * STEP}[tf]
    require(isinstance(raw, list) and len(raw) == (end - start) // step,
            f'Incomplete REST page for {tf} at {start}')
    for t, record in zip(range(start, end, step), raw):
        row = candle(record, step)
        require(row[0] == t, f'Unordered REST data for {tf} at {t}')
        yield row


def compare(rows, reference, count):
    """Check OHLC and summed BTC quantities against exchange interval records."""
    for ref in reference:
        i = (ref[0] - START) // STEP
        group = rows[i:i + count]
        observed = [group[0][0], group[0][1], max(r[2] for r in group),
                    min(r[3] for r in group), group[-1][4],
                    round(math.fsum(r[5] for r in group), 8),
                    round(math.fsum(r[6] for r in group), 8)]
        require(observed == ref, f'{count * 5}m aggregation mismatch at {ref[0]}: {observed} vs {ref}')


def collect(cache):
    cache.mkdir(parents=True, exist_ok=True)
    rows = []
    months = [f'{2022 + i // 12}-{1 + i % 12:02}' for i in range(11, 59)]
    with ThreadPoolExecutor(max_workers=5) as pool:
        for path in pool.map(lambda m: archive(cache, m), months):
            rows.extend(unpack(path))
    for start in range(TAIL, END, STEP * LIMIT):
        rows.extend(rest(cache, '5m', start, min(start + STEP * LIMIT, END)))
    require(len(rows) == (END - START) // STEP, 'Incomplete snapshot')
    for i, row in enumerate(rows):
        require(row[0] == START + i * STEP, f'Gap, duplicate or out-of-order candle at index {i}')
    source = json.loads(gzip.decompress(REFERENCE.read_bytes()))
    reference = [r for r in source['rows'] if START <= r[0] < END]
    require(len(reference) == len(rows) // 48, 'Missing reference bars')
    # Binance has revised some archived 5m bars. Use the direct 5m endpoint
    # across each discrepant or zero-volume window. The remaining zero-volume
    # bars were also zero on the exchange and are not synthetic prices.
    refreshed, revised, conflicts = [], [], []
    for ref in reference:
        t = ref[0]
        i = (t - START) // STEP
        batch = rows[i:i + 48]
        try:
            compare(rows, [ref], 48)
            if all(r[5] > 0 for r in batch):
                continue
        except ValueError:
            pass
        fixed = list(rest(cache, '5m', t, t + STEP * 48))
        revised.extend(new[0] for new, old in zip(fixed, batch) if new != old)
        rows[i:i + 48] = fixed
        refreshed.append(t)
        try:
            compare(rows, [ref], 48)
        except ValueError:
            # Differences across the exchange's own 4h and 5m intervals.
            # Preserve the direct 5m records for all intraday targets, never
            # interpolate from 4h bars and fail on unreviewed changes.
            if t not in (1_699_617_600_000, 1_730_145_600_000):
                raise
            conflicts.append(t)
            print(f'Cross-feed discrepancy at {t}. Using Binance 5m REST candles.',
                  file=sys.stderr)
    for tf, count in [('15m', 3), ('1h', 12)]:
        for day in SAMPLES:
            compare(rows, rest(cache, tf, day, day + DAY), count)

    require(len(source['funding']) == len(source['fundingRawTimes']), 'Funding record mismatch')
    pairs = [(r, t) for r, t in zip(source['funding'], source['fundingRawTimes'])
             if START <= r[0] < END]
    ticks = range(START, END, 8 * 3_600_000)
    require(len(pairs) == len(ticks), 'Incomplete funding history')
    for t, ((slot, rate, mark), raw) in zip(ticks, pairs):
        require(t == slot and t <= raw < t + 1000 and abs(rate) < 1
                and mark > 0 and math.isfinite(mark), f'Invalid funding event at {t}')
    proxies = [t for t in source['markFallbackTimes'] if START <= t < END]
    require(set(proxies).issubset(ticks) and len(set(proxies)) == len(proxies), 'Invalid mark proxy data')
    sources = dict(archive=MONTHLY, rows=REST + '&interval=5m', archiveEnd=TAIL,
                   funding=source['sources']['funding'], mark=source['sources']['mark'],
                   reference='research/btc4h.json.gz', comparisonDaysUTC=SAMPLES)
    return dict(market='perp', tf='5m', step=STEP, asof=END, rows=rows,
                funding=[r for r, _ in pairs], fundingRawTimes=[t for _, t in pairs],
                markFallbackTimes=proxies, markFallbackCount=len(proxies),
                refreshedWindows=refreshed, revisedRows=revised, conflicts4h=conflicts,
                sources=sources, errors=[])


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', '-o', type=Path, required=True)
    parser.add_argument('--cache', type=Path, help='Optional reusable cache of downloaded public data')
    args = parser.parse_args()
    with TemporaryDirectory() as tmp:
        record = collect(args.cache or Path(tmp))
    with NamedTemporaryFile('w', dir=args.output.parent, delete=False, encoding='utf-8') as handle:
        json.dump(record, handle, allow_nan=False, separators=(',', ':'))
    Path(handle.name).replace(args.output)
    print(f"{len(record['rows'])} candles, {len(record['funding'])} settlements, "
          f"{record['markFallbackCount']} proxy marks. "
          f"{len(record['revisedRows'])} REST revisions, {len(record['conflicts4h'])} cross-feed exceptions.", file=sys.stderr)


if __name__ == '__main__':
    main()
