"""Independent BTCUSDT intraday audit. Python 3.10+, standard library only.

    python3 -B tests/intraday_ledger.py ../intraday-data.json

Recompute every signal and fill from the 5-minute snapshot. No JavaScript
runs here. Compare the trade CSV and the published dashboard aggregates.
All times are UTC. All profit and loss amounts use entry equity as the base.
"""
import argparse
import csv
import gzip
import json
from datetime import datetime, timezone
from decimal import Decimal as D, getcontext
from pathlib import Path
from typing import NamedTuple

getcontext().prec = 40
ROOT = Path(__file__).resolve().parents[1]
START = 1_672_531_200_000
DAY = 86_400_000
STEP = 300_000
ZERO, ONE = D(0), D(1)
FEE, SLIP = D("0.0005"), D("0.0002")
# Source bars, minimum TR mean as fraction of previous close, stop multiple.
RULES = {"5m": (1, D(".0016"), D("2")), "15m": (3, D(".0023"), D("1.8")),
         "1h": (12, D(".0035"), D("1.6"))}


class Bar(NamedTuple):
    t: int
    op: D
    hi: D
    lo: D
    close: D
    volume: D
    buy: D


def read_text(path):
    if path.suffix == ".gz":
        return gzip.decompress(path.read_bytes()).decode("utf8")
    return path.read_text(encoding="utf8")


