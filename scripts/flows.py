"""Public BTC derivatives and network snapshots with a hypothetical isolated-margin map."""
import argparse
import json
import math
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from email.utils import parsedate_to_datetime
from http.client import HTTPException
from urllib.request import urlopen

from candles import closed, load_live

KST = timezone(timedelta(hours=9))
BINANCE = "https://fapi.binance.com"
CHAIN = "https://mempool.space/api"
SOURCES = {
    "oi_now": (BINANCE + "/fapi/v1/openInterest?symbol=BTCUSDT", 120),
    "oi_hourly": (BINANCE + "/futures/data/openInterestHist?symbol=BTCUSDT&period=1h&limit=25", 4500),
    "mark": (BINANCE + "/fapi/v1/premiumIndex?symbol=BTCUSDT", 120),
    "funding_settled": (BINANCE + "/fapi/v1/fundingRate?symbol=BTCUSDT&limit=10", 9*3600),
    "blocks": (CHAIN + "/v1/blocks", 300),
    "mempool": (CHAIN + "/mempool", 300),
    "fees": (CHAIN + "/v1/fees/recommended", 300),
    "mining": (CHAIN + "/v1/mining/hashrate/3d", 3600),
}


def kst(seconds):
    return datetime.fromtimestamp(seconds, KST).isoformat(timespec="seconds")


def num(x, *, signed=False):
    v = float(x)
    if not math.isfinite(v) or (v < 0 and not signed):
        raise ValueError("수치 범위 오류")
    return v


def parse(name, data):
    """Return event time or None when only HTTP response time is available."""
    if SOURCES[name][0].startswith(BINANCE):
        items = data if isinstance(data, list) else [data]
        if not items or any(x["symbol"] != "BTCUSDT" for x in items):
            raise ValueError("BTCUSDT 자료가 없습니다.")
    if name == "oi_now":
        return data["time"]/1000, dict(btc=num(data["openInterest"]))
    if name == "mark":
        when, nxt = data["time"]/1000, data["nextFundingTime"]/1000
        mark, index = num(data["markPrice"]), num(data["indexPrice"])
        if not mark or not index:
            raise ValueError("잘못된 가격")
        return when, dict(mark_usdt=mark, index_usdt=index, basis_pct=round(100*(mark/index-1), 6),
                          quoted_funding_pct=round(100*num(data["lastFundingRate"], signed=True), 8),
                          next_funding_kst=kst(nxt) if nxt > when else None)
    if name == "oi_hourly":
        series = sorted((r["timestamp"]/1000, num(r["sumOpenInterest"]),
                         num(r["sumOpenInterestValue"])) for r in data)
        t, amount, value = series[-1]
        valid = t % 3600 == 0 and all(b[0]-a[0] == 3600 for a,b in zip(series, series[1:]))
        def change(hours):
            if valid and len(series)>hours and series[-1-hours][1]:
                return round(100*(amount/series[-1-hours][1]-1), 5)
        return t, dict(btc=amount, usdt=value, change_1h_pct=change(1),
                       change_24h_pct=change(24), contiguous=valid,
                       kst_btc=[[kst(x), v] for x,v,_ in series])
    if name == "funding_settled":
        rows = sorted((r["fundingTime"]/1000, round(100*num(r["fundingRate"], signed=True), 8))
                      for r in data)
        return rows[-1][0], dict(last_pct=rows[-1][1], kst_pct=[[kst(t),v] for t,v in rows])
    if name == "blocks":
        tip = max(data, key=lambda r: r["height"])
        return None, dict(height=int(tip["height"]), tip_kst=kst(tip["timestamp"]),
                          tip_confirmed_txs=int(tip["tx_count"]), recent_blocks=len(data),
                          recent_confirmed_txs=sum(int(r["tx_count"]) for r in data))
    if name == "mempool":
        return None, dict(unconfirmed_txs=int(data["count"]), pending_vbytes=int(data["vsize"]))
    if name == "fees":
        return None, dict(sat_per_vbyte={k:num(data[k]) for k in
                          ("fastestFee", "halfHourFee", "hourFee", "economyFee", "minimumFee")})
    if name == "mining":
        return None, dict(hashrate_eh_s=round(num(data["currentHashrate"])/1e18, 3),
                          difficulty=num(data["currentDifficulty"]))
    raise ValueError("알 수 없는 출처")


