"""Fixed short-only BTCUSDT screen on the 2023–25 selection sample.

    python3 -B scripts/short_screen.py ../intraday-data.json --out ../shorts.json

p = [regime hours, decline percent, trigger, holding hours]. A decline
of at least 2% or 4% over 24h or 72h must already exist at the start
of the 6h setup window. All signals require a bearish closed candle.

* failure: swept the prior 6h high but closed below that high.
* break: closed below the prior 6h low with >1.5x prior 6h mean volume.
* reversal: prior close >=1% above prior 6h low, then closed below
  the prior 1h low.

The ranges exclude the signal candle. Enter the next open, exit the
open after 2/6/12h. No overlapping positions or same-open reentries.
A zero-volume entry cannot fill, a zero-volume exit waits for trading
to resume. Fees and slippage on both fills, funding in (entry, exit].
Flat at the selection boundaries. 2025 is used for rule selection.
"""
import argparse
import gzip
import itertools
import json
from pathlib import Path

import numpy as np

from funding_screen import START, CUT, END, FEE, SLIP, STEP, SLOT, FRAMES, analyze

HOUR = 12
WARMUP = START - 7 * 24 * HOUR * STEP
GRID = list(itertools.product((24, 72), (2, 4), ("failure", "break", "reversal"), (2, 6, 12)))


def prepare(path):
    opener = gzip.open if path.suffix == ".gz" else open
    with opener(path, "rt", encoding="utf-8") as src:
        data = json.load(src)
    if data["tf"] != "5m" or data["market"] != "perp" or data["step"] != STEP:
        raise ValueError("Expected BTCUSDT perpetual 5m data")
    bars = np.asarray([r for r in data["rows"] if WARMUP <= r[0] < END])
    sessions = np.asarray([r for r in data["funding"] if START <= r[0] < END])
    if (not np.array_equal(bars[:, 0], np.arange(WARMUP, END, STEP))
            or not np.all(np.isfinite(bars)) or not np.all(bars[:, 1:5] > 0)
            or not np.all(bars[:, 5] >= 0)):
        raise ValueError("Invalid candles")
    if (not np.array_equal(sessions[:, 0], np.arange(START, END, STEP * SLOT))
            or not np.all(np.isfinite(sessions)) or not np.all(sessions[:, 2] > 0)):
        raise ValueError("Invalid funding")
    return bars, sessions


def candidates(bars, tf, p):
    """All next-open indices in the original aligned 5m array, before fill checks."""
    width = FRAMES[tf]
    hours, pct, trigger, _ = p
    if bars[0, 0] % (width * STEP):
        raise ValueError("Align the first 5m row to the selected timeframe")
    # For the signal opening at k the setup is [k-72,k), regime ends at k-73.
    lookback = 6 * HOUR
    k = np.arange(lookback + hours * HOUR + width, len(bars) - width, width)
    close = bars[:, 4]
    base = k - lookback - 1
    falling = close[base] <= close[base - hours * HOUR] * (1 - pct / 100)
    k = k[falling & (close[k + width - 1] < bars[k, 1])]
    end = close[k + width - 1]

    def window(column, length, at):
        return np.lib.stride_tricks.sliding_window_view(bars[:, column], length)[at]

    if trigger == "failure":
        high = window(2, lookback, k - lookback).max(axis=1)
        hit = (window(2, width, k).max(axis=1) > high) & (end < high)
    elif trigger == "break":
        low = window(3, lookback, k - lookback).min(axis=1)
        vol = window(5, lookback, k - lookback).mean(axis=1) * width
        hit = (end < low) & (window(5, width, k).sum(axis=1) > 1.5 * vol)
    elif trigger == "reversal":
        low = window(3, lookback, k - lookback).min(axis=1)
        floor = window(3, HOUR, k - HOUR).min(axis=1)
        hit = (close[k - 1] >= 1.01 * low) & (end < floor)
    else:
        raise ValueError(trigger)
    return k[hit] + width


def simulate(bars, sessions, entries, hold):
    trades = []
    last_exit = -1
    for e in entries:
        if e <= last_exit or bars[e, 0] < START or bars[e, 5] == 0:
            continue
        j = e + hold * HOUR
        while j < len(bars) and bars[j, 5] == 0:
            j += 1
        if j >= len(bars) or bars[e, 0] < CUT <= bars[j, 0]:
            continue
        entry, exit_price = bars[e, 1], bars[j, 1]
        gross = 1 - exit_price / entry
        cost = (FEE + SLIP) * (1 + exit_price / entry)
        a, b = np.searchsorted(sessions[:, 0], bars[[e, j], 0], side="right")
        cash = np.dot(sessions[a:b, 1], sessions[a:b, 2]) / entry
        net = gross - cost + cash
        trades.append((bars[e, 0], bars[j, 0], -1, entry, exit_price, gross, cost, cash, net))
        last_exit = j
    return trades


def evaluate(bars, sessions, tf):
    trials = []
    signals = {}
    for p in GRID:
        if p[:-1] not in signals:
            signals[p[:-1]] = candidates(bars, tf, p)
        rows = simulate(bars, sessions, signals[p[:-1]], p[-1])
        dev = analyze([row for row in rows if row[0] < CUT])
        val = analyze([row for row in rows if row[0] >= CUT])
        eligible = dev["n"] >= 45 and min(
            dev["year23"], dev["year24"], dev["stress"], dev["less"]) > 0
        confirmed = eligible and val["n"] >= 15 and min(val["stress"], val["less"]) > 0
        rank = dev["stress"] / max(1, -dev["dd"]) * min(dev["n"] / 90, 1)
        trials.append(dict(p=p, train=dev, val=val, total=analyze(rows), rank=rank,
                           eligible=eligible, confirmed=confirmed))
    trials.sort(key=lambda z: z["rank"], reverse=True)
    passing = [s for s in trials if s["confirmed"]]
    selected = passing[0] if passing else None
    times = [] if not selected else [int(bars[i, 0]) for i in signals[selected["p"][:-1]]
                                     if bars[i, 0] >= START]
    return dict(tested=len(trials), eligible=sum(t["eligible"] for t in trials),
                confirmed=len(passing), selected=selected, candidateTimes=times, trials=trials)


def main():
    parser = argparse.ArgumentParser(description="Short-only 2023–25 selection screen")
    parser.add_argument("snapshot", type=Path)
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    bars, sessions = prepare(args.snapshot)
    frames = {tf: evaluate(bars, sessions, tf) for tf in FRAMES}
    report = dict(start=START, confirmationStart=CUT, endExclusive=END, fee=FEE, slip=SLIP,
                  tested=sum(f["tested"] for f in frames.values()), frames=frames)
    if args.out:
        args.out.write_text(json.dumps(report, allow_nan=False, separators=(",", ":")) + "\n",
                            encoding="utf-8")
    for tf, f in frames.items():
        print(tf, "tested", f["tested"], "eligible", f["eligible"],
              "confirmed", f["confirmed"], "selected", f["selected"])


if __name__ == "__main__":
    main()
