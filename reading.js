// Observations only. No weighted direction, probability or trading signal.
(function(root,build){
 if(typeof module==='object'&&module.exports)module.exports=build(require('./flow'))
 else root.Reading=build(root.Flow)
})(globalThis,function(Flow){
 'use strict'
 const num=Number.isFinite
 const labels={15:'15분',60:'1시간',240:'4시간',1440:'일봉',10080:'주봉'}
 const pct=(v,d=2)=>num(v)?(v>0?'+':'')+v.toFixed(d)+'%':'자료 없음'
 const side=v=>v>0?'위':v<0?'아래':'일치'
 const phase=v=>v>0?'상승':v<0?'하락':'보합'
 const desc=(b,n,m)=>!num(b['ma'+m])?'자료 부족':b['ma'+n]>b['ma'+m]?'정배열':b['ma'+n]<b['ma'+m]?'역배열':'일치'
 function read(view,ref,flow){
   if(!ref?.ready)return {ready:false,rows:[],factors:[],title:'마감 확인 중',why:'최근 마감 자료를 맞추고 있습니다.'}
   const rows=ref.allRows.map(row=>{
     const {minutes:m,closeTime,dir,slope}=row
     const b=view[m].findLast(v=>v.closeTime===closeTime)
     const br=b.priorHigh>0&&b.close>b.priorHigh?1:b.priorLow>0&&b.close<b.priorLow?-1:0
     const structure=br>0?'20봉 고점 돌파':br<0?'20봉 저점 이탈':'20봉 범위 안'
     const gap=b.atr>0?(b.close-b.ma20)/b.atr:null
     const vol=b.relativeVolume,candle=b.close>b.open?'양봉':b.close<b.open?'음봉':'시종가 일치'
     const dv=b.divergence
     const volText=num(vol)?vol.toFixed(2)+'배':'자료 없음'
     const divText=dv?(dv.kind==='bullish'?'상승':'하락'):'없음'
     return {...row,name:labels[m],br,gap,vol,volText,divText,structure,candle,
       txt:{trend:'20선 '+side(dir)+' · 기울기 '+phase(slope)+' · 20/60 '+desc(b,20,60)+' · 120/240 '+desc(b,120,240),
       structure:structure+(b.vwap>0?' · VWAP '+side(b.close-b.vwap):''),
       gap:pct(b.gap20)+(num(gap)?' · '+gap.toFixed(2)+' ATR':''),
       divergence:dv?divText+' 다이버전스 · '+(dv.age?dv.age+'봉 전':'이번 봉')+' 확정':'최근 확정 없음',
       volume:candle+' · 직전 20봉 평균의 '+volText}}
   })
   const titleFor=a=>a.every(r=>r.dir===1)?'20선 위':a.every(r=>r.dir===-1)?'20선 아래':'혼조'
   const short=rows.slice(0,3),long=rows.slice(3),day=long[0]
   const title=titleFor(rows)!=='혼조'?rows.length+'개 주기 모두 '+titleFor(rows):
     long.length===2&&titleFor(short)!==titleFor(long)?'단기·장기 엇갈림':'주기별 혼조'
   const tag=long.length===2?(titleFor(long)==='혼조'?long.map(r=>r.name+' '+side(r.dir)).join(' · '):'일·주봉 '+titleFor(long)):day?day.name+' 20선 '+side(day.dir):'장기 봉 확인 중'
   const same=short.every(r=>r.dir===short[0].dir)&&short[0].dir
   const part=short.map(r=>r.name+' '+side(r.dir)).join(' / ')
   const first=same?'단기 세 주기는 모두 20선 '+side(same)+'입니다.':'20선 기준으로 '+part+'입니다.'
   const far=rows.filter(r=>num(r.gap)).sort((a,b)=>Math.abs(b.gap)-Math.abs(a.gap))[0]
   const active=rows.filter(r=>r.divText!=='없음'),breaks=rows.filter(r=>r.br)
   const loud=rows.filter(r=>num(r.vol)).sort((a,b)=>b.vol-a.vol)[0]
   const v=short[2],focus=breaks[0]||v
   const dv=active[0],ex=far&&Math.abs(far.gap)>=2
   const detail=focus.name+' '+focus.structure+' · 거래량 '+focus.volText+'.'
   const next=dv?dv.name+' '+dv.divText+' 다이버전스 이후 고저점이 바뀌는지 보세요.':
     ex?far.name+' 이격이 '+Math.abs(far.gap).toFixed(1)+' ATR입니다. 다음 종가에서 좁혀지는지 보세요.':
     focus.br?'다음 종가도 범위 밖에 남는지 보세요.':'다음 종가가 범위를 벗어나는지 보세요.'
   const sample=view[15].filter(b=>b.closeTime<=ref.anchor).slice(-5),last=sample.at(-1)
   const hour=sample.slice(-4),qty=hour.reduce((n,b)=>n+b.volume,0)
   const ask=qty>0&&hour.every(b=>num(b.buy))?100*hour.reduce((n,b)=>n+b.buy,0)/qty:null
   const change=100*(last.close/sample[0].close-1),oi=Flow.read(flow,ref.anchor).oiChange1h
   const tape=ask==null?'체결 자료 없음':ask>=50?'매도호가 '+ask.toFixed(1)+'%':'매수호가 '+(100-ask).toFixed(1)+'%'
   const flowLine='최근 1시간 가격 '+pct(change)+' · 미결제약정 '+pct(oi)+' · '+tape
   const factors=[
    ['trend','이평 추세','단기 '+titleFor(short),'종가와 20선의 위치, 3봉 전 대비 기울기와 두 쌍의 이평 배열을 봅니다. 종가만 선을 넘었다면 기울기까지 바뀌었는지 확인하세요.'],
    ['structure','가격 구조',breaks.length?focus.name+' '+(focus.br>0?'고점 돌파':'저점 이탈'):'모두 20봉 안',breaks.length?'직전 20봉의 경계를 벗어난 뒤 다시 안쪽에서 마감하면 돌파나 이탈이 유지되지 않은 것입니다.':'직전 20봉 고저 사이에서 마감했습니다. 꼬리만 경계를 넘은 봉은 돌파에서 제외합니다.'],
    ['gap','최대 이격',far?far.name+' '+far.gap.toFixed(1)+' ATR':'자료 없음','20선과 종가의 차이를 각 주기의 평균 변동폭으로 나눴습니다. 이격이 크면 가격이 그대로여도 이평선이 따라오며 줄어들 수 있습니다.'],
    ['divergence','RSI 다이버전스',dv?dv.name+' '+dv.divText+(active.length>1?' 외 '+(active.length-1)+'건':''):'최근 확정 없음','가격과 RSI의 고점 또는 저점이 반대로 움직인 뒤 두 봉이 더 마감돼야 확정합니다. 최근 10봉 이내의 유효 신호만 표시합니다.'],
    ['volume','최대 상대 거래량',loud?loud.name+' '+loud.volText+' '+loud.candle:'자료 없음','각 주기의 직전 20봉 평균과 비교합니다. 거래량이 늘었어도 종가가 20봉 안이라면 범위를 벗어난 것은 아닙니다.'],
    ['flow','1시간 수급',num(oi)?'미결제약정 '+pct(oi):tape,'계약 수 변화와 가격 변화를 함께 보세요. 매도호가 체결은 파는 쪽이 부른 값에 바로 산 수량입니다. 매수자 수나 신규 롱 비율을 뜻하지 않습니다.']
   ].map(([id,name,summary,note])=>({id,name,summary,note,...(id==='flow'?{detail:flowLine,ask,oi,change}:{})}))
   return {ready:true,anchor:ref.anchor,type:ref.type,title,tag,why:first+' '+detail+' '+next,rows,factors}
 }
 // First strict opposite-side tick, computed before the candle starts.
 function thresholds(ref,digits){
   const scale=10**digits
   return ref.allRows.flatMap(r=>{
     let tick=r.pivot*scale
     if(Math.abs(tick-Math.round(tick))<1e-8*scale/(ref.type==='ema'?19/21:19/20))tick=Math.round(tick)
     return (r.dir?[-r.dir]:[1,-1]).map(d=>({
       m:r.minutes,when:r.next,op:d>0?'gte':'lte',value:(d>0?Math.floor(tick)+1:Math.ceil(tick)-1)/scale,
       title:labels[r.minutes]+' 20선 '+(d>0?'상향 돌파':'하향 이탈')
     }))
   })
 }
 return {read,thresholds}
})