def fetch(name):
    url, ttl = SOURCES[name]
    try:
        with urlopen(url, timeout=10) as res:
            date = res.headers.get("Date")
            payload = json.loads(res.read(2_000_000))
        event, record = parse(name, payload)
        observed = event if event is not None else parsedate_to_datetime(date).timestamp() if date else None
        age = int(time.time()-observed) if observed is not None else None
        return dict(source=url, asof_kst=kst(observed) if observed is not None else None,
                    time_basis="event" if event is not None else "http_date",
                    age_s=age, stale=age is None or not -60 <= age <= ttl, **record)
    except (OSError, ValueError, HTTPException, AttributeError, TypeError, KeyError,
            IndexError, OverflowError) as exc:
        return dict(source=url, error=str(exc)[:160], stale=True)


def aligned_prices(oi, pending, now):
    """Compare only the perp closes at the exact same boundaries as the hourly OI observations."""
    if oi.get("stale"):
        return dict(stale=True, reason="시간별 미결제약정이 지연되거나 누락됐습니다.")
    if not oi.get("contiguous"):
        return dict(stale=True, reason="미결제약정의 정시 간격이 맞지 않습니다.")
    try:
        raw, source = pending.result()
        rows = closed(raw, "1h", now)
    except (OSError, ValueError, OverflowError, HTTPException) as exc:
        return dict(stale=True, reason=f"선물 1시간봉 조회 실패 · {str(exc)[:120]}")
    hourly = {t+3600:c for t,_,_,_,c,_ in rows}
    end = max(hourly)
    if end != now//3600*3600 or kst(end) != oi["asof_kst"]:
        return dict(stale=True, source=source, close_kst=kst(end),
                    reason="선물 1시간봉 또는 미결제약정이 최신 마감과 일치하지 않습니다.")
    result = dict(source=source, close_kst=kst(end), close_usdt=hourly[end], stale=False)
    for h in (1, 24):
        start = end - h*3600
        if start not in hourly or oi.get(f"change_{h}h_pct") is None:
            result[f"reason_{h}h"] = f"{h}시간 전 종가 또는 OI 비교값이 없습니다."
            continue
        result[f"price_{h}h_pct"] = round(100*(hourly[end]/hourly[start]-1), 5)
        result[f"oi_{h}h_pct"] = oi[f"change_{h}h_pct"]
    return result


def risk(entry, mmr_pct, reference):
    if not (0 < entry < 1e12 and 0 <= mmr_pct < 1):
        raise ValueError("기준가는 0 초과 1조 USDT 미만, 가정 유지증거금률은 0 이상 1% 미만이어야 합니다.")
    rate = mmr_pct/100
    # Isolated linear contract. Entry/L +/- (mark-entry) = mark*maintenance rate.
    bands = [dict(leverage=x, long_usdt=round(entry*(1-1/x)/(1-rate), 2),
                  short_usdt=round(entry*(1+1/x)/(1+rate), 2)) for x in (10,25,50,100)]
    return dict(model="가상 격리 증거금 시나리오 · 실제 청산 기록과 포지션 분포는 알 수 없음",
                excludes="수수료, 펀딩, 증거금 추가, 구간별 유지증거금과 공제액",
                reference=reference, entry_usdt=entry, assumed_mmr_pct=mmr_pct, estimates=bands)


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--entry", type=float, help="Hypothetical USDT entry, defaults to fresh mark price")
    cli.add_argument("--mmr-pct", type=float, default=0.5, help="Assumed maintenance margin as percent")
    cli.add_argument("--offline", action="store_true", help="Map only, requires --entry")
    args = cli.parse_args()
    if args.offline and args.entry is None:
        cli.error("--offline requires --entry")
    try:
        bands = risk(args.entry if args.entry is not None else 1, args.mmr_pct, "user")
    except ValueError as exc:
        cli.error(str(exc))
    out = dict(market="Binance USDⓈ-M BTCUSDT perpetual", chain="Bitcoin mainnet")
    if not args.offline:
        with ThreadPoolExecutor(max_workers=len(SOURCES)+1) as pool:
            cutoff = int(time.time())
            pending = pool.submit(load_live, "perp", "1h")
            out.update(zip(SOURCES, pool.map(fetch, SOURCES)))
            out["price_oi"] = aligned_prices(out["oi_hourly"], pending, cutoff)
    if args.entry is None:
        mark = out["mark"]
        bands = (dict(error="최신 마크 가격을 확인할 수 없어 가상 청산 구간 생략")
                 if mark["stale"] else risk(mark["mark_usdt"], args.mmr_pct, "mark"))
    out.update(hypothetical_liquidation=bands, checked_kst=kst(time.time()))
    print(json.dumps(out, ensure_ascii=False, allow_nan=False, separators=(",", ":")))
    return int(not args.offline and args.entry is None and all("error" in out[n] for n in SOURCES))


if __name__ == "__main__":
    raise SystemExit(main())
