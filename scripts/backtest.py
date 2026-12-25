"""One-unit initial capital, long or cash. Signals at closes, fills at subsequent opens.
Time values returned by run_backtest are Unix ms. Returns and MDD use percentage points.
"""
import argparse
import json
import math
import time
from http.client import HTTPException
from urllib.request import urlopen

from candles import MARKETS, STEPS, closed, load_csv, load_live
from structure import stamp

INTERVAL = 8 * 3_600_000
FUNDING_URL = "https://fapi.binance.com/fapi/v1/fundingRate?symbol=BTCUSDT"


def live_funding(start, end):
    """Read public settled rates and marks, preserving failures as missing slots."""
    result = []
    for offset in range(start, end, 1000 * INTERVAL):
        limit = min(offset + 1000 * INTERVAL, end)
        url = f"{FUNDING_URL}&startTime={offset}&endTime={limit-1}&limit=1000"
        try:
            with urlopen(url, timeout=10) as response:
                page = json.loads(response.read(2_000_000))
            for row in page:
                if row['symbol'] != 'BTCUSDT':
                    raise ValueError('펀딩 계약 불일치')
                mark = row.get('markPrice')
                result.append([row['fundingTime'], float(row['fundingRate']),
                               float(mark) if mark else None])
        except (ValueError, TypeError, KeyError, OSError, HTTPException) as exc:
            return result, str(exc)[:140]
    return result, None


def blank():
    return dict(fundingPct=0.0, fundingCount=0, fundingMissing=0)


def settlement_slots(events):
    """Match BTCModel.createFunding. Duplicate and invalid marks are never imputed."""
    slots = {}
    for event in events:
        if not isinstance(event, (list, tuple)) or len(event) < 2:
            raise ValueError("펀딩 자료 형식 오류")
        ms, rate = event[:2]
        if type(ms) is not int or ms < 0:
            raise ValueError("펀딩 정산 시각 오류")
        t = ms - ms % INTERVAL if ms % INTERVAL < 60000 else ms
        mark = event[2] if len(event) > 2 else None
        valid = all(type(x) in (float, int) and math.isfinite(x) for x in (rate, mark))
        value = rate * mark if valid and mark > 0 else None
        slots[t] = None if t in slots and slots[t] != value else value
    return sorted(slots.items())


