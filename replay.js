/* Closed, consecutive numeric [openTimeMs, open, high, low, close, volume] rows.
   Results are in percentage points. No leverage or interest. */
(function (root) {
  "use strict";
  const empty = () => ({fundingPct:0, fundingCount:0, fundingMissing:0});
  function accrue(total, flow) {
    total.fundingPct += flow.fundingPct;
    total.fundingCount += flow.fundingCount;
    total.fundingMissing += flow.fundingMissing;
  }
  function runBacktest(rows, {strategy = "breakout", fee = 5, slip = 2, oos = false,
                              market = "spot", funding = []} = {}) {
    if (strategy !== "breakout" && strategy !== "ema") throw Error("전략을 확인하세요.");
    if (![fee, slip].every(x => Number.isFinite(x) && x >= 0 && x < 10000))
      throw Error("편도 비용은 각각 0 이상 10000bp 미만으로 입력하세요.");
    const warmup = strategy === "breakout" ? 21 : 50;
    const start = oos ? Math.floor(rows.length * 7 / 10) : warmup;
    if (start < warmup || start >= rows.length) {
      const minimum = oos ? Math.ceil(warmup * 10 / 7) : warmup + 1;
      throw Error("이 설정에는 마감된 봉이 최소 " + minimum + "개 필요합니다.");
    }
    const step = rows[1][0] - rows[0][0];
    rows.forEach(([time, o, h, l, c], i) => {
      if (!Number.isSafeInteger(time) || step <= 0 || (i && time - rows[i-1][0] !== step) ||
          ![o,h,l,c].every(Number.isFinite) || l <= 0 || l > Math.min(o,c) || h < Math.max(o,c))
        throw Error("캔들 가격이나 시간 간격을 확인하세요.");
    });
    fee /= 10000;
    slip /= 10000;
    const buy = price => price * (1+slip) * (1+fee);
    const sell = price => price * (1-slip) * (1-fee);
    const baseUnits = 1 / buy(rows[start][1]);
    const model = typeof BTCModel !== "undefined" ? BTCModel :
      typeof require === "function" ? require("./model.js") : null;
    const fundingAt = market === "perp" ? model.createFunding(funding) : empty;
    const holdFunding = empty(), total = empty();
    let paid, exhaustedAt = null, holdExhaustedAt = null;
    let cash = 1, peak = 1, units = 0, worst = 0, entryTime, entry;
    const equity = [0], benchmark = [0], trades = [];
    let fast = 0, slow = 0;
    function settle(exitTime, price, forced) {
      const proceeds = Math.max(0, units * sell(price) + cash * paid.fundingPct/100);
      if (proceeds === 0) exhaustedAt = exitTime;
      trades.push({entryTime, exitTime, entry, exit: price*(1-slip), ret: (proceeds/cash-1)*100,
                   forced, ...paid});
      accrue(total, paid);
      cash = proceeds;
      units = 0;
    }
    for (let i = 1; i < rows.length; ++i) {
      const [now, opening,,, closing] = rows[i];
      const signalClose = rows[i-1][4];
      if (strategy === "ema") {
        if (i === 20) fast = rows.slice(0,20).reduce((s,r) => s+r[4], 0)/20;
        else if (i > 20) fast += (signalClose-fast)*(2/21);
        if (i === 50) slow = rows.slice(0,50).reduce((s,r) => s+r[4], 0)/50;
        else if (i > 50) slow += (signalClose-slow)*(2/51);
      }
      if (i < start) continue;
      let wantLong;
      if (strategy === "ema") wantLong = fast > slow;
      else if (units) wantLong = signalClose >= Math.min(...rows.slice(i-11,i-1).map(r => r[3]));
      else wantLong = signalClose > Math.max(...rows.slice(i-21,i-1).map(r => r[2]));
      if (units && !wantLong) settle(now, opening, false);
      else if (!units && wantLong && cash > 0) {
        entryTime = now;
        entry = opening*(1+slip);
        units = cash / buy(opening);
        paid = empty();
      }
      // Use actual BTC quantity (capital / all-in buy price). Funding does not
      // resize the position. A UTC tick at a new entry or an exit is excluded.
      if (units) accrue(paid, fundingAt(now === entryTime ? now : now-1, now+step, cash/units, 1));
      if (holdExhaustedAt == null) {
        accrue(holdFunding, fundingAt(i === start ? now : now-1, now+step, 1/baseUnits, 1));
      }
      const last = i === rows.length-1;
      // With years of funding, even an initially 1x fixed-quantity long can
      // exhaust its capital. Do not let a zero balance recover without deposits.
      if (units && (last || units*closing + cash*paid.fundingPct/100 <= 0)) {
        settle(now+step, closing, true);
      }
      const nav = units ? units*closing + cash*paid.fundingPct/100 : cash;
      peak = Math.max(peak, nav);
      worst = Math.min(worst, nav/peak-1);
      equity.push((nav-1)*100);
      const held = baseUnits*(last ? sell(closing) : closing) + holdFunding.fundingPct/100;
      if (holdExhaustedAt == null && held <= 0) holdExhaustedAt = now+step;
      benchmark.push(holdExhaustedAt == null ? (held-1)*100 : -100);
    }
    const count = trades.length;
    return {ret: equity.at(-1), hold: benchmark.at(-1), mdd: worst*100,
            win: count ? trades.filter(t => t.ret > 0).length/count*100 : null,
            count, equity, benchmark, trades, ...total, holdFunding, exhaustedAt,
            holdExhaustedAt, startTime: rows[start][0],
            endTime: rows.at(-1)[0]+step, bars: rows.length-start};
  }
  root.runBacktest = runBacktest;
})(typeof window !== "undefined" ? window : globalThis);
