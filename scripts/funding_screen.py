"""Reproduce BTCUSDT's 216 funding-event trials using 5m candles and NumPy.

Run from the repository root (Python 3.10+, NumPy):

    python3 -B scripts/funding_screen.py ../intraday-data.json --out ../screen.json

2023–24 development and 2025 confirmation are both selection data. No
period outside those dates is used to score or select the rules. All dates
are UTC. The three frames are distinct delays following the same event and
must not be counted as three independent sources of evidence.

Each parameter vector is [threshold index, direction, gate, holding periods].
A threshold pair is in basis points per settlement, strict on both sides.
For each 00:00, 08:00 or 16:00 settlement at T, enter at T + one full
5m/15m/1h candle, exit at T + 8h, 16h or 24h. The actual holding time is
shorter than the nominal horizon by the entry delay. Flat at the study
boundaries. No forced stops, leverage above 1x, overlapping positions or
synthetic reinvestment of funding while a trade remains open.

Gates:
    any       no price filter
    confirm   first candle after T moves in the candidate direction
    follow    previous 8h candle moves in the candidate direction
    fade      previous 8h candle moves against the candidate direction

Metrics are percentages. net, profit (gross), stress and less (drop the
best trade) are compounded returns. cash is the simple sum of funding
effects in percentage points of trade entry equity. dd uses closed trades,
not the intra-position path. year23/year24 are entry cohorts only.
"""
import argparse
import gzip
import itertools
import json
from pathlib import Path

import numpy as np


STEP = 300_000
SLOT = 96  # 5m candles per 8h settlement
START = 1_672_531_200_000  # 2023-01-01
YEAR24 = 1_704_067_200_000
CUT = 1_735_689_600_000    # 2025-01-01
END = 1_767_225_600_000    # 2026-01-01, exclusive
FEE = 0.0005
SLIP = 0.0002
THRESHOLDS_BP = [(0, 1), (-0.2, 2)]
FRAMES = {"5m": 1, "15m": 3, "1h": 12}
GRID = list(itertools.product(
    range(2), ("long", "short", "both"), ("any", "confirm", "follow", "fade"), (1, 2, 3)
))


def prepare(path):
    opener = gzip.open if path.suffix == ".gz" else open
    with opener(path, "rt", encoding="utf-8") as src:
        data = json.load(src)
    if data["tf"] != "5m" or data["market"] != "perp" or data["step"] != STEP:
        raise ValueError("Expected BTCUSDT perpetual 5m data")
    candles = np.asarray([row for row in data["rows"] if START <= row[0] < END])
    sessions = np.asarray([
        [*row, stamp] for row, stamp in zip(data["funding"], data["fundingRawTimes"], strict=True)
        if START <= row[0] < END
    ])
    if (len(candles) != (END - START) // STEP or candles[0, 0] != START
            or not np.all(np.diff(candles[:, 0]) == STEP)
            or not np.all(np.isfinite(candles)) or not np.all(candles[:, 1:5] > 0)):
        raise ValueError("Missing, nonpositive or invalid candles")
    if (len(sessions) != len(candles) // SLOT
            or not np.array_equal(sessions[:, 0], candles[::SLOT, 0])
            or not np.all(np.isfinite(sessions)) or not np.all(sessions[:, 2] > 0)
            or not np.all(sessions[:, 3] >= sessions[:, 0])
            or not np.all(sessions[:, 3] < sessions[:, 0] + STEP)):
        raise ValueError("Missing or delayed funding data")
    return candles, sessions


def simulate(bars, sessions, delay, params):
    pair, mode, gate, hold = params
    low, high = THRESHOLDS_BP[pair]
    trades = []
    last_exit = -1
    for i, (time, rate, _, published) in enumerate(sessions):
        k = i * SLOT
        e = k + delay
        if e <= last_exit:
            continue
        if rate < low / 10000 and mode != "short":
            side = 1
        elif rate > high / 10000 and mode != "long":
            side = -1
        else:
            continue
        j = (i + hold) * SLOT
        # Do not use confirmation prices to settle a development trade.
        if j >= len(bars) or (time < CUT and bars[j, 0] >= CUT):
            continue
        if gate == "confirm" and side * (bars[e - 1, 4] - bars[k, 1]) <= 0:
            continue
        if gate in ("follow", "fade"):
            if i == 0:
                continue
            change = bars[k - 1, 4] - bars[k - SLOT, 1]
            if (1 if gate == "follow" else -1) * side * change <= 0:
                continue
        if not published < bars[e, 0] < bars[j, 0]:
            raise ValueError("Funding must be observed strictly before the entry")
        entry, exit_price = bars[e, 1], bars[j, 1]
        gross = side * (exit_price / entry - 1)
        cost = (FEE + SLIP) * (1 + exit_price / entry)
        # An entry after T receives no T funding. At the exit open, the
        # simulated position closes immediately AFTER that settlement.
        held = sessions[i + 1:i + hold + 1]
        cash = -side * np.dot(held[:, 1], held[:, 2]) / entry
        net = gross - cost + cash
        trades.append((bars[e, 0], bars[j, 0], side, entry, exit_price, gross, cost, cash, net))
        last_exit = j
    return trades


