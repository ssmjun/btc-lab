"""Independent BTCUSDT settlement-long audit. Python 3.10+, standard library.

    python3 -B tests/funding_event.py ../prior-bars.json ../intraday-data.json \
        --ledger research/event-trades.csv --out ../event-check.json

No JavaScript, fitted parameters or precomputed returns are imported. Trade
one BTC at a time and divide by its entry price for 1x exposure. Each cohort
compounds the complete paths of positions opened in its UTC date range, even
when a position crosses a year boundary. Percentages include both sides of
hypothetical execution at each 5m close and actual execution at exit opens.
Funding is unchanged when doubling fees and slippage.
"""
import argparse
import csv
import gzip
import json
from dataclasses import dataclass, field
from datetime import datetime, timezone
from decimal import Decimal as D, getcontext
from pathlib import Path
from typing import NamedTuple

getcontext().prec = 36
STEP = 300_000
SLOT = 8 * 3_600_000
DAY = 3 * SLOT
FEE, SLIP = D("0.0005"), D("0.0002")
THRESHOLD = D("-0.00002")
DELAYS = {"5m": STEP, "15m": 3 * STEP, "1h": 12 * STEP}


def jan(year):
    return int(datetime(year, 1, 1, tzinfo=timezone.utc).timestamp()) * 1000


START, SPLIT = jan(2020), jan(2023)


class Bar(NamedTuple):
    op: D
    close: D
    liquid: bool


class Payment(NamedTuple):
    published: int
    rate: D
    cash: D
    proxy: bool


def read_inputs(prior, recent):
    bars, payments = {}, {}
    # Use only the last eight hours of warm-up before the very first event.
    # The second file's warm-up duplicates the end of the first file.
    for path, start, first in [(prior, START, START - SLOT), (recent, SPLIT, SPLIT)]:
        opener = gzip.open if path.suffix == ".gz" else open
        with opener(path, "rt", encoding="utf8") as f:
            data = json.load(f, parse_float=str)
        assert data["market"] == "perp" and data["tf"] == "5m"
        assert data["step"] == STEP and not data["errors"]
        end = data["asof"]
        assert end % STEP == 0
        if start == START:
            assert end == SPLIT
        else:
            assert jan(2026) < end <= jan(2027)
        file_start = data["rows"][0][0]
        assert file_start <= first and file_start % SLOT == 0
        expected = first
        for t, op, _, _, close, vol, _ in data.pop("rows"):
            if t < first:
                continue
            assert t == expected and t not in bars, (path, t, expected)
            op, close, vol = D(op), D(close), D(vol)
            assert op > 0 and close > 0 and vol >= 0, (path, t)
            bars[t] = Bar(op, close, vol > 0)
            expected += STEP
        assert expected == end, (path, expected, end)
        funding_start = data["funding"][0][0]
        assert file_start <= funding_start <= start and funding_start % SLOT == 0
        slots = range(funding_start, end, SLOT)
        proxies = set(data["markFallbackTimes"])
        assert proxies.issubset(slots) and len(proxies) == data["markFallbackCount"]
        for t, event, raw in zip(slots, data["funding"],
                                 data["fundingRawTimes"], strict=True):
            ts, rate, mark = event
            assert ts == t and t <= raw < t + STEP, (path, t)
            if t < start:
                continue
            assert t not in payments
            assert D(mark) > 0 and abs(D(rate)) < 1
            payments[t] = Payment(raw, D(rate), -D(rate) * D(mark), t in proxies)
    return bars, payments, end


@dataclass
class Position:
    entry_ms: int
    entry: D
    due: int
    cash: D = D(0)
    charges: int = 0
    proxies: int = 0
    marks: list = field(default_factory=list)
    exit_ms: int = 0
    price: D = D(0)
    active: bool = False

    def mark(self, price):
        # Equity in USDT for a one-BTC long after a hypothetical market exit.
        self.price = price
        self.marks.append(price + self.cash - (price + self.entry) * (FEE + SLIP))

    def ledger_row(self):
        turnover = (self.entry + self.price) / self.entry
        return dict(entry_ms=self.entry_ms, exit_ms=self.exit_ms, entry=self.entry,
                    exit=self.price, gross_pct=100 * (self.price / self.entry - 1),
                    fee_pct=100 * FEE * turnover, slip_pct=100 * SLIP * turnover,
                    funding_pct=100 * self.cash / self.entry,
                    net_pct=100 * (self.marks[-1] / self.entry - 1))


