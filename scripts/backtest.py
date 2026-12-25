"""One-unit initial capital, long or cash. Signals at closes, fills at subsequent opens.
Time values returned by run_backtest are Unix ms. Returns and MDD use percentage points.
"""
import argparse
import json
import math
import time

from candles import MARKETS, STEPS, closed, load_csv, load_live
from structure import stamp


def run_backtest(rows, strategy="breakout", fee=5, slip=2, oos=False):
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
    cash = peak = 1.0
    units = worst = 0.0
    equity, benchmark, trades = [0.0], [0.0], []
    fast = slow = 0.0
    seed = 0.0

    def settle(ts, price, forced):
        nonlocal cash, units
        proceeds = units*sell(price)
        trades.append(dict(entryTime=entry_time*1000, exitTime=ts*1000,
                           entry=entry, exit=price*(1-slip),
                           ret=(proceeds/cash-1)*100, forced=forced))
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
        elif not units and want_long:
            entry_time, entry = now, opening*(1+slip)
            units = cash/buy(opening)
        last = i == len(rows)-1
        if units and last:
            settle(now+step, closing, True)
        nav = units*closing if units else cash
        peak = max(peak, nav)
        worst = min(worst, nav/peak-1)
        equity.append((nav-1)*100)
        benchmark.append((base_units*(sell(closing) if last else closing)-1)*100)
    n = len(trades)
    return dict(ret=equity[-1], hold=benchmark[-1], mdd=worst*100,
                win=sum(t["ret"] > 0 for t in trades)/n*100 if n else None,
                count=n, equity=equity, benchmark=benchmark, trades=trades,
                startTime=rows[start][0]*1000, endTime=(rows[-1][0]+step)*1000,
                bars=len(rows)-start)


def main():
    p = argparse.ArgumentParser(description=__doc__)
    p.add_argument("--market", choices=MARKETS)
    p.add_argument("--tf", choices=STEPS, default="4h")
    p.add_argument("--csv", help="One interval, timestamps at bar open")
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
        result = run_backtest(rows, args.strategy, args.fee, args.slip, args.oos)
        if not args.full:
            del result["equity"], result["benchmark"]
            result["last_trades"] = result.pop("trades")[-5:]
        result.update(market=MARKETS.get(market, "CSV · 시장 미지정"), source=source, tf=args.tf,
                      closed_bars=len(rows), start_kst=stamp(result["startTime"]//1000),
                      end_kst=stamp(result["endTime"]//1000), strategy=args.strategy, oos=args.oos,
                      fee_bp=args.fee, slippage_bp=args.slip, cutoff_kst=stamp(cutoff),
                      missing_intervals=(cutoff-result["endTime"]//1000)//STEPS[args.tf],
                      assumptions="롱 또는 현금, 다음 시가 체결, 마지막 종가 정산. 양쪽 비용 적용. "
                                  "1배 가격 시뮬레이션으로 펀딩비·세금·금리 제외. 종가 기준 낙폭. 단위 %.")
        print(json.dumps(result, ensure_ascii=False, allow_nan=False, indent=2))
    except (ValueError, OSError, OverflowError) as exc:
        p.error(str(exc))


if __name__ == "__main__":
    main()
