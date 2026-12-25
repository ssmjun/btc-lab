"""Read-only BTC candles. Each row is (open UTC seconds, O, H, L, C, BTC volume or None)."""
import csv
import json
import math
from datetime import datetime
from http.client import HTTPException
from urllib.request import urlopen

STEPS = {"5m": 300, "15m": 900, "1h": 3600, "4h": 14400, "1d": 86400, "1w": 604800}
MARKETS = {"spot": "바이낸스 BTC/USDT 현물", "perp": "바이낸스 BTC/USDT 무기한 선물",
           "upbit": "업비트 BTC/KRW 현물"}


def _epoch(raw):
    text = str(raw).strip()
    if text.isdigit() and len(text) in (10, 13):
        seconds, remainder = divmod(int(text), 1000 if len(text) == 13 else 1)
        if not remainder:
            return seconds
    if text.endswith("Z"):
        text = text[:-1] + "+00:00"
    dt = datetime.fromisoformat(text)
    if dt.tzinfo is None or dt.microsecond:
        raise ValueError("시작 시각은 시간대가 있는 ISO 8601 또는 Unix 초·밀리초로 입력하세요.")
    return int(dt.timestamp())


def load_live(market, tf):
    """Fetch the latest bars for one venue. Never substitute another market."""
    if market not in MARKETS or tf not in STEPS:
        raise ValueError("지원하지 않는 시장 또는 봉 주기입니다.")
    if market == "upbit":
        unit = {"1d": "days", "1w": "weeks"}.get(tf, f"minutes/{STEPS[tf] // 60}")
        url = f"https://api.upbit.com/v1/candles/{unit}?market=KRW-BTC&count=200"
    else:
        base = ("https://api.binance.com/api/v3" if market == "spot"
                else "https://fapi.binance.com/fapi/v1")
        url = f"{base}/klines?symbol=BTCUSDT&interval={tf}&limit=500"
    try:
        with urlopen(url, timeout=8) as response:
            data = json.loads(response.read(2_000_000))
        if not isinstance(data, list) or not data:
            raise ValueError("빈 응답 또는 잘못된 응답 형식")
        if market == "upbit":
            fields = ("opening_price", "high_price", "low_price", "trade_price", "candle_acc_trade_volume")
            if any(r["market"] != "KRW-BTC" for r in data):
                raise ValueError("요청과 응답의 거래쌍이 다릅니다.")
            rows = [(_epoch(r["candle_date_time_utc"] + "Z"), *(float(r[k]) for k in fields))
                    for r in data]
        else:
            rows = [(_epoch(r[0]), *map(float, r[1:6])) for r in data]
            if any(len(r) != 6 for r in rows):
                raise ValueError("필수 시세 항목 누락")
        return rows, url
    except (ValueError, TypeError, KeyError, IndexError, AttributeError, OverflowError, HTTPException) as exc:
        raise ValueError(f"{market} {tf} 캔들 응답을 확인할 수 없습니다.") from exc


def load_csv(path):
    """Read UTF-8 TradingView-style OHLC(V) rows with timezone-explicit bar opens."""
    with open(path, encoding="utf-8-sig", newline="") as stream:
        reader = csv.reader(stream, strict=True)
        rows = []
        try:
            headers = [h.strip().lower().replace(" ", "_") for h in next(reader, [])]
            keys = [h for h in ("time", "timestamp", "open_time", "datetime", "date") if h in headers]
            required = ["open", "high", "low", "close"]
            if len(keys) != 1 or any(headers.count(k) != 1 for k in keys + required) or headers.count("volume") > 1:
                raise ValueError("CSV는 time, open, high, low, close 열이 하나씩 필요합니다. volume은 선택입니다.")
            for fields in reader:
                if not fields:
                    continue
                row = dict(zip(headers, fields))
                try:
                    vol = row.get("volume", "").strip()
                    rows.append((_epoch(row[keys[0]]), *(float(row[k]) for k in required),
                                 float(vol) if vol else None))
                except (KeyError, ValueError, OverflowError) as exc:
                    raise ValueError(f"CSV {reader.line_num}행의 시작 시각(시간대 포함)과 숫자를 확인하세요.") from exc
        except csv.Error as exc:
            raise ValueError(f"CSV {reader.line_num}행 형식 오류") from exc
        return rows


def closed(rows, tf, now):
    """Validate and return consecutive bars closed by the supplied UTC epoch second."""
    if tf not in STEPS or not math.isfinite(now):
        raise ValueError("봉 주기와 분석 시점을 확인하세요.")
    step = STEPS[tf]
    result = []
    for bar in sorted(rows, key=lambda row: row[0]):
        t, o, h, low, c, volume = bar
        if not isinstance(t, int) or t < 0:
            raise ValueError("봉 시작 시각 오류")
        if t + step > now:
            continue
        if not (all(math.isfinite(v) for v in (o, h, low, c))
                and 0 < low <= min(o, c) <= max(o, c) <= h):
            raise ValueError(f"{t} OHLC 가격 범위 오류")
        if volume is not None and (not math.isfinite(volume) or volume < 0):
            raise ValueError(f"{t} 거래량 오류")
        if result and t - result[-1][0] != step:
            raise ValueError(f"{t} 주변에 {tf} 봉 중복, 누락 또는 주기 불일치가 있습니다.")
        result.append(bar)
    if not result:
        raise ValueError("해당 시점까지 마감된 봉이 없습니다.")
    return result