def run_backtest(rows, strategy="breakout", fee=5, slip=2, oos=False, market="spot", funding=()):
    """Input must be consecutive, validated closed candles in candles.py format."""
    if strategy not in ("breakout", "ema"):
        raise ValueError("지원하는 전략은 breakout과 ema입니다.")
    if not all(math.isfinite(x) and 0 <= x < 10000 for x in (fee, slip)):
        raise ValueError("편도 비용은 각각 0 이상 10000bp 미만으로 입력하세요.")
    warmup = 21 if strategy == "breakout" else 50
    start = (len(rows) * 7 // 10) if oos else warmup
    if start < warmup or start >= len(rows):
        minimum = (warmup*10+6)//7 if oos else warmup+1
        raise ValueError(f"이 설정에는 마감된 봉이 최소 {minimum}개 필요합니다.")
    step = rows[1][0] - rows[0][0]
    fee, slip = fee/10000, slip/10000

    def buy(price):
        return price*(1+slip)*(1+fee)

    def sell(price):
        return price*(1-slip)*(1-fee)

    base_units = 1/buy(rows[start][1])
    perp = market == "perp"
    slots = settlement_slots(funding) if perp else []
    cursor = 0
    hold_funding, total = blank(), blank()
    exhausted_at = hold_exhausted_at = None
    cash = peak = 1.0
    units = worst = 0.0
    equity, benchmark, trades = [0.0], [0.0], []
    fast = slow = 0.0
    seed = 0.0

    def settle(ts, price, forced):
        nonlocal cash, units, exhausted_at
        proceeds = max(0, units*sell(price) + cash*paid['fundingPct']/100)
        if proceeds == 0:
            exhausted_at = ts*1000
        trades.append(dict(entryTime=entry_time*1000, exitTime=ts*1000,
                           entry=entry, exit=price*(1-slip),
                           ret=(proceeds/cash-1)*100, forced=forced, **paid))
        for key in total:
            total[key] += paid[key]
        cash, units = proceeds, 0.0

    for i in range(1, len(rows)):
        now, opening, _, _, closing, _ = rows[i]
        signal_close = rows[i-1][4]
        if strategy == "ema":
            if i <= 50:
                seed += signal_close
            if i == 20:
                fast = seed/20
            elif i > 20:
                fast += (signal_close-fast)*(2/21)
            if i == 50:
                slow = seed/50
            elif i > 50:
                slow += (signal_close-slow)*(2/51)
        if i < start:
            continue
        if strategy == "ema":
            want_long = fast > slow
        elif units:
            want_long = signal_close >= min(r[3] for r in rows[i-11:i-1])
        else:
            want_long = signal_close > max(r[2] for r in rows[i-21:i-1])

        if units and not want_long:
            settle(now, opening, False)
        elif not units and want_long and cash > 0:
            entry_time, entry = now, opening*(1+slip)
            units = cash/buy(opening)
            paid = blank()
        if perp:
            # Use a half-open bar. A settlement exactly at a fill is excluded.
            left, right = now*1000, (now+step)*1000
            while cursor < len(slots) and slots[cursor][0] < left:
                cursor += 1
            first = cursor
            while cursor < len(slots) and slots[cursor][0] < right:
                cursor += 1

            def accrue(book, fresh, buy_price):
                lower = left if fresh else left-1
                book["fundingMissing"] += (right-1)//INTERVAL - lower//INTERVAL
                for t, value in slots[first:cursor]:
                    if t <= lower:
                        continue
                    if t % INTERVAL == 0:
                        book["fundingMissing"] -= 1
                    if value is None:
                        book["fundingMissing"] += 1
                    else:
                        book["fundingPct"] -= value/buy_price*100
                        book["fundingCount"] += 1

            if units:
                accrue(paid, entry_time == now, cash/units)
            if hold_exhausted_at is None:
                accrue(hold_funding, i == start, 1/base_units)
        last = i == len(rows)-1
        if units and (last or units*closing + cash*paid["fundingPct"]/100 <= 0):
            settle(now+step, closing, True)
        nav = units*closing + cash*paid["fundingPct"]/100 if units else cash
        peak = max(peak, nav)
        worst = min(worst, nav/peak-1)
        equity.append((nav-1)*100)
        held = base_units*(sell(closing) if last else closing) + hold_funding["fundingPct"]/100
        if hold_exhausted_at is None and held <= 0:
            hold_exhausted_at = (now+step)*1000
        benchmark.append((held-1)*100 if hold_exhausted_at is None else -100)
    n = len(trades)
    return dict(ret=equity[-1], hold=benchmark[-1], mdd=worst*100,
                win=sum(t["ret"] > 0 for t in trades)/n*100 if n else None,
                count=n, equity=equity, benchmark=benchmark, trades=trades,
                startTime=rows[start][0]*1000, endTime=(rows[-1][0]+step)*1000,
                bars=len(rows)-start, holdFunding=hold_funding, exhaustedAt=exhausted_at,
                holdExhaustedAt=hold_exhausted_at, **total)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--market", choices=MARKETS)
    p.add_argument("--tf", choices=STEPS, default="4h")
    p.add_argument("--csv", help="One interval, timestamps at bar open")
    p.add_argument("--funding-json", help="BTCUSDT perp cache with funding array [ms, rate, mark]")
    p.add_argument("--strategy", choices=["breakout", "ema"], default="breakout")
    p.add_argument("--fee", type=float, default=5, help="fee in bp per side")
    p.add_argument("--slip", type=float, default=2, help="slippage in bp per side")
    p.add_argument("--oos", action="store_true", help="Score last 30%%, start flat")
    p.add_argument("--full", action="store_true", help="Include return paths and every trade")
    args = p.parse_args()
    cutoff = int(time.time())
    market = args.market or (None if args.csv else "spot")
    try:
        raw, source = (load_csv(args.csv), "CSV") if args.csv else load_live(market, args.tf)
        rows = closed(raw, args.tf, cutoff)
        events, source_funding, error = [], None, None
        if args.funding_json:
            if market != 'perp':
                raise ValueError("--funding-json에는 --market perp 옵션이 필요합니다.")
            with open(args.funding_json, encoding="utf-8") as stream:
                data = json.load(stream)
            if isinstance(data, dict) and data.get("market", "perp") != "perp":
                raise ValueError("무기한 선물 자료가 필요합니다.")
            events = data.get("funding") if isinstance(data, dict) else data
            if not isinstance(events, list):
                raise ValueError("펀딩 자료 배열이 필요합니다.")
            source_funding = "JSON"
        elif market == 'perp' and not args.csv:
            source_funding = FUNDING_URL
            events, error = live_funding(rows[0][0]*1000, (rows[-1][0]+STEPS[args.tf])*1000)
        result = run_backtest(rows, args.strategy, args.fee, args.slip, args.oos, market, events)
        funding_note = ""
        if market == 'perp':
            result.update(fundingSource=source_funding, fundingError=error)
            partial = result["fundingMissing"] or result["holdFunding"]["fundingMissing"]
            funding_note = ("펀딩 자료가 불완전해 확인된 정산만 반영했습니다. " if partial else
                            "보유 중 펀딩 정산을 반영했습니다. ")
            funding_note += "진입·종료와 동시에 발생한 정산은 제외합니다. "
        if not args.full:
            del result["equity"], result["benchmark"]
            result["last_trades"] = result.pop("trades")[-5:]
        result.update(market=MARKETS.get(market, "CSV · 시장 미지정"), source=source, tf=args.tf,
                      closed_bars=len(rows), start_kst=stamp(result["startTime"]//1000),
                      end_kst=stamp(result["endTime"]//1000), strategy=args.strategy, oos=args.oos,
                      fee_bp=args.fee, slippage_bp=args.slip, cutoff_kst=stamp(cutoff),
                      missing_intervals=(cutoff-result["endTime"]//1000)//STEPS[args.tf],
                      assumptions="롱 또는 현금, 다음 시가 체결, 마지막 종가 정산. 양쪽 비용 적용. "
                                  + funding_note + "진입 시 1배, 수량 고정, 원금 소진 시 중단. "
                                  "세금·금리·거래소 강제청산 제외. 종가 기준 낙폭. 단위 %.")
        print(json.dumps(result, ensure_ascii=False, allow_nan=False, indent=2))
    except (ValueError, OSError, OverflowError) as exc:
        p.error(str(exc))


if __name__ == "__main__":
    main()
