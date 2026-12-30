// SOL perpetual prices are quoted to 0.01 USDT on both supported venues.
// Compare integer cents so exactly 80.00 is distinct from the first tick over.
(function(root,build){
 const state=build()
 if(typeof module==='object'&&module.exports)module.exports=state
 else root.solReminder=state
})(globalThis,function(){
 'use strict'
 return function solReminder(symbol,price,mode){
   if(symbol!=='SOLUSDT')return null
   if(mode==='saved'||mode==='replay')return {kind:'paused',text:'실시간 복귀 시 금액 표시',short:''}
   if(mode!=='live'||!Number.isFinite(price)||price<=0)
     return {kind:'waiting',text:'실시간 시세 대기 중',short:''}
   const remaining=8000-Math.round(price*100)
   if(!remaining)return {kind:'at',text:'80불 도달 · 초과 대기',short:'80불 도달'}
   const amount=(Math.abs(remaining)/100).toFixed(2)+'불'
   if(remaining<0)return {kind:'over',text:'연락할 때예요 · '+amount+' 초과',short:amount+' 초과'}
   return {kind:'below',text:'연락할 때까지 '+amount+' 남음',short:amount+' 남음'}
 }
})