def utc(t):
    return datetime.fromtimestamp(t // 1000, timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def combine(raw, n):
    assert raw[0].t % (STEP * n) == 0 and len(raw) % n == 0
    if n == 1:
        return raw
    result = []
    for i in range(0, len(raw), n):
        block = raw[i:i+n]
        result.append(Bar(block[0].t, block[0].op, max(v.hi for v in block),
                          min(v.lo for v in block), block[-1].close,
                          sum(v.volume for v in block), sum(v.buy for v in block)))
    return result


def entry_rule(a, i, tf, filtered):
    """Only the completed bar i-1 and its past can affect entry at i."""
    _, min_tr, multiple = RULES[tf]
    b = a[i-1]
    prior = a[i-21:i-1]
    imbalance = 2 * b.buy - b.volume
    if not imbalance or (filtered and abs(imbalance)*20 <= b.volume):
        return None
    side = 1 if imbalance > 0 else -1
    if tf == "5m":
        if b.volume * 20 < D("1.4") * sum(v.volume for v in prior):
            return None
        window = a[i-25:i-1]
        if side == 1:
            support = min(v.lo for v in window)
            if not (b.lo < support < b.close and 2*b.close > b.hi + b.lo):
                return None
            if filtered and b.lo > support*D(".9986"):
                return None
        else:
            resistance = max(v.hi for v in window)
            if not (b.hi > resistance > b.close and 2*b.close < b.hi + b.lo):
                return None
            if filtered and b.hi < resistance*D("1.0014"):
                return None
    elif tf == "15m":
        if side * (b.close - (a[i-2].hi if side == 1 else a[i-2].lo)) <= 0:
            return None
        fast = sum(v.close for v in a[i-17:i-1]) / 16
        if not (b.lo <= fast < b.close if side == 1 else b.hi >= fast > b.close):
            return None
        if side * (64*b.close - sum(v.close for v in a[i-65:i-1])) <= 0:
            return None
        if filtered and b.volume*20 < D("1.5")*sum(v.volume for v in prior):
            return None
    else:
        ratio = D("2") if filtered else D("1.1")
        if abs(imbalance)*50 <= b.volume or b.volume*20 < ratio*sum(v.volume for v in prior):
            return None
        edge = max(v.hi for v in prior) if side == 1 else min(v.lo for v in prior)
        if side * (b.close - edge) <= 0:
            return None
        if side * (72*b.close - sum(v.close for v in a[i-73:i-1])) <= 0:
            return None

    def tr(j):
        v, last = a[j], a[j-1].close
        return max(v.hi-v.lo, abs(last-v.lo), abs(last-v.hi))

    avg = sum(tr(j) for j in range(i-21, i-1)) / 20
    if filtered and multiple*avg < D(".007")*a[i-2].close:
        return None
    return (side, multiple*avg) if avg >= min_tr*a[i-2].close else None


def replay(a, tf, funding, filtered):
    step = RULES[tf][0]*STEP
    first = (START-a[0].t)//step
    assert first >= 73 and a[first].t == START
    i = first
    while i < len(a):
        signal = entry_rule(a, i, tf, filtered)
        if not signal:
            i += 1
            continue
        side, width = signal
        start, entry = a[i].t, a[i].op
        # Enter with 1 unit of equity, hold a fixed BTC quantity to exit.
        qty = min(ONE/entry, D(".005")/width)
        stop, target = entry-side*width, entry+side*width*D("1.8")
        carry, charges, path = ZERO, 0, []
        for j in range(i, min(i+12, len(a))):
            bar = a[j]
            if j > i and bar.t in funding:
                carry -= qty*side*funding[bar.t]
                charges += 1
            adverse, favorable = (bar.lo, bar.hi) if side == 1 else (bar.hi, bar.lo)
            reason, price = None, bar.close
            if side*(bar.op-stop) <= 0:
                price, reason = bar.op, "gap"
            elif side*(bar.op-target) >= 0:
                price, reason = target, "target"
            elif side*(adverse-stop) <= 0:
                price, reason = stop, "stop"
            elif side*(favorable-target) >= 0:
                price, reason = target, "target"
            elif (bar.t+step) % DAY == 0:
                reason = "day"
            elif j-i == 11:
                reason = "time"
            elif j+1 == len(a):
                reason = "end"
            gross = qty*side*(price-entry)
            cost = (entry+price)*qty*(FEE+SLIP)
            path.append(ONE+gross-cost+carry)
            if reason:
                break
        assert reason, utc(start)
        phase = "development" if start < 1_735_689_600_000 else (
            "validation" if start < 1_767_225_600_000 else "holdout")
        yield dict(variant="filtered" if filtered else "base", tf=tf, phase=phase,
                   entryTime=utc(start), exitBar=utc(bar.t), side=side,
                   entry=entry, exit=price, stop=stop, target=target, size=qty*entry,
                   reason=reason, gross=100*gross, cost=100*cost, fundingCount=charges,
                   fundingPct=100*carry, net=100*(path[-1]-1), path=path, t=start)
        i = j+1


def net_at_bps(items, bps):
    equity = ONE
    for t in items:
        equity *= 1+(t["gross"]+t["fundingPct"]-t["cost"]*bps/7)/100
    return 100*(equity-1)


def stats(items):
    peak = marked_peak = nav = gross = before = stress = ONE
    drawdown = close_dd = ZERO
    for t in items:
        for factor in t["path"]:
            marked = nav*factor
            marked_peak = max(marked_peak, marked)
            close_dd = min(close_dd, marked/marked_peak-1)
        nav *= t["path"][-1]
        peak = max(peak, nav)
        drawdown = min(drawdown, nav/peak-1)
        gross *= 1+t["gross"]/100
        before *= 1+(t["gross"]-t["cost"])/100
        stress *= 1+(t["net"]-t["cost"])/100
    return dict(count=len(items), returnPct=100*(nav-1), stressed=100*(stress-1),
                gross=100*(gross-1), beforeFunding=100*(before-1), closeDD=100*close_dd,
                drawdown=100*drawdown, fundingCount=sum(t["fundingCount"] for t in items),
                fundingMissing=0, fundingPct=sum(t["fundingPct"] for t in items),
                zeroCost=net_at_bps(items, ZERO), noSlip=net_at_bps(items, D(5)))


def compare(actual, expected, location, tol):
    for key, value in actual.items():
        if key in ("path", "t"):
            continue
        other = expected[key]
        if isinstance(value, str):
            assert value == other, (location, key, value, other)
        else:
            assert abs(value-D(other)) <= tol, (location, key, value, other)


def main():
    if not __debug__:
        raise SystemExit("Do not disable assertions for this audit.")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("data", type=Path)
    parser.add_argument("--ledger", type=Path, default=ROOT/"research"/"intraday-trades.csv")
    parser.add_argument("--report", type=Path, default=ROOT/"intraday-report.js")
    args = parser.parse_args()
    source = json.loads(read_text(args.data), parse_float=D)
    assert source["step"] == STEP and source["market"] == "perp" and not source["errors"]
    bars = [Bar(*r) for r in source.pop("rows")]
    assert all(v.t == bars[0].t+i*STEP for i, v in enumerate(bars))
    end = bars[-1].t + STEP
    fund = {t: D(rate)*mark for t, rate, mark in source["funding"]}
    assert len(fund) == len(source["funding"])
    assert all(t in fund for t in range(START, end, DAY//3))
    report = json.loads(read_text(args.report).split("=", 1)[1].split(";", 1)[0], parse_float=D)
    assert report["from"] == START and report["to"] == end
    expected = list(csv.DictReader(read_text(args.ledger).splitlines()))
    assert {t["tf"] for t in expected} == set(RULES)
    variants = {"base": report["frames"], "filtered": report["filtered"]}
    assert {t["variant"] for t in expected} == set(variants)
    for tf, (n, _, _) in RULES.items():
        rows = combine(bars, n)
        for variant, frame in variants.items():
            result = list(replay(rows, tf, fund, variant == "filtered"))
            records = [r for r in expected if r["tf"] == tf and r["variant"] == variant]
            for t, row in zip(result, records):
                compare(t, row, (variant, tf, t["entryTime"]), D("1e-8"))
            assert len(result) == len(records), (variant, tf, len(result), len(records))
            for group in ("phases", "years"):
                for key, period in frame[tf][group].items():
                    subset = [t for t in result if period["from"] <= t["t"] < period["to"]]
                    for side, label in [(0, "all"), (1, "long"), (-1, "short")]:
                        sample = [t for t in subset if not side or side == t["side"]]
                        where = (variant, tf, key, label)
                        s = stats(sample)
                        compare(s, period[label], where, D("0.00000051"))
                        threshold = period[label]["breakEvenBps"]
                        if s["zeroCost"] <= 0:
                            assert threshold is None, where
                        else:
                            margin = D("0.00000051")
                            assert net_at_bps(sample, threshold-margin) >= 0, where
                            assert net_at_bps(sample, threshold+margin) <= 0, where
            s = stats(result)
            print(f"{variant} {tf}: {s['count']} trades, {s['fundingCount']} settlements, "
                  f"{s['returnPct']:+.6f}% net, {s['closeDD']:.6f}% close drawdown")


if __name__ == "__main__":
    main()
