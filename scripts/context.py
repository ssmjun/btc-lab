"""Closed BTC candles and timestamped public model inputs. Times are Unix ms."""
import argparse
import json
import math
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime
from http.client import HTTPException
from urllib.request import urlopen

from candles import STEPS, closed, load_live

FAPI = "https://fapi.binance.com"
DAY = 86_400_000
CHAIN = ("https://community-api.coinmetrics.io/v4/timeseries/asset-metrics"
         "?assets=btc&metrics=TxCnt&frequency=1d&page_size=400&paging_from=end")


def get(url):
    with urlopen(url, timeout=14) as response:
        return json.loads(response.read(2_000_000))


def prices(market, tf, url, now):
    buy = {}
    if market == "upbit":
        bars, url = load_live(market, tf)
    else:
        bars = []
        step = STEPS[tf] * 1000
        for r in get(url):
            start = r[0]
            if type(start) is not int or start % 1000 or r[6] != start + step - 1:
                raise ValueError("봉 시작·종료 시각 불일치")
            if start + step > now:
                continue
            bar = (start // 1000, *map(float, r[1:6]))
            qty = float(r[9])
            if not 0 <= qty <= bar[5] or not math.isfinite(qty):
                raise ValueError("시장가 매수량 오류")
            bars.append(bar)
            buy[bar[0]] = qty
    validated = closed(bars, tf, now // 1000)
    return [[t * 1000, *rest, buy.get(t)] for t, *rest in validated], url


def history(key, url, now):
    raw = get(url)
    output = {}
    for r in raw["data"] if key == "chain" else raw:
        if key == "chain":
            if r["asset"] != "btc" or not r["time"].endswith("Z"):
                raise ValueError("일별 BTC 입력 형식 오류")
            # Use each UTC day's confirmed transaction count only after a 48 h lag.
            t = int(datetime.fromisoformat(r["time"][:10] + "T00:00:00+00:00").timestamp()) * 1000 + 2 * DAY
            value = int(r["TxCnt"])
        else:
            if r["symbol"] != "BTCUSDT":
                raise ValueError("계약 불일치")
            t, value = ((r["timestamp"], float(r["sumOpenInterest"])) if key == "oi"
                        else (r["fundingTime"], float(r["fundingRate"])))
        if type(t) is not int or t < 1_000_000_000_000:
            raise ValueError("자료 시각 오류")
        if t > now:
            continue
        if t in output or not math.isfinite(value) or (key != "funding" and value <= 0):
            raise ValueError("자료 중복 또는 값 오류")
        if key == "funding":
            mark = float(r.get("markPrice") or 0)
            output[t] = (value, mark if math.isfinite(mark) and mark > 0 else None)
        else:
            output[t] = value
    if not output:
        raise ValueError("사용 가능한 자료 없음")
    if key == "funding":
        return [(t, *output[t]) for t in sorted(output)]
    return sorted(output.items())


def collect(market, tf):
    now = time.time_ns() // 1_000_000
    step = STEPS[tf] * 1000
    period = "1d" if tf == "1w" else tf
    source = ""
    if market != "upbit":
        base = FAPI + "/fapi/v1" if market == "perp" else "https://api.binance.com/api/v3"
        source = f"{base}/klines?symbol=BTCUSDT&interval={tf}&limit=1000"
    urls = {"oi": f"{FAPI}/futures/data/openInterestHist?symbol=BTCUSDT&period={period}&limit=500",
            "funding": FAPI + "/fapi/v1/fundingRate?symbol=BTCUSDT&limit=1000", "chain": CHAIN}
    out = dict(market=market, tf=tf, step=step, asof=now, source=source,
               rows=[], oi=[], funding=[], chain=[], errors=[], stale=True)
    with ThreadPoolExecutor(max_workers=4) as pool:
        jobs = {"rows": pool.submit(prices, market, tf, source, now)}
        jobs.update((k, pool.submit(history, k, u, now)) for k, u in urls.items())
        for k, task in jobs.items():
            try:
                if k == "rows":
                    out[k], out["source"] = task.result()
                    out["stale"] = out[k][-1][0] + 2 * step <= now
                    if out["stale"]:
                        out["errors"].append("rows: 최신 마감 봉 누락")
                else:
                    out[k] = task.result()
                    ttl = {"oi": STEPS[period]*1000 + 900_000, "funding": 9*3_600_000, "chain": 2*DAY}
                    if now - out[k][-1][0] > ttl[k]:
                        out["errors"].append(f"{k}: 최신 자료 지연")
                        out[k] = []
            except (OSError, HTTPException, ValueError, TypeError, KeyError, IndexError,
                    AttributeError, OverflowError) as exc:
                out["errors"].append(f"{k}: {str(exc)[:140]}")
    return out


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--market", choices=("perp", "spot", "upbit"), default="perp")
    parser.add_argument("--tf", choices=STEPS, default="4h")
    args = parser.parse_args()
    print(json.dumps(collect(args.market, args.tf), allow_nan=False, ensure_ascii=False, separators=(",", ":")))
