/* A conditional reading of the last completed candle. Levels refer to the
   current snapshot and remain fixed when describing the next close. */
(function (root, build) {
  'use strict'
  if (typeof module === 'object' && module.exports) module.exports = build()
  else root.Outlook = build()
})(globalThis, function () {
  'use strict'
  const periods = [20, 60, 120, 240]
  const label = {15:'15분봉',60:'1시간봉',240:'4시간봉',1440:'일봉',10080:'주봉'}
  const valid = v => Number.isFinite(v) && v > 0
  const cmp = (a,b) => !valid(a) || !valid(b) || Math.abs(a-b) < Math.max(a,b)*1e-12 ? 0 : Math.sign(a-b)
  const face = d => d > 0 ? '상승' : '하락'
  const side = d => d > 0 ? '위' : '아래'
  const price = x => x.toLocaleString('en-US', { maximumFractionDigits:x>=10000?1:x>=100?2:x>=1?3:5 })
  const complete = b => b && b.closed !== false && b.confirmed !== false && b.isClosed !== false &&
    Number.isSafeInteger(b.closeTime) && valid(b.close)
  function context(a) {
    const b = a.at(-1), old = a.at(-4)
    const slope = n => cmp(b['ma'+n], old?.['ma'+n])
    const position = n => cmp(b.close,b['ma'+n])
    const lean = position(20) && slope(20) === position(20) ? slope(20) : 0
    const chain = cmp(b.ma20,b.ma60)
    const long = cmp(b.ma120,b.ma240)
    const stacked = chain && chain === cmp(b.ma60,b.ma120) && chain === long ? chain : 0
    return {b, slope, position, lean, chain, long, stacked}
  }

  function read(view, minutes, type = 'sma', trend = null) {
    const frame = label[minutes]
    const a = (view?.[minutes] || []).filter(complete)
    const b = a.at(-1), prev = a.at(-2)
    const mode = type === 'ema' ? 'EMA' : 'SMA'
    if (!frame || !valid(b?.ma20) || !valid(b?.priorHigh) || !valid(b?.priorLow) || !valid(a.at(-4)?.ma20))
      return {bias:'neutral',title:'관점을 정하기엔 자료가 부족합니다',why:'20선의 기울기를 비교하려면 마감 봉 23개가 필요합니다.',
        counter:'짧은 구간의 등락만으로 방향을 판단하기 어렵습니다.',confirm:'마감 자료를 더 모으면 상단을 표시합니다.',invalidate:'같은 구간의 하단도 함께 확인합니다.'}

    const here = context(a)
    const {position,slope,lean,chain,long,stacked} = here
    const longSlope = slope(120) === slope(240) ? slope(120) : 0
    const peers = [60,240,1440,10080].filter(m=>m>minutes).flatMap(m=>{
      // Use only the higher candle that had closed by this exact close.
      // Weekly boundaries are Monday 00:00 UTC, including in replay.
      const width = m*60000, offset = m===10080 ? 4*86400000 : 0
      const end = Math.floor((b.closeTime-offset)/width)*width + offset
      const sample = (view[m] || []).filter(x=>complete(x) && x.closeTime <= end)
      if (sample.at(-1)?.closeTime !== end) return []
      const c = context(sample)
      return c.lean ? [{m,dir:c.lean}] : []
    })
    const breakout = b.close>b.priorHigh ? 1 : b.close<b.priorLow ? -1 : 0
    const cross = periods.find(n=>position(n) && valid(prev?.['ma'+n]) && position(n)!==cmp(prev.close,prev['ma'+n]))
    const crossedLines = chain && valid(prev?.ma60) && chain!==cmp(prev.ma20,prev.ma60)
    const div = b.divergence
    const divergence = div && div.confirmedAt <= b.closeTime && div.age>=0 && div.age<=10 &&
      valid(div.to?.price) ? (div.kind==='bullish'?1:div.kind==='bearish'?-1:0) : 0
    const supportingDiv = divergence && position(20) === divergence ? divergence : 0

    // Price structure takes priority. Divergence, high volume or HTF bias
    // alone cannot turn a mixed local trend into a direction.
    const dir = breakout || lean || supportingDiv || (cross===20 && position(60)===position(20) ? position(20) : 0)
    const conflict = peers.find(p=>p.dir===-dir)
    const tail = dir > 0 ? '상단' : '하단'
    const gap = Number.isFinite(b.gap20) ? b.gap20 : 100*(b.close/b.ma20-1)
    const gapText = Math.abs(gap)<0.005?'20선 부근':'20선보다 '+Math.abs(gap).toFixed(2)+'% '+side(gap)
    const vol = Number.isFinite(b.relativeVolume) ? b.relativeVolume.toFixed(2)+'배' : null
    const ma = n => mode+' '+n
    const rising = '20선은 3봉 전보다 '+(slope(20)>0?'올랐고':'내렸고')
    const crossText = cross ? '종가가 '+ma(cross)+(position(cross)>0?' 위로 올라섰습니다.':' 아래로 내려갔습니다.') : ''
    const direction = face(dir)
    const divText = divergence > 0 ? '가격 저점은 낮아졌지만 같은 시점의 RSI는 높아졌습니다.' : '가격 고점은 높아졌지만 같은 시점의 RSI는 낮아졌습니다.'
    let title,why,counter,confirm,invalidate,levels
    if (breakout) {
      title = frame+(dir>0?' 고점 돌파 · 안착 확인':' 저점 이탈 · 회복 여부 확인')
      why = '직전 20봉 '+tail+'을 종가로 '+(dir>0?'넘었습니다.':'이탈했습니다.')+' '+(crossText||'종가는 '+gapText+'입니다.')
    } else if (!dir) {
      title = divergence ? (divergence>0?'하락 압력 둔화, 반등 미확인':'상승 압력 둔화, 조정 미확인') :
        b.high>b.priorHigh && b.low<b.priorLow?'양쪽 경계를 넘고 범위 안으로 복귀':
        b.high>b.priorHigh?'상단 돌파 시도 후 범위 안으로 복귀':
        b.low<b.priorLow?'하단 이탈 후 범위 안으로 복귀':'박스권 유지에 무게'
      why = crossText || (slope(20)?rising+' 종가는 '+gapText+'입니다.':'20선이 3봉 전과 같고 종가는 '+gapText+'입니다.')
    } else {
      const opposite = (position(60)===-dir && slope(60)===-dir) || (long===-dir && position(120)===-dir && position(240)===-dir)
      const move = (minutes>=1440?frame:'단기')+' '+(dir>0?'반등':'조정')
      title = conflict ? label[conflict.m]+' '+face(-dir)+'세 속 '+move :
        opposite ? face(-dir)+' 흐름 속 '+move :
        lean && stacked===dir && longSlope!==-dir ? direction+' 추세가 이어지는 구간' :
        dir>0?'반등이 이어질 수 있는 구간':'하락 압력이 커진 구간'
      const detail = stacked===dir ? '네 이평선이 '+(dir>0?'정배열':'역배열')+'입니다.' :
        chain===dir && slope(60)===dir?'60선도 '+direction+' 중입니다.':''
      why = crossText ? crossText+' 20선과의 간격은 '+Math.abs(gap).toFixed(2)+'%입니다.' :
        crossedLines ? '20선이 60선 '+side(chain)+'로 교차했고 종가는 '+gapText+'입니다.' :
        slope(20) ? (rising+' 종가는 '+gapText+'입니다. '+detail).trim() : '종가는 '+gapText+'입니다.'
    }
    const stretched = valid(b.atr) && Math.abs(b.close-b.ma20) >= b.atr*2 && dir===position(20)
    const contraryFlow = Number.isFinite(b.buyPct) && dir && dir*(b.buyPct-50) < -5
    if (divergence && divergence !== dir) {
      counter = divText
    } else if (conflict) {
      counter = label[conflict.m]+'은 20선이 '+face(-dir)+' 중이고 종가도 그 '+side(-dir)+'에 있습니다.'
    } else if (dir && cross && position(cross)===-dir) {
      counter = cross+'선은 '+price(b['ma'+cross])+'입니다. 종가가 그 '+side(-dir)+'에 있어 흐름이 엇갈립니다.'
    } else if (dir && longSlope===-dir) {
      counter = '120선과 240선은 모두 3봉 전보다 '+(longSlope>0?'높습니다.':'낮습니다.')
    } else if (dir && long===-dir && position(240)===-dir) {
      counter = '120선이 240선 '+side(long)+'에 있고 종가도 240선 '+side(long)+'입니다.'
    } else if (dir && position(60)===-dir) {
      counter = '종가는 아직 60선 '+price(b.ma60)+' '+side(-dir)+'입니다.'
    } else if (contraryFlow) {
      counter = (dir>0?'매수호가에 바로 판':'매도호가에 바로 산')+' 비중이 '+(dir>0?100-b.buyPct:b.buyPct).toFixed(1)+'%로 더 높습니다.'
    } else if (vol && b.relativeVolume < 0.995) {
      counter = '거래량이 직전 20봉 평균의 '+vol+'에 그쳤습니다.'
    } else if (stretched) {
      counter = '종가가 20선에서 ATR의 '+(Math.abs(b.close-b.ma20)/b.atr).toFixed(1)+'배 벌어져 되돌림에 유의할 구간입니다.'
    } else if (!dir) {
      counter = peers.length ? label[peers[0].m]+'의 20선은 '+face(peers[0].dir)+' 중입니다.' : '직전 20봉 범위를 종가로 벗어나지 못했습니다.'
    } else {
      counter = breakout ? '다음 종가가 범위 안으로 돌아오면 '+(dir>0?'돌파가':'이탈이')+' 무산됩니다.' :
        '직전 20봉 '+tail+'을 아직 종가로 '+(dir>0?'넘지 못했습니다.':'이탈하지 않았습니다.')
    }
    if (divergence && divergence===dir)
      why += ' '+divText

    const next = '다음 '+frame+'이 '
    if (!dir) {
      levels=[{value:b.priorHigh,op:'gt'},{value:b.priorLow,op:'lt'}]
      confirm = next+price(b.priorHigh)+' 위에서 마감하면 상승 쪽으로 기웁니다.'
      invalidate = next+price(b.priorLow)+' 아래에서 마감하면 하락 쪽으로 기웁니다.'
    } else {
      const top = dir>0 ? b.priorHigh : b.priorLow
      const forward = breakout ? (dir>0?b.high:b.low) : top
      const candidates = [forward, ...periods.map(n=>b['ma'+n])].filter(v=>valid(v) && cmp(v,b.close)===dir)
      const target = candidates.length ? (dir>0?Math.min(...candidates):Math.max(...candidates)) : forward
      const sameBar = trend?.minutes===minutes && trend.closeTime===b.closeTime && trend.dir===dir
      const moving = sameBar && valid(trend.exitValue) ? trend.exitValue : b.ma20
      const pivot = breakout ? top : position(20)===dir ? moving : (dir>0 ? b.priorLow : b.priorHigh)
      levels=[{value:target,op:dir>0?'gt':'lt'},{value:pivot,op:dir>0?'lte':'gte'}]
      confirm = next+price(target)+' '+side(dir)+'에서 마감하면 '+direction+' 흐름이 강해집니다.'
      invalidate = next+price(pivot)+(dir>0?' 이하로':' 이상으로')+' 마감하면 '+
        (breakout?(dir>0?'고점 돌파가':'저점 이탈이')+' 무효가 됩니다.':
         position(20)===dir&&sameBar?'20선 기준 '+(dir>0?'강세':'약세')+'가 풀립니다.':direction+' 관점을 거둡니다.')
    }
    return {title,why,counter,confirm,invalidate,levels,breakout,bias:dir>0?'up':dir<0?'down':'neutral'}
  }
  return Object.freeze({ read })
})
