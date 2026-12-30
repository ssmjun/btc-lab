/* A decision on closed bars, plus conditions on the NEXT close.
   No tick, open interest or partial candle participates in this decision. */
(function(root, make){
  if(typeof module==='object' && module.exports) module.exports=make()
  else root.Timeframes=make()
})(globalThis, function(){
  'use strict'
  const periods=[15,60,240], longNames={1440:'일봉',10080:'주봉'}, step=m=>m*60000
  const good=x=>Number.isFinite(x)&&x>0
  const describe=d=>d>0?'상승':d<0?'하락':'중립'
  const side=d=>d>0?'위':'아래'
  const strength=d=>d>0?'강세':d<0?'약세':'중립'
  const direction=(a,b)=>Math.abs(a-b)<1e-8?0:Math.sign(a-b)
  // At the crossing price, the next close equals the next average.
  // SMA20: p = (sum of the retained 19 closes + p) / 20
  // EMA20: p = (1-alpha) * lastEMA20 + alpha * p
  function frame(bars,m,at,type){
    const width=step(m), offset=m===10080?4*step(1440):0
    const end=Math.floor((at-offset)/width)*width+offset
    if(!Array.isArray(bars))return null
    const sample=bars.filter(b=>b&&b.closeTime<=end).slice(-20)
    if(sample.length!==20 || sample.some((b,i)=>
        b.closeTime!==end-(19-i)*width || b.time!==b.closeTime-width ||
        b.closed===false || b.confirmed===false || b.isClosed===false || !good(b.close)))return null
    const last=sample.at(-1), prev=sample.at(-4)
    if(!good(last.ma20)||!good(prev.ma20)||last.type&&last.type!==type)return null
    const pivot=type==='ema'?last.ma20:sample.slice(1).reduce((sum,b)=>sum+b.close,0)/19
    return {minutes:m,closeTime:end,next:end+width,price:last.close,line:last.ma20,pivot,
      dir:direction(last.close,last.ma20),slope:direction(last.ma20,prev.ma20)}
  }
  function read(view,{anchor=view?.[15]?.at(-1)?.closeTime,digits=1,type='sma'}={}){
    const wait={ready:false,title:'종합 판단 보류',why:'세 시간봉의 마감 자료가 모이면 관점을 계산합니다.',
      rows:[],levels:[],longRows:[],longLevels:[],allRows:[],allLevels:[]}
    if(!Number.isSafeInteger(anchor)||anchor<=0||anchor%step(15)||![1,2].includes(digits)||!['sma','ema'].includes(type))return wait
    const rows=periods.map(m=>frame(view?.[m],m,anchor,type))
    if(rows.some(x=>!x))return wait
    // The three original rows are the only inputs to Evidence and its replay.
    // Long frames each get their own confirmed close, pivot, and alert levels.
    const longRows=[1440,10080].map(m=>frame(view?.[m],m,anchor,type)).filter(Boolean)
    const allRows=rows.concat(longRows)
    const [short,hour,major]=rows
    const s=short.dir,h=hour.dir,b=major.dir, core=h===b?h:0
    const same=major.next===hour.next
    const scale=10**digits
    function level(row,d,title,pivot=row.pivot,touch=false,both=false){
      // Strict crossing vs losing an existing bias at equality. Snap once,
      // then compare the same inclusive exchange tick in the UI and alert.
      const raw=pivot*scale, tick=Math.abs(raw-Math.round(raw))<1e-8*scale/(type==='ema'?19/21:19/20)?Math.round(raw):raw
      const value=d>0?(touch?Math.ceil(tick):Math.floor(tick)+1)/scale:
                       (touch?Math.floor(tick):Math.ceil(tick)-1)/scale
      return {m:row.minutes,when:row.next,op:d>0?'gte':'lte',value,title,both}
    }
    for(const r of allRows){
      if(r.dir)r.exitValue=level(r,-r.dir,'',r.pivot,true).value
    }
    const title=core?describe(core)+' 우세':'관망'
    let timing,why,compare
    if(core){
      timing=!s?'15분 중립':s===core?'세 주기 일치':s>0?'15분 반등':'15분 조정'
      why='1시간·4시간 종가가 모두 20선 '+side(core)+'입니다. '
      why+=!s?'15분봉은 아직 방향이 없습니다.':s!==core?
        '15분 '+(s>0?'반등':'조정')+'만으로는 추세 전환을 확인하기 어렵습니다.':
        hour.slope===core && major.slope===core?'두 20선의 기울기도 같은 방향입니다.':
        '다만 상위 두 20선의 기울기까지 일치하지는 않습니다.'
    }else{
      timing=!s?'15분 중립':s===h?'단기 '+strength(s):'15분 '+strength(s)
      why=h&&b?'1시간봉은 20선 '+side(h)+', 4시간봉은 '+side(b)+'입니다. '+
        (s===h?'단기 움직임이 큰 흐름과 반대입니다.':'상위 두 봉이 같은 방향으로 마감하는지 보세요.'):
        '상위 시간봉이 20선에 걸쳐 있습니다. 1시간과 4시간의 방향이 일치해야 우세가 생깁니다.'
    }
    const nextDir=s?-s:h||b||1
    const levels=[level(short,nextDir,'15분 '+strength(nextDir)+' 전환')]
    if(same){
      levels.push(level(hour,1,'상승 우세',Math.max(hour.pivot,major.pivot),false,true))
      levels.push(level(major,-1,'하락 우세',Math.min(hour.pivot,major.pivot),false,true))
      why='1시간·4시간 동시 마감에서 두 기준가 사이면 관망합니다.'
      compare='1시간봉과 4시간봉이 함께 마감합니다. 두 상위 봉의 전환 가격 사이에서 끝나면 관망입니다.'
    }else{
      const next=core?-core:b||-h||1
      levels.push(level(hour,next,core?describe(core)+' 우세 해제 · 관망':b?describe(b)+' 우세 전환':'1시간 '+strength(next)+' 전환',hour.pivot,!!core))
      const turn=b?-b:h||1
      levels.push(level(major,turn,'4시간 '+strength(turn)+' 전환'))
      compare=core?'다음 1시간봉이 20선의 반대편으로 넘어가거나 선에 닿아 마감하면 '+describe(core)+' 우세를 거둡니다.':
        b?'1시간봉도 4시간봉처럼 20선 '+side(b)+'에서 마감해야 '+describe(b)+' 쪽이 유리해집니다.':
        '4시간봉이 20선에 있어 1시간봉만으로는 우세가 정해지지 않습니다.'
      compare+=' 다음 4시간봉 마감 때는 그때의 1시간봉도 함께 봅니다.'
    }
    const longLevels=longRows.flatMap(r=>{
      const name=longNames[r.minutes]+' 20선 '
      if(r.dir)return [level(r,-r.dir,name+strength(r.dir)+' 해제',r.pivot,true)]
      return [level(r,1,name+'상회'),level(r,-1,name+'하회')]
    })
    return {ready:true,anchor,type,core,title,timing,why,compare,rows,levels,same,
      longRows,longLevels,allRows,allLevels:levels.concat(longLevels)}
  }
  // A live what-if uses a single close for the frames actually ending at
  // the next quarter hour. All other frames retain their confirmed side.
  function preview(state,price){
    if(!state?.ready||!good(price))return null
    const when=state.anchor+step(15)
    const sides=state.rows.map(r=>{
      if(r.next!==when)return r.dir
      const weight=state.type==='ema'?19/21:19/20
      return direction(price,price-weight*(price-r.pivot))
    })
    const core=sides[1]===sides[2]?sides[1]:0
    return {when,core,short:sides[0],title:(core?describe(core)+' 우세':'관망')+
      (core===state.core?' 유지':' 전환')+' · 15분 '+strength(sides[0])}
  }
  return Object.freeze({read,preview})
})