def compound(returns):
    return float((np.prod(1 + returns) - 1) * 100)


def analyze(trades):
    if not trades:
        return dict(n=0, net=0, stress=0, less=0, dd=0, avg=0, profit=0,
                    cash=0, year23=0, year24=0, long=0, short=0)
    data = np.array(trades)
    stamp = data[:, 0]
    net = data[:, -1]
    equity = np.cumprod(np.r_[1, 1 + net])
    peak = np.maximum.accumulate(equity)
    return dict(
        n=len(trades), net=compound(net),
        stress=compound(net - data[:, -3]),  # funding is unchanged
        less=compound(np.delete(net, net.argmax())),
        dd=float(100 * min(equity / peak - 1)),
        avg=float(net.mean() * 100),
        profit=compound(data[:, -4]),
        cash=float(100 * data[:, -2].sum()),
        year23=compound(net[stamp < YEAR24]),
        year24=compound(net[(stamp >= YEAR24) & (stamp < CUT)]),
        long=int((data[:, 2] == 1).sum()), short=int((data[:, 2] == -1).sum()),
    )


def evaluate(bars, sessions, delay):
    trials = []
    for p in GRID:
        rows = simulate(bars, sessions, delay, p)
        dev = analyze([row for row in rows if row[0] < CUT])
        val = analyze([row for row in rows if row[0] >= CUT])
        eligible = (dev["n"] >= 45 and min(
            dev["year23"], dev["year24"], dev["stress"], dev["less"]) > 0)
        confirmed = eligible and val["n"] >= 15 and min(val["stress"], val["less"]) > 0
        # Ranking uses only the development period. Stable ties retain grid order.
        rank = dev["stress"] / max(1, -dev["dd"]) * min(dev["n"] / 90, 1)
        trials.append(dict(p=p, train=dev, val=val, total=analyze(rows), rank=rank,
                           eligible=eligible, confirmed=confirmed))
    trials.sort(key=lambda z: z["rank"], reverse=True)
    passing = [s for s in trials if s["confirmed"]]
    return dict(tested=len(trials), eligible=sum(t["eligible"] for t in trials),
                confirmed=len(passing), selected=passing[0] if passing else None, trials=trials)


def main():
    parser = argparse.ArgumentParser(description="Run the 2023–2025 funding-event screen")
    parser.add_argument("snapshot", type=Path)
    parser.add_argument("--out", type=Path, help="Write all trial metrics as JSON")
    args = parser.parse_args()
    bars, sessions = prepare(args.snapshot)
    frames = {tf: evaluate(bars, sessions, delay) for tf, delay in FRAMES.items()}
    report = dict(start=START, confirmationStart=CUT, endExclusive=END,
                  fee=FEE, slip=SLIP, thresholdsBp=THRESHOLDS_BP,
                  tested=sum(f["tested"] for f in frames.values()), frames=frames)
    if args.out:
        args.out.write_text(json.dumps(report, allow_nan=False, separators=(",", ":")) + "\n",
                            encoding="utf-8")
    for tf, result in frames.items():
        print(tf, "tested", result["tested"], "eligible", result["eligible"],
              "confirmed", result["confirmed"])
        best = result["selected"]
        if best:
            print(" ", best["p"])
            for name in ("train", "val", "total"):
                s = best[name]
                print(f"  {name} n={s['n']} net={s['net']:.6f}% stress={s['stress']:.6f}% "
                      f"less={s['less']:.6f}% realized DD={s['dd']:.6f}%")


if __name__ == "__main__":
    main()