def replay(bars, payments, end, delay):
    pos = None
    for t in range(START, end, STEP):
        bar = bars[t]
        if pos is None:
            if t % SLOT != delay or not bar.liquid:
                continue
            event = t - delay
            signal = payments[event]
            if signal.published >= t or signal.rate >= THRESHOLD:
                continue
            if bars[event - STEP].close <= bars[event - SLOT].op:
                continue
            pos = Position(t, bar.op, event + DAY)
        elif t in payments:
            # Funding settles before any exit at this timestamp. A zero-volume
            # exit bar keeps the position open until the next tradable open.
            pos.cash += payments[t].cash
            pos.charges += 1
            pos.proxies += int(payments[t].proxy)
        if t >= pos.due and bar.liquid:
            assert pos.charges == 3 + (t - pos.due) // SLOT
            pos.mark(bar.op)
            pos.exit_ms = t
            yield pos
            pos = None
        else:
            pos.mark(bar.close)
    if pos is not None:
        pos.active = True
        pos.exit_ms = end
        yield pos


def stats(items):
    nav = stress = peak = D(1)
    dd = D(0)
    for item in items:
        qty = nav / item.entry
        for value in item.marks:
            marked = qty * value
            peak = max(peak, marked)
            dd = min(dd, marked / peak - 1)
        nav = qty * item.marks[-1]
        extra = (item.entry + item.price) * (FEE + SLIP)
        stress *= (item.marks[-1] - extra) / item.entry
    return dict(n=len(items), net=float(100 * (nav - 1)), doubled=float(100 * (stress - 1)),
                dd5m=float(100 * dd), fundingCount=sum(p.charges for p in items),
                proxyCount=sum(p.proxies for p in items), active=sum(p.active for p in items))


def compare_ledger(items, rows, tf):
    expected = [r for r in rows if r["strategy"] == "settlement"
                and r["tf"] == tf]
    assert len(expected) == len(items), (tf, len(expected), len(items))
    for pos, row in zip(items, expected, strict=True):
        assert row["side"] == "long", (tf, pos.entry_ms, row["side"])
        assert row["status"] == ("open" if pos.active else "closed"), (tf, pos.entry_ms, row["status"])
        for key, actual in pos.ledger_row().items():
            assert abs(D(row[key]) - actual) <= D("1e-8"), (
                tf, pos.entry_ms, key, row[key], actual)


def main():
    if not __debug__:
        raise SystemExit("Run without -O to enable audit assertions")
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("prior", type=Path)
    parser.add_argument("recent", type=Path)
    parser.add_argument("--ledger", type=Path)
    parser.add_argument("--out", type=Path)
    args = parser.parse_args()
    bars, payments, end = read_inputs(args.prior, args.recent)
    periods = {"2020-22": (START, SPLIT), "2023-24": (SPLIT, jan(2025)),
               "2025": (jan(2025), jan(2026)), "2026": (jan(2026), end),
               "2023-26": (SPLIT, end), "2020-26": (START, end)}
    if args.ledger:
        with args.ledger.open(encoding="utf-8-sig", newline="") as f:
            rows = list(csv.DictReader(f))
    results = {}
    for tf, delay in DELAYS.items():
        items = list(replay(bars, payments, end, delay))
        if args.ledger:
            compare_ledger(items, rows, tf)
        results[tf] = {}
        for cohort, (a, b) in periods.items():
            s = stats([p for p in items if a <= p.entry_ms < b])
            results[tf][cohort] = s
            print(f"{tf:>3} {cohort:<7} n={s['n']:3d} net={s['net']:+.6f}% "
                  f"doubled={s['doubled']:+.6f}% 5m DD={s['dd5m']:.6f}% "
                  f"payments={s['fundingCount']} proxies={s['proxyCount']} active={s['active']}")
    if args.out:
        args.out.write_text(json.dumps(results, allow_nan=False, indent=2) + "\n", encoding="utf8")


if __name__ == "__main__":
    main()
