"""Collect closed BTCUSDT perpetual 4h bars and actual settled rates from 2020.

    python3 -B scripts/history.py --output history.json

The output is the replay cache. Keep it for exact reruns. Public history may
be revised and Binance openInterestHist exposes a rolling one-month window.
All timestamps are epoch milliseconds. Rates are signed decimal fractions.
"""
import argparse
import json
import math
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from http.client import HTTPException
from pathlib import Path
from tempfile import NamedTemporaryFile
from urllib.error import HTTPError
from urllib.request import urlopen

START = 1_577_836_800_000  # 2020-01-01 00:00 UTC
STEP = 14_400_000
PERIOD = STEP * 2
DAY = STEP * 6
BASE = "https://fapi.binance.com"
SOURCES = {
    "rows": BASE + "/fapi/v1/klines?symbol=BTCUSDT&interval=4h",
    "funding": BASE + "/fapi/v1/fundingRate?symbol=BTCUSDT",
    "mark": BASE + "/fapi/v1/markPriceKlines?symbol=BTCUSDT&interval=4h",
    "oi": BASE + "/futures/data/openInterestHist?symbol=BTCUSDT&period=4h&limit=500",
    "chain": ("https://community-api.coinmetrics.io/v4/timeseries/asset-metrics"
              "?assets=btc&metrics=TxCnt&frequency=1d&page_size=5000&start_time=2019-12-01"),
}


def require(ok, message):
    if not ok:
        raise ValueError(message)


def download(url):
    for attempt in range(4):
        try:
            with urlopen(url, timeout=30) as response:
                return json.loads(response.read(2_000_000))
        except (HTTPException, OSError, json.JSONDecodeError) as exc:
            delay = 2 ** attempt
            if isinstance(exc, HTTPError):
                if exc.code != 429 and exc.code < 500:
                    raise
                retry = exc.headers.get("Retry-After", "")
                if retry.isdecimal():
                    delay = max(delay, int(retry))
            if attempt == 3 or delay > 120:
                raise
            time.sleep(delay)


def series(key, end, pool):
    """Fixed windows. Refuse missing, repeated or off-grid exchange records."""
    is_rate = key == "funding"
    step, limit = (PERIOD, 1000) if is_rate else (STEP, 1500)
    jobs = []
    for start in range(START, end, step * limit):
        url = f"{SOURCES[key]}&startTime={start}&limit={limit}"
        jobs.append((start, pool.submit(download, url)))
    for start, job in jobs:
        page = job.result()
        ticks = range(start, min(start + step * limit, end), step)
        require(isinstance(page, list) and len(page) >= len(ticks),
                f"{key} incomplete at {start}, expected {len(ticks)} records")
        for t, record in zip(ticks, page):
            if is_rate:
                # Binance timestamp may be a few milliseconds after the UTC tick.
                actual = record["fundingTime"]
                require(record["symbol"] == "BTCUSDT" and type(actual) is int
                        and 0 <= actual - t < 1000, f"Funding timestamp mismatch at {t}")
            else:
                require(record[0] == t and record[6] == t + STEP - 1,
                        f"{key} candle boundary mismatch at {t}")
            yield t, record


def observations(key, raw, asof):
    """Optional observations are never interpolated or backfilled."""
    data = []
    if key == "chain":
        require(not raw.get("next_page_token"), "TxCnt requires pagination")
        raw = raw["data"]
    for row in raw:
        if key == "chain":
            require(row["asset"] == "btc" and row["time"].endswith("Z"), "Invalid TxCnt series")
            day = datetime.fromisoformat(row["time"][:10] + "T00:00:00+00:00")
            t, value = int(day.timestamp()) * 1000 + 2 * DAY, int(row["TxCnt"])
        else:
            require(row["symbol"] == "BTCUSDT", "Invalid OI contract")
            t, value = row["timestamp"], float(row["sumOpenInterest"])
        require(type(t) is int and t % STEP == 0 and value > 0 and math.isfinite(value),
                f"Invalid {key} observation at {t}")
        if t <= asof:
            require(not data or t > data[-1][0], f"Unordered or duplicate {key} at {t}")
            data.append([t, value])
    require(data, f"No {key} data before the cutoff")
    return data


def collect(asof):
    end = asof // STEP * STEP
    require(START < end and asof <= time.time_ns() // 1_000_000, "Invalid cutoff")
    result = dict(market="perp", tf="4h", step=STEP, asof=asof, rows=[], funding=[],
                  fundingRawTimes=[], oi=[], chain=[], sources=SOURCES, errors=[])
    with ThreadPoolExecutor(max_workers=5) as pool:
        extra = {k: pool.submit(download, SOURCES[k]) for k in ("oi", "chain")}
        for t, r in series("rows", end, pool):
            o, h, l, c, v, buy = (float(r[k]) for k in (1, 2, 3, 4, 5, 9))
            require(0 < l <= min(o, c) <= max(o, c) <= h and 0 <= buy <= v
                    and all(math.isfinite(x) for x in (o, h, l, c, v, buy)),
                    f"Invalid 4h OHLCV or taker volume at {t}")
            result["rows"].append([t, o, h, l, c, v, buy])

        missing = []
        for t, r in series("funding", end + 1, pool):
            require(r["fundingTime"] <= asof, f"Funding not published at cutoff {asof}")
            rate = float(r["fundingRate"])
            require(abs(rate) < 1, f"Invalid settled funding rate at {t}")
            if r.get("markPrice") in (None, ""):
                missing.append(t)
                mark = None
            else:
                mark = float(r["markPrice"])
                require(mark > 0 and math.isfinite(mark), f"Invalid settlement mark at {t}")
            result["funding"].append([t, rate, mark])
            result["fundingRawTimes"].append(r["fundingTime"])

        # Early funding records omit the associated mark. Use only the mark
        # candle's OPEN at the same UTC tick. Never use its later closing price.
        if missing:
            opens = {t: float(r[1]) for t, r in series("mark", missing[-1] + 1, pool)}
            for row in result["funding"]:
                if row[2] is None:
                    row[2] = opens[row[0]]
                    require(row[2] > 0 and math.isfinite(row[2]), f"Missing mark at {row[0]}")
        result["markFallbackCount"] = len(missing)
        result["markFallbackTimes"] = missing

        for key, job in extra.items():
            try:
                result[key] = observations(key, job.result(), asof)
            except (HTTPException, OSError, ValueError, KeyError, TypeError, IndexError) as exc:
                result["errors"].append(f"{key}: {str(exc)[:160]}")
    return result


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--asof-ms", type=int, help="UTC cutoff in Unix ms, defaults to now")
    parser.add_argument("-o", "--output", type=Path, help="JSON cache file, defaults to stdout")
    args = parser.parse_args()
    asof = args.asof_ms if args.asof_ms is not None else time.time_ns() // 1_000_000
    data = collect(asof)
    for message in data["errors"]:
        print(message, file=sys.stderr)
    payload = json.dumps(data, allow_nan=False, separators=(",", ":"))
    if args.output is None:
        print(payload)
    else:
        with NamedTemporaryFile("w", encoding="utf-8", dir=args.output.parent, delete=False) as tmp:
            tmp.write(payload)
        Path(tmp.name).replace(args.output)


if __name__ == "__main__":
    main()
