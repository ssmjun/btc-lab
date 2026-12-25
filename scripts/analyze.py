"""Read-only BTC chart snapshot, or replay of a pair of levels held fixed in time."""
import argparse
import json
import math
import sys
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime

from candles import MARKETS, STEPS, closed, load_csv, load_live
from structure import follow, snapshot, stamp

DEFAULT_MARKET = "spot"
DEFAULT_STYLE = "swing"
STYLES = {"swing": ("1d", "4h", "1h"), "day": ("4h", "1h", "15m"),
          "fast": ("1h", "15m", "5m"), "long": ("1w", "1d", "4h")}


def instant(text):
    value = datetime.fromisoformat(text.replace("Z", "+00:00"))
    if value.tzinfo is None or value.microsecond:
        raise ValueError("시차를 포함한 초 단위 시각 필요 (예: 2025-03-12T13:00:00+09:00)")
    return int(value.timestamp())


def analyze(args, tf, cutoff, replay):
    step = STEPS[tf]
    try:
        if args.csv:
            data, source = load_csv(args.csv), "CSV"
        else:
            data, source = load_live(args.market, tf)
        rows = closed(data, tf, cutoff)
        end = rows[-1][0] + step
        result = dict(tf=tf, source=source, last_closed_kst=stamp(end),
                      missing_intervals=(cutoff-end)//step, excluded_rows=len(data)-len(rows))
        if replay:
            result["review"] = follow(rows, step, *replay)
        else:
            result["snapshot"] = snapshot(rows, step)
        return result
    except (OSError, ValueError, OverflowError) as exc:
        return {"tf": tf, "error": str(exc)}


def main():
    cli = argparse.ArgumentParser(description=__doc__)
    cli.add_argument("--market", choices=MARKETS)
    tf = cli.add_mutually_exclusive_group()
    tf.add_argument("--style", choices=STYLES, default=DEFAULT_STYLE)
    tf.add_argument("--tf", choices=STEPS, help="Single timeframe (required for CSV and review)")
    cli.add_argument("--csv", help="UTF-8, time=open timestamp, open,high,low,close[,volume]")
    cli.add_argument("--as-of", help="ISO cutoff with timezone, CSV only")
    cli.add_argument("--review", nargs=3, metavar=("CLOSE_ISO", "LOW", "HIGH"),
                     help="Audit 3 closes after an earlier chart note")
    args = cli.parse_args()
    if (args.csv or args.review) and not args.tf:
        cli.error("--csv / --review require --tf")
    if args.as_of and not args.csv:
        cli.error("--as-of requires --csv")
    if not args.market and not args.csv:
        args.market = DEFAULT_MARKET
    now = int(time.time())
    try:
        cutoff = instant(args.as_of) if args.as_of else now
        if cutoff > now or cutoff < 0:
            raise ValueError("분석 시각을 확인하세요.")
        replay = None
        if args.review:
            date, low, high = args.review
            replay = instant(date), float(low), float(high)
            if not all(math.isfinite(x) for x in replay):
                raise ValueError("복기용 경계를 확인하세요.")
    except (ValueError, OverflowError, OSError) as error:
        cli.error(str(error))
    frames = [args.tf] if args.tf else STYLES[args.style]
    with ThreadPoolExecutor(max_workers=len(frames)) as pool:
        results = list(pool.map(lambda t: analyze(args, t, cutoff, replay), frames))
    report = dict(market=MARKETS.get(args.market, "CSV · 시장 미지정"), cutoff_kst=stamp(cutoff),
                  mode="review" if replay else "snapshot", frames=results)
    print(json.dumps(report, ensure_ascii=False, allow_nan=False, indent=2))
    return 1 if all("error" in frame for frame in results) else 0


if __name__ == "__main__":
    sys.exit(main())
