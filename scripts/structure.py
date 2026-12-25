"""Price action and a fixed reference range. Input is chronological CLOSED bars only."""
from datetime import datetime, timedelta, timezone
from statistics import fmean, median

KST = timezone(timedelta(hours=9))


def stamp(ts):
    return datetime.fromtimestamp(ts, KST).isoformat(timespec="seconds")


def smooth(values, length, weight):
    if len(values) < length:
        return None
    result = fmean(values[:length])
    for value in values[length:]:
        result += weight * (value - result)
    return result


def indicators(rows):
    prices = [r[4] for r in rows]
    moves = [b-a for a, b in zip(prices, prices[1:])]
    tr = [rows[0][2]-rows[0][3]]
    tr += [max(b[2], a[4])-min(b[3], a[4]) for a, b in zip(rows, rows[1:])]
    gain = smooth([max(m, 0) for m in moves], 14, 1/14)
    loss = smooth([max(-m, 0) for m in moves], 14, 1/14)
    vols = [r[5] for r in rows[-21:-1]]
    base = median(vols) if len(vols) == 20 and None not in vols else None
    return {
        "ema20": smooth(prices, 20, 2/21),
        "ema50": smooth(prices, 50, 2/51),
        "ema20_three_bars_ago": smooth(prices[:-3], 20, 2/21),
        "rsi14": 100*gain/(gain+loss) if gain or loss else None,
        "atr14": smooth(tr, 14, 1/14),
        "volume_vs_prev20_median": rows[-1][5]/base if base and rows[-1][5] is not None else None,
    }


def swings(rows):
    # Require two later closed bars. Do not count a plateau as several pivots.
    recent = rows[-80:]
    def points(column, sign):
        px = [bar[column] for bar in recent]
        return [(recent[i][0], px[i]) for i in range(2, len(px)-2)
                if all(sign*(px[i]-px[i+j]) > 0 for j in (-2,-1,1,2))][-2:]
    highs, lows = points(2, 1), points(3, -1)
    trend = "insufficient"
    if len(highs) == len(lows) == 2:
        h = highs[1][1] - highs[0][1]
        l = lows[1][1] - lows[0][1]
        trend = "rising" if h > 0 and l > 0 else "falling" if h < 0 and l < 0 else "mixed"
    def tagged(pair):
        return [[stamp(t), v] for t, v in pair]
    return {"structure": trend, "highs_open_kst": tagged(highs), "lows_open_kst": tagged(lows)}


def event(row, low, high):
    _, _, h, l, c, _ = row
    if c > high:
        return "close_above"
    if c < low:
        return "close_below"
    if h > high and l < low:
        return "both_wicks"
    if h > high:
        return "upper_wick"
    if l < low:
        return "lower_wick"
    return "inside"


def snapshot(rows, step):
    last = rows[-1]
    cutoff = last[0] + step
    result = dict(bars=len(rows), close_kst=stamp(cutoff), next_close_kst=stamp(cutoff+step),
                  last_ohlcv=list(last[1:]), previous_close=rows[-2][4] if len(rows)>1 else None,
                  **swings(rows), **indicators(rows))
    if len(rows) >= 21:
        window = rows[-21:-1]
        support = min(window, key=lambda x: x[3])
        resistance = max(window, key=lambda x: x[2])
        low, high = support[3], resistance[2]
        result["prior20"] = dict(low=low, high=high, low_open_kst=stamp(support[0]),
                                 high_open_kst=stamp(resistance[0]),
                                 event=event(last, low, high) if high>low else "flat",
                                 crossed_both=last[2]>high and last[3]<low)
    return result


def follow(rows, step, anchor, low, high):
    """Audit the first three closes after a past analysis, never recenter the thresholds."""
    if not 0 < low < high:
        raise ValueError("require positive levels with low < high")
    try:
        i = next(i for i, r in enumerate(rows) if r[0]+step == anchor)
    except StopIteration:
        raise ValueError("the specified analysis close is absent from this timeframe") from None
    def item(r):
        return dict(close_kst=stamp(r[0]+step), price=r[4], event=event(r, low, high))
    after = [item(r) for r in rows[i+1:i+4]]
    return dict(low=low, high=high, original=item(rows[i]), subsequent=after,
                pending=3-len(after))
