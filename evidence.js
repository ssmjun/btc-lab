// All metrics are computed as of the same closed quarter-hour. No ticker,
// intrabar values or selected chart timeframe enter the confirmed assessment.
(function(root,build){
  if(typeof module==='object'&&module.exports) module.exports=build(require('./timeframes'),require('./flow'))
  else root.Evidence=build(root.Timeframes,root.Flow)
})(globalThis,function(Timeframes,Flow){
  'use strict'
  const step=900000, labels={15:'15분',60:'1시간',240:'4시간'}
  const weights={15:1,60:2,240:3}, threshold=2.5
  const finite=Number.isFinite, positive=v=>finite(v)&&v>0
  const cmp=(x,y)=>positive(x)&&positive(y)&&Math.abs(x-y)>1e-8?Math.sign(x-y):0
  const round=x=>Math.sign(x)*Math.round(Math.abs(x)*10+1e-9)/10||0
  const fixed=(v,d=1)=>(v>0?'+':'')+v.toFixed(d)
  const title=d=>d>0?'상승 우세':d<0?'하락 우세':'관망'
  const side=d=>d>0?'위':d<0?'아래':'접점'
  const path=d=>d>0?'상승':d<0?'하락':'혼조'
  const category={trend:'이평 추세',structure:'가격 구조',gap:'이격',divergence:'RSI 다이버전스',volume:'거래량',flow:'선물 수급'}
  const bias=(score,parts)=>{
    const d=Math.sign(score)
    // An extension discount is never independent evidence of a reversal.
    const confirmations=parts.filter(f=>f.id!=='gap'&&!f.discount&&f.points*d>0).length
    return Math.abs(score)>=threshold&&confirmations>=2?d:0
  }
  function rangeVote(close,high,low,vwap){
    return (positive(high)&&close>high?1.5:positive(low)&&close<low?-1.5:0)+cmp(close,vwap)
  }
  function readFrame(series,row){
    const bars=series.filter(b=>b&&b.closeTime<=row.closeTime).slice(-20)
    const b=bars.at(-1),m=row.minutes
    const d=row.dir, name=labels[m],weight=weights[m]
    const alignment=cmp(b.ma20,b.ma60),long=cmp(b.ma120,b.ma240)
    const fixedTrend=(row.slope+alignment+long)*.5
    const trend=1.5*d+fixedTrend
    const high=bars.every(b=>positive(b.high))?Math.max(...bars.map(b=>b.high)):null
    const low=bars.every(b=>positive(b.low))?Math.min(...bars.map(b=>b.low)):null
    const vwap=positive(b.vwap)?b.vwap:null
    const structure=rangeVote(b.close,b.priorHigh,b.priorLow,vwap)
    const breakout=positive(b.priorHigh)&&b.close>b.priorHigh?1:positive(b.priorLow)&&b.close<b.priorLow?-1:0
    const gap=positive(b.atr)?(b.close-b.ma20)/b.atr:null
    const stretch=gap===null?0:Math.abs(gap)
    const penalty=-d*(stretch>=2?1.5:stretch>=1?.5:0)
    const dv=b.divergence
    const age=dv?(b.closeTime-dv.confirmedAt)/(60000*m):null
    const valid=dv&&Number.isInteger(age)&&age>=0&&age<=10&&dv.age===age&&
      positive(dv.to?.price)&&dv.to.time<=dv.confirmedAt&&dv.confirmedAt<=b.closeTime
    const div=valid&&dv.kind==='bullish'&&b.close>=dv.to.price?1:
      valid&&dv.kind==='bearish'&&b.close<=dv.to.price?-1:0
    const rv=finite(b.relativeVolume)&&b.relativeVolume>=0?b.relativeVolume:null
    const body=b.high>b.low?Math.abs(b.open-b.close)/(b.high-b.low):0
    const candle=positive(b.open)&&body>=.2?cmp(b.close,b.open):0
    const volume=candle*(rv===null||rv<.995?0:rv>=1.5?2:1)
    const points={trend,structure,gap:penalty,divergence:div*(age<=3?2:1),volume}
    const score=round(Object.values(points).reduce((a,b)=>a+b,0))
    const txt={
      trend:'20선 '+side(d)+' · 기울기 '+(row.slope?path(row.slope):'보합')+' · 20/60 '+(positive(b.ma60)?alignment>0?'정배열':alignment<0?'역배열':'일치':'자료 없음')+' · 120/240 '+(positive(b.ma120)&&positive(b.ma240)?long>0?'정배열':long<0?'역배열':'일치':'자료 없음'),
      structure:(breakout>0?'20봉 고점 돌파':breakout<0?'20봉 저점 이탈':
        positive(b.priorHigh)&&positive(b.priorLow)?'20봉 범위 안':'고저 자료 없음')+(vwap?' · VWAP '+side(cmp(b.close,vwap)):''),
      gap:gap===null?'ATR 자료 없음':fixed(gap,2)+' ATR'+(stretch>=2?' · 큰 이격':stretch>=1?' · 1 ATR 이상':stretch<=.25?' · 20선 근접':''),
      divergence:div?(div>0?'상승':'하락')+' 다이버전스 · '+(age?age+'봉 전 확정':'이번 봉 확정'):'유효 신호 없음',
      volume:rv===null?'거래량 자료 없음':rv.toFixed(2)+'배 · '+(candle>0?'양봉':candle<0?'음봉':'작은 몸통')
    }
    return {minutes:m,name,weight,closeTime:b.closeTime,dir:Math.abs(score)>=1?Math.sign(score):0,
      score,points,txt,side:d,gap,div,age:div?age:null,rv,candle,structure,breakout,trend,high,low,vwap,
      pivot:row.pivot,next:row.next,fixedTrend,hasStructure:!!vwap||positive(b.priorHigh)&&positive(b.priorLow)}
  }
  function readFlow(series,anchor,flow){
    const bars=series.filter(b=>b&&b.closeTime<=anchor).slice(-5)
    const window=bars.slice(-4)
    const ok=window.length===4&&window.every((b,i)=>b.closeTime===anchor-(3-i)*step&&
      finite(b.volume)&&b.volume>=0&&finite(b.buy)&&b.buy>=0&&b.buy<=b.volume)
    const volume=ok?window.reduce((v,b)=>v+b.volume,0):0
    const ask=volume>0?window.reduce((v,b)=>v+b.buy,0)*100/volume:null
    const change=100*(bars.at(-1).close/bars[0].close-1)
    const oi=Flow.read(flow,anchor).oiChange1h
    const p=Math.abs(change)<.005?0:Math.sign(change)
    const tape=ask===null?0:ask>=55?1:ask<=45?-1:0
    // Direction comes from the price move, not the number of contracts.
    // An opposing execution imbalance does not imply an opposite trend.
    const fromTape=!tape?0:!p?0:tape===p?p:-p*.5
    const fromOI=!finite(oi)?0:oi>=.005?p:oi<=-.005?-p*.5:0
    const points=fromTape+fromOI||0
    const askText=ask===null?'체결 자료 없음':ask>=50?'매도호가 체결 '+ask.toFixed(1)+'%':'매수호가 체결 '+(100-ask).toFixed(1)+'%'
    const oiText=finite(oi)?'미결제약정 '+fixed(oi,2)+'%':'미결제약정 자료 없음'
    const detail='최근 1시간 가격 '+fixed(change,2)+'% · '+askText+' · '+oiText
    const reason='최근 1시간 가격 '+fixed(change,2)+'%, '+
      (fromOI*p>0?'미결제약정 '+fixed(oi,2)+'%로 계약이 늘었습니다.':
       fromOI?'미결제약정 '+fixed(oi,2)+'%로 계약이 줄었습니다.':askText+'입니다.')
    const summary=ask===null&&!finite(oi)?'수급 자료 없음':!p?'가격 보합':fromOI*p<0?'계약 감소':
      fromTape*p<0?'체결·가격 엇갈림':points?p>0?'상승 뒷받침':'하락 뒷받침':'방향 미확인'
    return {id:'flow',name:category.flow,available:ask!==null||finite(oi),points,summary,detail,reason,ask,oi,change,discount:points*p<0,
      note:ask===null&&!finite(oi)?'한 시간 전과 비교할 자료가 없어 합산에서 제외했습니다.':
        !p?'가격 변화가 작아 체결이나 계약 수만으로 방향을 정하지 않습니다.':
        fromOI*p<0?'포지션 정리가 겹쳐 가격 움직임이 이어질 근거가 약해집니다.':
        fromTape*p<0?'호가별 체결 쏠림과 가격이 엇갈려 추세 판단을 낮췄습니다.':
        points?'가격과 '+(fromTape&&fromOI?'체결·계약 증가가':fromTape?'호가별 체결이':'계약 증가가')+' 같은 방향을 뒷받침합니다.':'수급에서 추가 근거를 찾기 어렵습니다.'}
  }
  function sum(rows,id){
    const total=rows.reduce((v,r)=>v+r.points[id]*r.weight,0)
    // An active divergence on one frame deserves visibility on its own.
    return round(id==='divergence'?Math.max(-2,Math.min(2,total/3)):total/6)
  }
  function factor(rows,id){
    const points=sum(rows,id)
    const best=[...rows].sort((a,b)=>Math.abs(b.points[id]*b.weight)-Math.abs(a.points[id]*a.weight))
    const r=best.find(r=>r.points[id]*points>0)||best[0]
    const rising=points>0
    let available=true, summary, note, reason
    if(id==='trend'){
      const same=rows.filter(t=>t.trend*points>0)
      summary=points?(same.length===3?'세 주기 ':r.name+' ')+path(points):'추세 혼조'
      reason=points?(same.length===3?'세 주기':same.map(v=>v.name).join('·'))+' 이평이 '+path(points)+' 쪽입니다.':'이평 방향이 엇갈립니다.'
      note='종가와 20선, 최근 3봉의 20선 기울기, 20·60선과 120·240선의 순서를 함께 봅니다.'
    }else if(id==='structure'){
      available=rows.some(t=>t.hasStructure)
      summary=!available?'자료 없음':!points?'방향 혼조':r.name+' '+(r.breakout?(rising?'고점 돌파':'저점 이탈'):'VWAP '+side(points))
      reason=r.breakout?r.name+' 종가가 직전 20봉 '+(rising?'고점을 넘었습니다.':'저점을 이탈했습니다.'):summary+(points?'에서 마감했습니다.':'입니다.')
      note='직전 20봉의 고점·저점을 종가로 벗어났는지, 당일 거래량 가중 평균가(VWAP) 위인지 확인합니다.'
    }else if(id==='gap'){
      available=rows.some(t=>t.gap!==null)
      const far=[...rows].filter(t=>t.gap!==null).sort((a,b)=>Math.abs(b.gap)-Math.abs(a.gap))[0]
      const g=points?r:far
      summary=g?g.name+' '+fixed(g.gap,1)+' ATR':'자료 없음'
      reason=points?g.name+'봉이 20선에서 '+Math.abs(g.gap).toFixed(1)+' ATR '+(rising?'아래라 반등':'위라 눌림')+'에 주의하세요.':''
      note=points?reason:'20선과의 거리를 평소 변동폭으로 나눕니다. 이격이 커지면 그 방향으로 추세를 이어갈 근거를 낮춥니다.'
    }else if(id==='divergence'){
      available=true
      const active=rows.filter(t=>t.div)
      summary=points?r.name+' '+path(points):active.length?'신호 상충':'확정 없음'
      reason=points?r.name+' RSI '+path(points)+' 다이버전스가 확인됐습니다.':''
      note=active.length?'가격과 RSI의 고점 또는 저점이 반대로 움직였습니다. 다음 봉에서 가격도 돌아서는지 확인하세요.':'확정 후 10봉 이내이며 아직 무효화되지 않은 신호만 반영합니다.'
    }else{
      available=rows.some(t=>t.rv!==null)
      summary=!available?'자료 없음':points?r.name+' '+r.rv.toFixed(2)+'배 '+(rising?'양봉':'음봉'):rows.some(t=>t.rv>=.995)?'방향 미확인':'평균 미만'
      reason=points?r.name+' '+(rising?'양봉':'음봉')+' 거래량이 평균의 '+r.rv.toFixed(2)+'배입니다.':''
      note=points?reason+' 다음 종가도 '+(rising?'고점을 높이는지':'저점을 낮추는지')+' 보세요.':'직전 20봉 평균에 못 미치거나 몸통이 작은 봉은 방향 근거로 쓰지 않습니다.'
    }
    return {id,name:category[id],available,points,summary,reason,note,
      detail:rows.map(t=>t.name+' '+t.txt[id]).join(' / ')}
  }
  function explain(factors,dir,score){
    const ranked=[...factors].filter(f=>f.points).sort((a,b)=>Math.abs(b.points)-Math.abs(a.points))
    const focus=dir||Math.sign(score)||Math.sign(ranked[0]?.points||0)
    const first=ranked.find(f=>f.points*focus>0&&f.id!=='gap'&&!f.discount)||ranked[0]
    const opposite=ranked.find(f=>f.points*focus<0)
    const second=opposite||ranked.find(f=>f!==first)
    const reason=f=>f.reason
    if(!first)return '지표가 한쪽을 지지하지 않습니다. 다음 마감의 거래량과 고저점 돌파를 확인하세요.'
    if(!dir&&!opposite)return reason(first)+' 한쪽이 유리하다고 볼 근거가 부족합니다.'
    return reason(first)+(second&&second!==first?(opposite?' 다만 ':' ')+reason(second):'')
  }
  function read(view,{anchor=view?.[15]?.at(-1)?.closeTime,type='sma',digits=1,flow}={}){
    const base=Timeframes.read(view,{anchor,type,digits})
    if(!base.ready)return {ready:false,title:'종합 판단 보류',dir:0,score:0,rows:[],factors:[],why:base.why}
    const rows=base.rows.map(row=>readFrame(view[row.minutes],row))
    const factors=['trend','structure','gap','divergence','volume'].map(id=>factor(rows,id))
    factors.push(readFlow(view[15],anchor,flow))
    const score=round(factors.reduce((s,f)=>s+f.points,0)),dir=bias(score,factors)
    const n=factors.filter(f=>f.points>0).length,k=factors.filter(f=>f.points<0).length
    const state={ready:true,anchor,type,digits,dir,title:title(dir),score,rows,factors,threshold,
      why:explain(factors,dir,score),timing:n&&k?'근거 엇갈림':dir?'같은 방향':'추가 확인 필요'}
    const {switches,fixed}=transitionPrices(state)
    state.switches=switches
    state.fixedScenario=fixed
    return state
  }
  // Close-only sensitivity. Only monotonic price tests on the bars ending
  // at the next quarter change. Never project future OI, volume or pivots.
  function preview(state,price){
    if(!state?.ready||!positive(price))return null
    const when=state.anchor+step
    const rows=state.rows.map(r=>r.next!==when?r:{...r,points:{...r.points,
      trend:1.5*cmp(price,r.pivot)+r.fixedTrend,structure:rangeVote(price,r.high,r.low,r.vwap)}})
    const factors=state.factors.map(f=>f.id==='trend'||f.id==='structure'?{...f,points:sum(rows,f.id)}:f)
    const score=round(factors.reduce((s,f)=>s+f.points,0)),dir=bias(score,factors)
    return {when,score,dir,title:title(dir)+(dir===state.dir?' 유지':' 전환')}
  }
  function transitionPrices(state){
    const scale=10**state.digits,when=state.anchor+step
    const edges=new Set()
    for(const r of state.rows)if(r.next===when)
      for(const v of [r.pivot,r.vwap,r.low,r.high].filter(positive)){
        const t=Math.floor(v*scale)
        for(const x of [t-1,t,t+1,t+2])if(x>0)edges.add(x)
      }
    const tests=[...edges].sort((a,b)=>a-b).map(t=>({value:t/scale,...preview(state,t/scale)}))
    const switches=[]
    for(let i=1;i<tests.length;i++){
      const a=tests[i-1],b=tests[i]
      if(a.dir===b.dir)continue
      // Quote the exact first tick of each directional region. A flat
      // middle range, if present, is bounded by these two conditions.
      if(a.dir<0)switches.push({when,op:'lte',value:a.value,dir:a.dir,title:title(a.dir)})
      if(b.dir>0)switches.push({when,op:'gte',value:b.value,dir:b.dir,title:title(b.dir)})
    }
    const first=tests[0]
    return {switches,fixed:switches.length||!first?null:{dir:first.dir,title:title(first.dir)}}

  }
  return Object.freeze({read,preview,readFlow,readFrame})
})
