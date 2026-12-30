/* Interpret one completed timeframe. The caller supplies Flow.read at that
   exact close and the price change over the hour ending at the same time. */
(function (root, build) {
  'use strict'
  if (typeof module === 'object' && module.exports) module.exports = build()
  else root.Insights = build()
})(globalThis, function () {
  'use strict'
  const periods = [20,60,120,240], hour = 3600000
  const num = Number.isFinite
  const price = x => num(x) && x > 0
  const percent = x => num(x) && x >= 0 && x <= 100
  const closed = b => b && price(b.close) && b.closed !== false && b.confirmed !== false && b.isClosed !== false
  const side = d => d > 0 ? '위' : '아래'
  const direction = d => d > 0 ? '상승' : '하락'
  const strength = p => p >= 55 ? 1 : p <= 45 ? -1 : 0
  const threshold = x => Math.abs(x) < 0.005 ? 0 : Math.sign(x)

  // These are display bands relative to this timeframe's volatility,
  // not historical probabilities or estimates of the next move.
  function averages(b, prev, mode, fmt) {
    const byPeriod = {}
    for (const n of periods) {
      const key = 'ma' + n, ma = b[key]
      if (!price(ma)) {
        byPeriod[n] = '계산할 봉이 부족합니다'
        continue
      }
      const d = b.close - ma
      const crossed = price(prev?.[key]) && d*(prev.close-prev[key]) < 0
      const distance = price(b.atr) ? Math.abs(d)/b.atr : null
      byPeriod[n] = !d ? '종가가 선과 일치 · 방향 대기' :
        crossed ? (d > 0 ? '상향 돌파 후 지지 확인' : '하향 이탈 후 회복 확인') :
        distance !== null && distance <= 0.25 ? (d > 0 ? '근접 · 지지 확인' : '근접 · 저항 확인') :
        distance >= 2 ? (d > 0 ? '위로 큰 이격 · 눌림 주의' : '아래로 큰 이격 · 반등 주의') :
        d > 0 ? '눌릴 때 지지 후보' : '반등할 때 저항 후보'
    }

    const ma = b.ma20
    let moving = '20선이 형성되면 변동폭에 비해 가격이 얼마나 떨어져 있는지 확인할 수 있습니다.'
    if (price(ma)) {
      const d = b.close - ma, line = mode + ' 20(' + fmt(ma) + ')'
      const dist = price(b.atr) ? Math.abs(d)/b.atr : null
      const measure = dist == null ? '' : ' ' + dist.toFixed(2) + ' ATR'
      if (!d || (dist !== null && dist <= 0.25)) {
        moving = '종가가 ' + line + ' 부근입니다. 한 번의 교차보다 다음 종가가 어느 쪽에 머무는지 보세요.'
      } else {
        const above = d > 0
        const condition = dist >= 2 ?
          (above ? '큰 이격이므로 눌림 때 20선을 지키는지 보세요.' : '큰 이격이므로 반등 때 20선을 되찾는지 보세요.') :
          (above ? '다음 봉이 20선 아래로 마감하면 지지 해석이 약해집니다.' : '반등할 때 다음 봉이 20선을 회복하는지 보세요.')
        moving = '종가는 ' + line + '보다' + measure + ' ' + side(d) + '입니다. ' + condition
      }
    }

    let spread = '20선과 60선이 모두 형성되면 단기 흐름이 중기 흐름에서 멀어지는지 비교합니다.'
    if ([ma,b.ma60,prev?.ma20,prev?.ma60].every(price)) {
      const now = ma/b.ma60-1, before = prev.ma20/prev.ma60-1
      const delta = Math.abs(now)-Math.abs(before)
      spread = !now ? '20선과 60선이 겹쳐 다음 교차 방향을 지켜볼 구간입니다.' :
        now*before < 0 ? '20선이 60선을 ' + (now>0?'상향':'하향') + ' 돌파해 다음 봉에서도 순서가 유지되는지 확인이 필요합니다.' :
        Math.abs(delta) < 1e-10 ? '20·60선 간격이 그대로라 두 선만으로는 추세 가속을 확인하기 어렵습니다.' :
        delta > 0 ? '20선이 60선 ' + side(now) + '로 더 벌어져 단기 ' + direction(now) + ' 흐름에 힘이 실립니다.' :
          '20·60선 간격이 좁아져 기존 ' + direction(now) + ' 배열의 힘이 약해졌지만 아직 교차하지 않았습니다.'
    }
    return {moving,byPeriod,spread}
  }

  function longMomentum(b, prev, minutes) {
    const frame = minutes === 1440 ? '일봉' : '주봉'
    if (!percent(b.rsi)) return frame+' 마감 가격이 15개 쌓이면 RSI 14를 비교합니다.'
    const d = Math.sign(b.rsi-50)
    if (!d) return frame+' RSI가 50입니다. 다음 마감 때 50을 벗어나는 방향과 종가의 방향을 함께 보세요.'
    const prior = prev?.closeTime === b.time && percent(prev?.rsi) ? prev.rsi : null
    const crossed = prior !== null && (prior-50)*d <= 0
    const fading = prior !== null && (b.rsi-prior)*d < 0
    const lead = frame+' RSI가 50 '+side(d)+(crossed ? (d>0?'로 올라섰습니다. ':'로 내려갔습니다. ') :
      fading ? '에 있지만 직전 봉보다 50에 가까워졌습니다. ' : '에 있습니다. ')
    if (b.rsi>=70 || b.rsi<=30) return lead+'RSI만으로 반전을 단정하기 어렵습니다. 다음 종가가 이번 봉의 '+
      (d>0?'저점을 밑도는지':'고점을 넘는지')+' 보세요.'
    if (fading) return lead+'다음 마감 때도 '+(d>0?'50 위를 지키는지':'50 아래에 머무는지')+' 확인하세요.'
    if (num(b.relativeVolume) && b.relativeVolume < 0.995)
      return lead+'거래량이 직전 20봉 평균에 못 미칩니다. 다음 마감 때 거래량도 늘어나는지 보세요.'
    return lead+'다음 종가가 이번 봉의 '+(d>0?'고점을 넘는지':'저점을 밑도는지')+' 확인하세요.'
  }
  function momentum(b, fmt, minutes, prev) {
    const div = b.divergence
    if (div && ['bullish','bearish'].includes(div.kind) && price(div.to?.price) &&
        div.confirmedAt <= b.closeTime && div.age >= 0 && div.age <= 10) {
      const bull = div.kind === 'bullish'
      return (bull ? '저점에서 하락 압력이 둔화됐습니다. ' : '고점에서 상승 탄력이 둔화됐습니다. ') +
        fmt(div.to.price) + (bull?' 아래':' 위') + '로 마감하면 이 다이버전스는 무효입니다.'
    }
    if (minutes === 1440 || minutes === 10080) return longMomentum(b,prev,minutes)
    if (!price(b.vwap) || !percent(b.rsi)) return 'VWAP과 RSI가 모두 계산되기 전에는 방향 확인을 보류합니다.'
    const d = Math.sign(b.close-b.vwap), r = Math.sign(b.rsi-50)
    if (!d || !r) return '가격이 VWAP에서 멀어지는 방향과 RSI가 50을 벗어나는 방향이 같은지 보세요.'
    if (d !== r) return '종가는 VWAP ' + side(d) + '지만 RSI는 50 ' + side(r) +
      '입니다. RSI가 50 ' + side(d) + '로 움직여야 두 신호가 일치합니다.'
    const aligned = 'VWAP과 RSI가 모두 ' + direction(d) + ' 쪽입니다. '
    if (!num(b.relativeVolume)) return aligned + '거래량이 뒷받침하는지는 확인되지 않았습니다.'
    if (b.relativeVolume < 0.995) return aligned + '거래량이 평균에 못 미쳐 다음 봉의 거래 증가가 중요합니다.'
    if (b.rsi >= 70 || b.rsi <= 30) return aligned + '거래량도 평균 이상이라 RSI만으로 반전을 판단하기 어렵습니다.'
    return aligned + '거래량도 평균 이상이라 다음 종가도 VWAP ' + side(d) + '인지 보세요.'
  }

  function candle(b, fmt) {
    const {open,high,low,close,priorHigh:top,priorLow:floor} = b
    if (![open,high,low,close].every(price) || high < Math.max(open,close) || low > Math.min(open,close))
      return '시가와 고가·저가가 확인되면 꼬리와 몸통을 비교합니다.'
    if (high === low) return '봉 안에서 가격 변화가 없어 방향을 가리기 어렵습니다.'
    if (price(top) && price(floor) && top >= floor) {
      if (close > top || close < floor) {
        const up = close > top
        return '직전 20봉 ' + (up?'고점':'저점') + '을 종가로 ' + (up?'돌파':'이탈') + '했습니다. ' +
          fmt(up?top:floor) + (up?' 이하':' 이상') + '로 마감하면 ' + (up?'돌파':'이탈') + '가 무산됩니다.'
      }
      if (high > top && low < floor) return '양쪽 경계를 넘고도 범위 안에서 마감해 어느 쪽도 돌파를 굳히지 못했습니다.'
      if (high > top) return '직전 20봉 고점을 넘었다가 밀렸습니다. ' + fmt(top) + ' 위 마감이 필요합니다.'
      if (low < floor) return '직전 20봉 저점을 밑돌았다가 회복했습니다. ' + fmt(floor) + ' 아래 마감 전까지 이탈은 미확정입니다.'
    }
    const range = high-low
    const upper = high-Math.max(open,close), lower = Math.min(open,close)-low
    if (upper > lower && upper/range >= 0.5) return '윗꼬리가 봉의 절반 이상입니다. ' + fmt(high) + ' 위 마감 전까지 고점 저항을 의식할 구간입니다.'
    if (lower > upper && lower/range >= 0.5) return '아랫꼬리가 봉의 절반 이상입니다. ' + fmt(low) + ' 아래로 마감하면 저점 지지 해석이 약해집니다.'
    if (Math.abs(close-open)/range <= 0.2) return '몸통이 작아 방향이 모호합니다. 다음 종가가 이 봉의 고점이나 저점을 벗어나는지 보세요.'
    return (close>open?'양봉':'음봉') + '입니다. ' + fmt(close>open?high:low) +
      ' ' + side(close-open) + '로 마감하면 ' + direction(close-open) + ' 흐름을 뒷받침합니다.'
  }

  // Aggregate *size*, never average percentages. Four-hour tape cannot be
  // paired with a one-hour change without a separate, finer data source.
  function hourPressure(bars, minutes) {
    if (minutes !== 15 && minutes !== 60) return null
    const n = 60/minutes, t = bars.at(-1)?.closeTime
    if (bars.length < n || !Number.isSafeInteger(t)) return null
    let buy = 0, volume = 0
    for (let i=0; i<n; i++) {
      const b = bars.at(-1-i)
      if (b.closeTime !== t - i*minutes*60000 || b.time !== b.closeTime-minutes*60000 ||
        !num(b.volume) || b.volume < 0 || !num(b.buy) || b.buy < 0 || b.buy > b.volume) return null
      volume += b.volume
      buy += b.buy
    }
    return volume > 0 ? strength(100*buy/volume) : null
  }

  function positioning(bars, b, minutes, data, change1h) {
    const pressure = percent(b.buyPct) ? strength(b.buyPct) : null
    const body = Math.sign(b.close-b.open)
    // buyPct represents the taker side. A buyer crossing the spread
    // takes the resting ask, and a seller takes the resting bid.
    const taker = pressure == null || !price(b.open) ? '마감 봉의 호가별 체결 비중을 확인할 수 없습니다.' :
      !pressure ? '매도호가와 매수호가에 체결된 비중이 비슷해 방향을 가리기 어렵습니다.' :
      pressure>0 ? '파는 쪽이 부른 가격(매도호가)에 바로 산 비중이 높습니다. ' +
        (body>0?'양봉에 이어 다음 봉도 고점을 높이는지 보세요.':'종가는 시가를 넘지 못해 고점 돌파 확인이 필요합니다.') :
      '사는 쪽이 부른 가격(매수호가)에 바로 판 비중이 높습니다. ' +
        (body<0?'음봉에 이어 다음 봉도 저점을 낮추는지 보세요.':'종가는 시가를 밑돌지 않아 저점 이탈 확인이 필요합니다.')
    const fresh = Number.isSafeInteger(data.fundingTime) && data.fundingTime >= 0 && data.fundingTime <= b.closeTime &&
      b.closeTime - data.fundingTime < 8*hour && num(data.fundingPct)
    const funding = !fresh ? '이 마감 시점에 적용할 최근 정산 기록이 없습니다.' :
      data.fundingPct === 0 ? '이번 정산에서 어느 쪽도 펀딩 비용을 부담하지 않았습니다.' :
      (data.fundingPct>0?'롱':'숏') + '이 비용을 냈습니다. 직전 비용만으로 다음 가격 방향을 알 수 없습니다.'
    const oiSign = Number.isSafeInteger(b.closeTime) && num(data.oiChange1h) && num(data.oi) && data.oi >= 0 ? threshold(data.oiChange1h) : null
    const oi = oiSign == null ? '한 시간 전과 비교할 자료가 없어 포지션 증감은 판단을 보류합니다.' :
      oiSign>0 ? '계약이 늘어도 롱·숏 중 어느 쪽이 주도했는지 단정할 수 없습니다.' :
      oiSign<0 ? '신규 진입보다 기존 포지션 정리가 많았습니다.' : '한 시간 전과 비슷해 포지션 확대 근거가 약합니다.'
    const p = num(change1h) ? threshold(change1h) : null
    let flow
    if (oiSign === null || p === null) {
      flow = '가격과 미결제약정의 한 시간 변화를 함께 확인할 수 없어 추세 지속 판단을 보류합니다.'
    } else if (!p) {
      flow = oiSign > 0 ? '가격이 제자리인 동안 미결제약정이 늘었습니다. 박스권을 어느 쪽으로 벗어나는지 보세요.' :
        '한 시간 가격 변화가 작아 미결제약정만으로 방향을 가리기 어렵습니다.'
    } else {
      const tape = hourPressure(bars,minutes)
      const move = direction(p)
      const fills = tape>0 ? '매도호가에 바로 산 비중' : '매수호가에 바로 판 비중'
      flow = '한 시간 동안 가격이 ' + move + '하고 미결제약정은 ' +
        (oiSign>0?'늘었습니다. ':oiSign<0?'줄었습니다. ':'비슷했습니다. ')
      flow += tape && tape !== p ? fills + '이 높아 가격 ' + move + '과 엇갈립니다.' :
        oiSign<0 ? '포지션 정리가 겹쳐 새 자금이 ' + move + '을 이끌었다고 보기 어렵습니다.' :
        !oiSign ? '계약 증가가 동반되지 않아 ' + move + ' 지속 근거가 약합니다.' :
        tape === p ? fills + '도 높아 ' + move + ' 흐름을 뒷받침합니다.' :
          '다음 시간에도 계약 수가 늘며 가격이 같은 방향으로 가는지 보세요.'
    }
    return {flow,taker,oi,funding}
  }

  function read(bars, options = {}) {
    const samples = Array.isArray(bars) ? bars.slice(-5).filter(closed) : []
    const b = samples.at(-1) || {}, prev = samples.at(-2)
    const {type,minutes,digits,flow,change1h} = options || {}
    const mode = (type || b.type) === 'ema' ? 'EMA' : 'SMA'
    const d = digits === 2 ? 2 : 1
    const fmt = v => v.toLocaleString('en-US',{minimumFractionDigits:d,maximumFractionDigits:d})
    return {...averages(b,prev,mode,fmt),
      momentum:momentum(b,fmt,minutes,prev),candle:candle(b,fmt),
      ...positioning(samples,b,minutes,flow || {},change1h)}
  }
  return Object.freeze({read})
})
