'use strict';
let count=innerWidth<680?44:92,offset=0,cursor=null,drag=null,layout=null;
function resetView(){count=innerWidth<680?44:92;offset=0;cursor=drag=null;draw()}
function bindCanvas(){
 const c=$('plot');
 c.onwheel=e=>{e.preventDefault();count=Math.min(rows().length,Math.max(20,count+Math.sign(e.deltaY)*8));draw()};
 c.onpointerdown=e=>{drag={x:e.offsetX,base:offset};c.setPointerCapture(e.pointerId);cursor=[e.offsetX,e.offsetY];draw()};
 c.onpointermove=e=>{if(drag&&layout)offset=drag.base+Math.round((e.offsetX-drag.x)/layout.bw);cursor=[e.offsetX,e.offsetY];draw()};
 c.onpointerup=e=>{drag=null;if(e.pointerType==='touch')cursor=null;draw()};
 c.onpointerleave=c.onpointercancel=()=>{cursor=drag=null;draw()};
 c.onkeydown=e=>{if(['ArrowLeft','ArrowRight','-','+','=','Home'].includes(e.key)){e.preventDefault();if(e.key==='Home')return resetView();if(e.key.startsWith('Arrow'))offset+=e.key==='ArrowLeft'?5:-5;else count+=e.key==='-'?8:-8;draw()}};
 new ResizeObserver(()=>draw()).observe($('canvasbox'));
}
function draw(){
 if(page!=='chart')return;
 const canvas=$('plot'),w=canvas.clientWidth,h=canvas.clientHeight;if(w<120||h<100)return;
 const ctx=canvas.getContext('2d'),dpi=Math.min(devicePixelRatio||1,3);
 canvas.width=w*dpi;canvas.height=h*dpi;ctx.scale(dpi,dpi);
 const r=rows(),s=study(),mobile=w<520,px=r.map(b=>b[4]),fast=ema(px,20),slow=ema(px,50),power=rsi(px);
 count=Math.max(20,Math.min(count,r.length));offset=Math.max(0,Math.min(offset,r.length-count));$('home').hidden=!offset;
 const start=r.length-count-offset,a=r.slice(start,start+count),right=w-(market==='upbit'?94:80),left=mobile?6:15,bw=(right-left)/(count+3),top=8,bottom=h-29,rsiH=opts.rsi?Math.floor(h*.18):0,volH=opts.volume?Math.floor(h*.16):0,oiH=opts.oi?Math.floor(h*.18):0,base=bottom-rsiH-oiH,ph=base-volH-top;
 layout={bw};const x=i=>left+bw*(i+.5);
 const values=[hi(a),lo(a)];
 if(opts.ema20)values.push(...fast.slice(start,start+count).filter(Boolean));
 if(opts.ema50)values.push(...slow.slice(start,start+count).filter(Boolean));
 let low=Math.min(...values),high=Math.max(...values);
 if(opts.levels&&!offset){low=Math.min(low,s.bottom);high=Math.max(high,s.top)}
 let range=high-low||1;low-=range*.075;high+=range*.095;
 const y=p=>top+ph*(high-p)/(high-low),num=p=>fmt(p,market==='upbit'?0:p<1000?2:0);
 const line=(x1,y1,x2,y2,cl='#222937',dash=[],lw=1)=>{ctx.beginPath();ctx.strokeStyle=cl;ctx.lineWidth=lw;ctx.setLineDash(dash);ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);ctx.stroke();ctx.setLineDash([])};
 const text=(str,xx,yy,cl=gray,align='left',size=12,bold=450)=>{ctx.fillStyle=cl;ctx.font=bold+' '+size+'px -apple-system,BlinkMacSystemFont,"Segoe UI",Arial,sans-serif';ctx.textAlign=align;ctx.textBaseline='middle';ctx.fillText(str,xx,yy)};
 function pill(str,xx,yy,color,bg,max=90){ctx.font='bold 12px Arial,sans-serif';let width=Math.min(max,ctx.measureText(str).width+13);ctx.fillStyle=bg;ctx.beginPath();ctx.roundRect(xx,yy-10,width,20,4);ctx.fill();text(str,xx+width/2,yy+.5,color,'center',12,600)}
 const nGrid=Math.max(3,Math.floor(ph/58)),raw=(high-low)/nGrid,magnitude=10**Math.floor(Math.log10(raw)),tick=[1,1.5,2,2.5,4,5,7.5,10].find(k=>k*magnitude>=raw)*magnitude;
 for(let p=Math.ceil(low/tick)*tick;p<high;p+=tick){line(left,y(p),right,y(p));if(Math.abs(y(p)-y(last(a)[4]))>15)text(num(p),w-9,y(p),gray,'right')}
 const stride=Math.ceil(count/(mobile?4:Math.floor(right/95)));
 for(let i=(stride-(start%stride))%stride;i<count;i+=stride){
  line(x(i),top,x(i),bottom,'#1f2631');let dateText=steps[tf]<14400000&&count*steps[tf]<86400000?clock(a[i][0]).slice(0,5):steps[tf]===604800000?date(a[i][0],7).slice(2):short(a[i][0]).slice(0,5);
  if(tf==='1h'&&count>24||tf==='15m'&&count>96||tf==='5m'&&count>288)dateText=short(a[i][0]).slice(3,8)+'시';
  if(x(i)>24)text(dateText,x(i),h-13,gray,'center')
 }
 if(opts.levels&&!offset){
  for(const [p,cl,lbl,shade] of [[s.top,red,'저항','#3a202a'],[s.bottom,green,'지지','#12342f']]){
   line(left,y(p),right,y(p),cl+'a6',[5,5]);pill(lbl+'  '+num(p),left+3,y(p),cl,shade,115)
  }
 }
 const maxVol=Math.max(...a.map(r=>r[5]))||1;
 for(let i=0;i<count;i++){
  const [,o,h,l,c,v]=a[i],cl=c>=o?green:red,b=Math.max(1,bw*.68);
  line(x(i),y(h),x(i),y(l),cl,[],Math.max(.8,Math.min(b*.25,1.3)));
  ctx.fillStyle=cl;ctx.fillRect(x(i)-b/2,Math.min(y(o),y(c)),b,Math.max(Math.abs(y(o)-y(c)),1.1));
  if(opts.volume){ctx.fillStyle=cl+'88';ctx.fillRect(x(i)-b/2,base,b,-(volH-5)*v/maxVol)}
 }
 function curve(v,map,cl,lw){ctx.strokeStyle=cl;ctx.lineWidth=lw;ctx.lineJoin='round';ctx.beginPath();v.slice(start,start+count).forEach((p,i)=>{if(p!=null)ctx.lineTo(x(i),map(p))});ctx.stroke()}
 if(opts.ema20)curve(fast,y,orange,1.65);
 if(opts.ema50)curve(slow,y,purple,1.65);
 let extraRead='';
 if(opts.intraday&&dayActive()){
  const q=getDay(tf);
  if(q){
   const mark=(t,s,exit=false)=>{
    const i=a.findIndex(b=>b[0]===t);if(i<0)return;
    const under=(s===1)!==exit;
    const yy=under?Math.min(y(a[i][3])+13,base-12):Math.max(12,y(a[i][2])-13);
    pill(exit?'종료':s>0?'롱':'숏',Math.max(0,x(i)-13),yy,'#0b1018',exit?orange:s>0?green:red);
   };
   for(const p of q.state.trades){mark(p.entryTime,p.side);mark(p.exitBar,p.side,true)}
   if(q.position)mark(q.position.entryTime,q.position.side);
   extraRead+='<span class="amber">단타 '+dayVariant()+' · 모의</span>';
  }
 }
 if(opts.channel&&isSignalChart()){
  const q=channelSignal();
  if(q){
   const event=(t,txt,col,under)=>{
    const i=a.findIndex(b=>b[0]===t);if(i<0)return;
    const yy=under?Math.min(y(a[i][3])+14,base-12):Math.max(12,y(a[i][2])-14);
    pill(txt,Math.max(0,x(i)-13),yy,'#0c1219',col);
   };
   for(const trade of q.trades){event(trade.entryTime,trade.side>0?'롱':'숏',trade.side>0?green:red,true);event(trade.exitBar,'종료',orange,false)}
   if(q.position)event(q.position.entryTime,q.position.side>0?'롱':'숏',q.position.side>0?green:red,true);
   if(q.confirmed)event(q.plan.time,q.confirmed>0?'롱':'숏',q.confirmed>0?green:red,true);
   if(q.plan.signal&&!q.position&&!q.confirmed)event(q.plan.time,'보류',gray,false);
   extraRead+='<span class="amber">60봉 돌파 · 모의</span>'
  }
 }
 if(opts.aiTrades&&aiCache?.k===keys()){
  const points=getValidation(aiCache).strategies.ai.trades;
  for(const point of points){
   const i=a.findIndex(b=>b[0]===point.entryTime);
   if(i<0)continue;
   const pos=point.side>0;
   const signalY=pos?Math.min(y(a[i][3])+12,base-11):Math.max(11,y(a[i][2])-12);
   pill(pos?'L':'S',x(i)-10,signalY,'#111820',pos?green:red)
  }
  extraRead+='<span class="blue">AI 모의 진입 · L 롱 / S 숏</span>'
 }
 if(opts.simulation){
  let points=runBacktest(s.a).trades;
  for(let trade of points){
   for(let [ts,inFlag] of [[trade.entryTime,true],[trade.exitTime-(trade.forced?steps[tf]:0),false]]){
    const i=a.findIndex(z=>z[0]===ts);if(i<0)continue;
    const yb=inFlag?Math.min(y(a[i][3])+13,top+ph-5):Math.max(top+7,y(a[i][2])-13);
    pill(inFlag?'B':trade.forced?'S*':'S',x(i)-10,yb,'#12161e',inFlag?green:red)
   }
  }
  extraRead+='<span class="amber">모의 돌파 · B 진입 / S 종료 / * 최종</span>'
 }
 if(opts.liquidations&&market==='perp'){
  for(let event of trades){
   const i=a.findIndex(b=>b[0]<=event.t&&event.t<b[0]+steps[tf]);
   if(i<0||event.p<low||event.p>high)continue;
   ctx.beginPath();ctx.arc(x(i),y(event.p),Math.min(12,3+Math.sqrt(event.q)),0,Math.PI*2);ctx.fillStyle=(event.long?red:green)+'a6';ctx.fill();ctx.strokeStyle='#eee';ctx.lineWidth=.7;ctx.stroke()
  }
  extraRead+='<span>청산 표본 '+trades.length+'건 · '+(force?'연결됨':'연결 대기')+'</span>'
 }
 if(opts.funding){
  const rates=new Map();
  for(let f of d.fund){
   const i=a.findIndex(b=>b[0]<=f.fundingTime&&f.fundingTime<b[0]+steps[tf]);if(i>=0)rates.set(i,+f.fundingRate*100)
  }
  for(let [i,v] of rates){const cl=v>0?green:v<0?red:gray;text('F',x(i),base-7,cl,'center',12,700)}
  const focus=cursor?Math.floor((cursor[0]-left)/bw):null;
  extraRead+='<span>선물 정산 F · '+(rates.has(focus)?pct(rates.get(focus),4):rates.size+'개 봉')+(waiting('fund')?' · 저장본':'')+'</span>'
 }
 if(opts.oi){
  const data=alignedOI().filter(b=>b.timestamp>=a[0][0]&&b.timestamp<last(a)[0]+steps[tf]);
  const values=data.map(b=>+b.sumOpenInterest),mn=Math.min(...values),mx=Math.max(...values);
  line(left,base,right,base);
  if(data.length>1){
   ctx.beginPath();ctx.lineWidth=1.6;ctx.strokeStyle=blue;
   data.forEach((b,i)=>{const xx=x((b.timestamp-a[0][0])/steps[tf]),yy=base+oiH-6-(values[i]-mn)/(mx-mn||1)*(oiH-24);ctx.lineTo(xx,yy)});ctx.stroke();
   text(fmt(mx),w-9,base+14,gray,'right');text(fmt(mn),w-9,base+oiH-9,gray,'right')
  }
  text('선물 OI · BTC'+(data.length<2?'  구간 내 자료 부족':''),left+4,base+11,blue);
  const hover=cursor?Math.floor((cursor[0]-left)/bw):count-1,ts=a[hover]?.[0];
  const f=data.filter(b=>b.timestamp>=ts&&b.timestamp<ts+steps[tf]).at(-1);
  extraRead+='<span class="blue">OI '+(f?fmt(f.sumOpenInterest)+' BTC':data.length?'최근 '+fmt(last(values))+' BTC':'—')+(!oiCache[oiPeriod()]&&waiting('oiHist')?' · 저장본':'')+'</span>'
 }
 if(opts.volume)text('Vol',w-10,base-volH*.55,gray,'right');
 if(opts.rsi){
  const ry=p=>bottom-p*rsiH/100;line(left,base+oiH,right,base+oiH);for(let i of [30,70]){line(left,ry(i),right,ry(i),'#4c4966',[4,4]);text(i,w-12,ry(i),gray,'right')}
  curve(power,ry,purple,1.4);text('RSI 14',left+4,base+oiH+12,purple)
 }
 line(left,bottom,right,bottom,'#303746');
 const val=last(a)[4],col=last(a)[1]<=val?green:red;
 if(!offset){line(left,y(val),right,y(val),col+'bb',[3,4]);pill(price(val),right,y(val),'#071e1c',col,w-right-2)}
 let idx=r.length-offset-1;
 if(cursor&&cursor[0]<right&&cursor[1]<bottom){
  const [cx,cy]=cursor,i=Math.max(0,Math.min(count-1,Math.floor((cx-left)/bw)));idx=start+i;
  line(x(i),top,x(i),bottom,'#6b7889',[4,4]);line(left,cy,right,cy,'#6b7889',[4,4]);pill(short(r[idx][0]),Math.min(right-100,Math.max(0,x(i)-48)),h-14,'#fff','#3b4658',110);
  if(cy<top+ph)pill(price(high-(cy-top)/ph*(high-low)),right,cy,'#fff','#485668',w-right)
 }
 const [,o,hh,ll,cc,v]=r[idx],ink=cc>=o?green:red;
 $('readout').innerHTML=(cursor?['시','고','저','종'].map((l,i)=>'<span>'+l+' <b style="color:'+ink+'">'+price(r[idx][1+i])+'</b></span>').join(''):'')+
 [[opts.ema20,orange,'EMA 20',price(fast[idx])],[opts.ema50,purple,'EMA 50',price(slow[idx])],[opts.volume,gray,'거래량',fmt(v,1)],[opts.rsi,blue,'RSI 14',fmt(power[idx],1)]].filter(u=>u[0]).map(([,color,name,value])=>'<span style="color:'+color+'"><em></em>'+name+' &nbsp;<b>'+value+'</b></span>').join('')+extraRead
}
function spark(a,color,bar=false){
 const n=a.length,low=Math.min(...a,bar?0:Infinity),hi=Math.max(...a,bar?0:-Infinity),w=260,dx=w/(n-1),y=v=>47-42*(v-low)/(hi-low||1);
 const points=a.map((v,i)=>[i*dx,y(v)].join(',')).join(' ');
 const id='grad'+color.slice(1);
 const interior=bar?a.map((v,i)=>'<rect x="'+i*w/n+'" y="'+Math.min(y(0),y(v))+'" width="'+w/n*.69+'" height="'+Math.max(1,Math.abs(y(v)-y(0)))+'" fill="'+(v>0?green:red)+'" rx="1.5" opacity=".85"/>').join(''):'<defs><linearGradient id="'+id+'" x1="0" y1="0" x2="0" y2="1"><stop stop-color="'+color+'" stop-opacity=".27"/><stop offset="100%" stop-color="'+color+'" stop-opacity="0"/></linearGradient></defs><polygon points="0,54 '+points+' 260,54" fill="url(#'+id+')"/><polyline points="'+points+'" fill="none" stroke="'+color+'" stroke-linejoin="round" stroke-width="2.1" />';
 return '<svg viewBox="0 0 260 54" class="spark" preserveAspectRatio="none" aria-hidden="true">'+interior+'</svg>'
}
function graph(series,dates,dec=1,suffix='',bar=false){
 const wide=innerWidth>680,W=wide?780:370,H=wide?266:228,pad=wide?79:65,vals=series.flatMap(s=>s[0]),min=Math.min(...vals,bar?0:Infinity),max=Math.max(...vals,bar?0:-Infinity),range=(max-min)||1;
 const y=v=>H-31-(H-54)*(v-min)/range,x=i=>pad+(W-pad-14)*i/(dates.length-1);
 let a='<svg class="responsive graph" viewBox="0 0 '+W+' '+H+'">';
 for(let i=0;i<=4;i++){let v=min+i*range/4;a+='<path d="M'+pad+' '+y(v)+'H'+W+'" stroke="#2b3340"/><text x="0" y="'+(y(v)+4)+'" fill="'+gray+'" font-size="'+(wide?15:12)+'">'+fmt(v,dec)+suffix+'</text>'}
 for(let j=0;j<=3;j++){let i=Math.round((dates.length-1)*j/3);a+='<text x="'+x(i)+'" y="'+(H-4)+'" text-anchor="'+(j===0?'start':j===3?'end':'middle')+'" fill="'+gray+'" font-size="'+(wide?15:12)+'">'+dates[i]+'</text>'}
 for(let [values,color] of series){
  let points=values.map((v,i)=>x(i)+','+y(v)).join(' ');
  a+=bar?values.map((v,i)=>'<rect x="'+(x(i)-4)+'" y="'+Math.min(y(0),y(v))+'" height="'+Math.max(1,Math.abs(y(0)-y(v)))+'" width="'+Math.min(10,(W-pad)/values.length*.75)+'" fill="'+(v>0?green:red)+'"><title>'+dates[i]+' · '+fmt(v,dec)+suffix+'</title></rect>').join(''):'<polyline fill="none" stroke-width="2.4" stroke-linejoin="round" stroke="'+color+'" points="'+points+'"/>'+values.map((v,i)=>'<circle cx="'+x(i)+'" cy="'+y(v)+'" r="4" opacity="0" fill="'+color+'"><title>'+dates[i]+' · '+fmt(v,dec)+suffix+'</title></circle>').join('');
 }
 return a+'</svg>'
}
