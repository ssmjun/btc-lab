/* BTC Note | Local, distance-weighted nearest-neighbour regression.
 * Inputs use UTC milliseconds. All decisions use information available at t.
 * The published model uses only completed bars. preview() is deliberately separate.
 */
const BTCModel = (() => {
  "use strict";
  const DAY=86400000, H=3, K=24, BURN=60;
  const mean=a=>a.reduce((s,n)=>s+n,0)/a.length;
  const cap=(x,lim=2)=>Math.max(-lim,Math.min(lim,x));
  const maxH=a=>Math.max(...a.map(b=>b[2])), minL=a=>Math.min(...a.map(b=>b[3]));
  const round=x=>Number.isFinite(x)?Math.round(x*1e6)/1e6:null;
  function smoothed(a,n,alpha=1/n) {
    let m=mean(a.slice(0,n));
    return a.map((x,i)=>i<n-1?null:i===n-1?m:m+=alpha*(x-m));
  }
  function latest(a,t,ttl) {
    let x=0,y=a.length;
    while(x<y){const z=(x+y)>>1; if(a[z][0]<=t)x=z+1;else y=z}
    return x>0&&t-a[x-1][0]<=ttl&&Number.isFinite(a[x-1][0])&&Number.isFinite(a[x-1][1])?a[x-1]:null;
  }
  function validate(x) {
    if(!Number.isFinite(x.step)||x.step<=0||!Array.isArray(x.rows)||x.rows.length<120)throw Error("마감 봉 120개 이상이 필요합니다.");
    const a=x.rows;
    a.forEach(([t,o,h,l,c,v],i)=>{
      if(![t,o,h,l,c,v].every(Number.isFinite)||l<=0||v<0||Math.min(o,c)<l||Math.max(o,c)>h||(i&&t-a[i-1][0]!==x.step))throw Error("봉 가격, 거래량 또는 연속성 오류");
    });
    if(!Number.isFinite(x.asof)||a.at(-1)[0]+x.step>x.asof)throw Error("미완성 봉이 포함됐습니다.");
  }
  function features(input) {
    const {rows:a,step,oi=[],funding:events=[],chain=[]}=input, c=a.map(b=>b[4]);
    // Historical files may normalize cash-flow timestamps to the 8 h grid.
    // Only use a rate as a feature after its actual publication time.
    const published=input.fundingRawTimes?.length?
      new Map(input.fundingRawTimes.map(t=>[t-t%FUNDING_INTERVAL,t])):null;
    const funding=published?events.map(([t,rate])=>[published.get(t)??t,rate]):events;
    const tr=a.map((b,i)=>Math.max(b[2],c[i-1]??b[1])-Math.min(b[3],c[i-1]??b[1]));
    const atr=smoothed(tr,14), e=smoothed(c,20,2/21), slow=smoothed(c,50,2/51);
    const dif=c.slice(1).map((v,i)=>v-c[i]);
    const up=smoothed(dif.map(v=>Math.max(v,0)),14),dn=smoothed(dif.map(v=>Math.max(-v,0)),14);
    const dm=a.map((b,i)=>i?[b[2]-a[i-1][2],a[i-1][3]-b[3]]:[0,0]);
    const plus=smoothed(dm.map(([p,m])=>p>m&&p>0?p:0),14),minus=smoothed(dm.map(([p,m])=>m>p&&m>0?m:0),14);
    const adx=smoothed(plus.slice(13).map((v,j)=>100*Math.abs(v-minus[j+13])/(v+minus[j+13]||1)),14);
    return a.map((b,i)=>{
      if(i<BURN)return null;
      const [t,o,h,l,q,v]=b, end=t+step, z=atr[i]||q*.00001;
      const prior=a.slice(i-20,i),top=maxH(prior),bottom=minL(prior),vols=prior.map(x=>x[5]).sort((a,b)=>a-b);
      const ratio=v/((vols[9]+vols[10])/2||1), prev=a.slice(i-2,i+1);
      const rsi=up[i-1]+dn[i-1]?100*up[i-1]/(up[i-1]+dn[i-1]):50;
      const ax=adx[i-13],gap=(e[i]-slow[i])/z,slope=(e[i]-e[i-4])/z;
      const m=(q-c[i-3])/z,mid=(q-c[i-12])/z,loc=(q-bottom)/(top-bottom||z);
      const trend=ax>=21&&gap*slope>0?Math.sign(gap):0;
      const shock=tr[i]>2.8*atr[i-1]||h>top&&l<bottom;
      const taker=prev.every(r=>Number.isFinite(r[6])&&r[6]>=0&&r[6]<=r[5])&&prev.some(r=>r[5])?
        100*prev.reduce((s,r)=>s+2*r[6]-r[5],0)/prev.reduce((s,r)=>s+r[5],0):null;
      const oi1=latest(oi,end,0),oi0=latest(oi,end-step,0);
      const oiPct=oi0&&oi1&&oi0[1]>0&&oi1[1]>0?100*(oi1[1]/oi0[1]-1):null;
      const rate=latest(funding,end,9*3600000),fundPct=rate?100*rate[1]:null;
      const today=latest(chain,end,DAY-1),week=today&&latest(chain,today[0]-7*DAY,0);
      const chainPct=week&&week[1]>0&&today[1]>0?100*(today[1]/week[1]-1):null;
      const breakout=ratio>=1.1?(q>top?1:q<bottom?-1:0):0;
      const pullback=trend===1&&l<=e[i]+z*.25&&q>e[i]&&q>o?1:
                     trend===-1&&h>=e[i]-z*.25&&q<e[i]&&q<o?-1:0;
      const reversal=ax<23?(l<bottom&&q>bottom&&rsi<48?1:h>top&&q<top&&rsi>52?-1:0):0;
      const vec=[gap/1.7,slope*1.5,(q-e[i])/z/1.8,m/2,mid/4,(q-c[i-48])/z/7,(rsi-50)/24,
        (ax-22)/20,2*loc-1,Math.log(Math.max(.02,ratio)),(q-o)/z,
        (2*q-h-l)/(h-l||1),Math.log(z/(atr[i-20]||z))*2,(q-c[i-1])/z].map(v=>cap(v));
      // Optional features do not backfill indicator history from today's value.
      const ext=[taker==null?null:cap(taker/15),oiPct==null?null:cap(oiPct/2),
        fundPct==null?null:cap(fundPct/.025),chainPct==null?null:cap(chainPct/40)];
      return {time:end,price:q,atr:z,top,bottom,ema20:e[i],ema50:slow[i],rsi,adx:ax,ratio,trend,shock,
        taker,oiPct,fundPct,chainPct,breakout,pullback,reversal,vec,ext,movePct:100*(q/c[i-1]-1),
        longRisk:Math.min(1.8*z,Math.max(1.1*z,q-minL(prev)+.15*z)),
        shortRisk:Math.min(1.8*z,Math.max(1.1*z,maxH(prev)-q+.15*z))};
    });
  }
  function plan(f,side,entry=f.price) {
    const risk=side>0?f.longRisk:f.shortRisk;
    return {entry,stop:entry-side*risk,target:entry+side*1.65*risk,risk};
  }
  // Binance BTCUSDT USD-M. The published timestamp may lag the UTC settlement
  // by milliseconds. Normalize only cash flows. Indicators retain publication time.
  const FUNDING_INTERVAL=8*3600000;
  const noFunding=()=>({fundingPct:0,fundingCount:0,fundingMissing:0});
  function createFunding(events=[]) {
    const slots=new Map();
    for(const [ms,rate,mark] of events){
      if(!Number.isSafeInteger(ms)||ms<0)throw Error("펀딩 정산 시각 오류");
      const t=ms%FUNDING_INTERVAL<60000?ms-ms%FUNDING_INTERVAL:ms;
      const valid=Number.isFinite(rate)&&Number.isFinite(mark)&&mark>0;
      const value=valid?rate*mark:null;
      // A duplicate cannot be charged twice. Conflicting values are unknown.
      slots.set(t,slots.has(t)&&slots.get(t)!==value?null:value);
    }
    const times=[...slots.keys()].sort((a,b)=>a-b);
    return function funding(entryMs,exitExclusiveMs,entry,side) {
      if(![entryMs,exitExclusiveMs].every(Number.isSafeInteger)||exitExclusiveMs<entryMs||
         !Number.isFinite(entry)||entry<=0||Math.abs(side)!==1)throw Error("펀딩 계산 입력 오류");
      const result=noFunding();
      // An entry at the settlement instant does not earn/pay that settlement.
      result.fundingMissing=Math.max(0,Math.ceil(exitExclusiveMs/FUNDING_INTERVAL)
        -Math.floor(entryMs/FUNDING_INTERVAL)-1);
      let lo=0,hi=times.length;
      while(lo<hi){const m=(lo+hi)>>1;if(times[m]<=entryMs)lo=m+1;else hi=m}
      for(let i=lo;i<times.length&&times[i]<exitExclusiveMs;i++){
        const t=times[i],value=slots.get(t);
        if(t%FUNDING_INTERVAL===0)result.fundingMissing--;
        if(value==null){result.fundingMissing++;continue}
        result.fundingPct-=side*value/entry*100;
        result.fundingCount++;
      }
      return result;
    };
  }
  // Stop first if both levels are crossed inside a single OHLC candle.
  function settle(a,i,f,side,bps,funding=noFunding) {
    const p=plan(f,side,a[i+1][1]);
    let j=i+1,reason='time',exit=a[i+H][4];
    for(;j<=i+H;j++){
      const [,o,h,l]=a[j],bad=side>0?l:h,good=side>0?h:l;
      if(side*(o-p.stop)<=0){exit=o;reason='gap';break}
      if(side*(o-p.target)>=0){exit=p.target;reason='target';break}
      if(side*(bad-p.stop)<=0){exit=p.stop;reason='stop';break}
      if(side*(good-p.target)>=0){exit=p.target;reason='target';break}
    }
    j=Math.min(j,i+H);
    const gross=side*(exit/p.entry-1)*100,cost=bps/100*(1+exit/p.entry);
    const entryTime=a[i+1][0],exitBar=a[j][0];
    // A target/stop fill has no reliable intrabar time. Include funding through
    // its bar open only. A time exit holds until just before the next bar opens.
    const until=exitBar+(reason==='time'?entryTime-a[i][0]:1);
    const paid=funding(entryTime,until,p.entry,side);
    return {...p,side,exit,j,reason,gross,cost,net:gross-cost+paid.fundingPct,entryTime,exitBar,...paid};
  }
  function dist(a,b){
    let d=0;
    for(let k=0;k<a.vec.length;k++)d+=(a.vec[k]-b.vec[k])**2;
    let count=a.vec.length;
    for(let k=0;k<a.ext.length;k++){
      if(a.ext[k]==null)continue;
      const w=[1.15,1,.65,.35][k];
      d+=w*(b.ext[k]==null ? .6 : (a.ext[k]-b.ext[k])**2);count+=w;
    }
    return Math.sqrt(d/count);
  }
  function predict(f,features,outcomes,i,first=BURN){
    const candidates=[];
    // Purge the current bar as well as all unresolved future labels.
    for(let j=first;j+H<i;j++)candidates.push({j,d:dist(f,features[j])});
    candidates.sort((x,y)=>x.d-y.d||y.j-x.j);
    const selected=[],used=new Set();
    for(const pt of candidates){
      if(used.has(pt.j))continue;
      selected.push(pt);
      for(let k=pt.j-H+1;k<pt.j+H;k++)used.add(k);
      if(selected.length===K)break;
    }
    const weights=selected.map(p=>1/(.18+p.d)**2),sum=weights.reduce((s,x)=>s+x,0);
    function sideStats(side){
      if(!selected.length)return null;
      const trades=selected.map(p=>outcomes[p.j][side]);
      const weighted=fn=>trades.reduce((s,t,k)=>s+weights[k]*fn(t),0)/sum;
      return {edge:weighted(t=>t.net),riskUnits:weighted(t=>t.net*t.entry/(100*t.risk)),
        fundingPct:weighted(t=>t.fundingPct),fundingCount:trades.reduce((n,t)=>n+t.fundingCount,0),
        fundingMissing:trades.reduce((n,t)=>n+t.fundingMissing,0),
        wins:trades.filter(t=>t.net>0).length,costStress:weighted(t=>t.net-t.cost)};
    }
    const long=sideStats(1),short=sideStats(-1);
    let candidate=long&&long.edge!==short.edge?(long.edge>short.edge?1:-1):0;
    const best=candidate>0?long:short;
    const rejects=[];
    if(selected.length<16)rejects.push('sample');
    if(long?.fundingMissing||short?.fundingMissing)rejects.push('funding');
    if(f.shock)rejects.push('shock');
    if(!candidate||best.edge<=0||best.riskUnits<.08)rejects.push('edge');
    if(best&&best.costStress<=0)rejects.push('cost');
    if(f.trend&&candidate*f.trend<0&&!f.reversal)rejects.push('trend');
    if(f.taker!=null&&candidate*f.taker< -8)rejects.push('flow');
    if(f.oiPct>0&&f.fundPct!=null&&candidate*f.fundPct>.035)rejects.push('crowd');
    if(candidate&&f.reversal===-candidate)rejects.push('reversal');
    const signal=rejects.length?0:candidate;
    const overlap=f.ext.map((_,k)=>selected.filter(p=>features[p.j].ext[k]!=null).length);
    return {long,short,n:selected.length,overlap,candidate,signal,rejects,
      nearest:selected.slice(0,4).map(({j,d})=>({time:features[j].time,d:round(d),
        long:round(outcomes[j][1].net),short:round(outcomes[j][-1].net)}))};
  }
  function summarize(trades){
    let equity=1,peak=1,drawdown=0;
    for(const v of trades){equity*=1+v.net/100;peak=Math.max(peak,equity);drawdown=Math.min(drawdown,100*(equity/peak-1))}
    return {count:trades.length,returnPct:round(100*(equity-1)),drawdown:round(drawdown),
      // Sum in percentage points of each trade's entry notional, not compounded.
      fundingPct:round(trades.reduce((n,t)=>n+(t.fundingPct??0),0)),
      fundingCount:trades.reduce((n,t)=>n+(t.fundingCount??0),0),
      fundingMissing:trades.reduce((n,t)=>n+(t.fundingMissing??0),0),
      average:trades.length?round(mean(trades.map(t=>t.net))):null,
      win:trades.length?round(100*trades.filter(t=>t.net>0).length/trades.length):null,
      stressed:round(100*(trades.reduce((e,t)=>e*(1+(t.net-t.cost)/100),1)-1))};
  }
  function prepare(input,{fee=5,slip=2,window=input.rows?.length,legacy=false}={}){
    validate(input);
    if(![fee,slip].every(v=>Number.isFinite(v)&&v>=0&&v<1000))throw Error('비용은 각각 0 이상 1,000bp 미만으로 입력하세요.');
    if(!Number.isSafeInteger(window)||window<120)throw Error('비교 범위는 최소 120봉입니다.');
    const a=input.rows,n=a.length,ff=features(input),last=ff.at(-1),step=input.step;
    const perp=input.market==='perp',funding=perp?createFunding(input.funding):noFunding;
    // Legacy signals preserve pre-upgrade training labels. Test executions
    // below always settle actual funding, including in this comparison.
    const train=legacy?noFunding:funding;
    const outcomes=ff.map((f,i)=>!f||i+H>=n?null:
      ({1:settle(a,i,f,1,fee+slip,train),'-1':settle(a,i,f,-1,fee+slip,train)}));
    const first=i=>BURN+Math.max(0,i+1-window);
    const prediction=i=>predict(ff[i],ff,outcomes,i,first(i));
    function evaluate(from=Math.max(100,Math.floor(.70*n)),to=n){
      if(!Number.isSafeInteger(from)||!Number.isSafeInteger(to)||from<100||from+H>to||to>n)
        throw Error('평가 기간 오류');
      const strategies={ai:[],breakout:[],pullback:[],reversal:[]};
      const allowed={ai:0,breakout:0,pullback:0,reversal:0};
      for(let i=from-1;i+H<to;i++){
        const f=ff[i],p=allowed.ai>i?null:prediction(i);
        for(const key of Object.keys(strategies)){
          if(allowed[key]>i)continue;
          const side=key==='ai'?p.signal:(f.shock?0:f[key]);
          if(!side)continue;
          const trade=legacy?settle(a,i,f,side,fee+slip,funding):outcomes[i][side];
          strategies[key].push({...trade,signalTime:f.time});
          allowed[key]=trade.j;
        }
      }
      const result={};
      for(const [key,trades] of Object.entries(strategies)){
        result[key]={...summarize(trades),long:summarize(trades.filter(t=>t.side>0)),
          short:summarize(trades.filter(t=>t.side<0)),trades};
      }
      const start=a[from][0],end=a[to-1][0]+step,entry=a[from][1],ratio=a[to-1][4]/entry;
      const holdFunding=funding(start,end,entry,1);
      let holdExhaustedAt=null,cash=0;
      if(perp)for(let i=from;i<to;i++){
        const t=a[i][0],r=a[i][4]/entry;
        cash+=funding(i===from?t:t-1,t+step,entry,1).fundingPct;
        if(100*r-(fee+slip)/100*(1+r)+cash<=0){holdExhaustedAt=t+step;break}
      }
      return {from:start,to:end,bars:to-from,fee,slip,perp,window,legacy,holdFunding,holdExhaustedAt,
        hold:holdExhaustedAt?-100:100*(ratio-1)-(fee+slip)/100*(1+ratio)+holdFunding.fundingPct,strategies:result};
    }
    return {a,n,ff,last,step,outcomes,prediction,evaluate};
  }
  // from = first entry row; to = exclusive end. Rolling neighbor windows
  // retain causal EMA/ATR warmup from the start of the supplied history.
  function walkForward(input,{from=999,to=input.rows.length,window=999,...options}={}){
    return prepare(input,{...options,window}).evaluate(from,to);
  }
  function fit(input,{fee=5,slip=2}={}){
    const {a,n,ff,last,step,outcomes,prediction,evaluate}=prepare(input,{fee,slip});
    const stale=Boolean(input.stale)||input.asof-last.time>=step;
    const asOf=prediction(n-1);
    if(stale){asOf.signal=0;asOf.rejects.unshift('stale')}
    const {vec,ext,...observation}=last;
    const window=a.slice(-20),volumes=window.map(b=>b[5]).sort((v,w)=>v-w);
    const next={above:maxH(window),below:minL(window),volume:1.1*(volumes[9]+volumes[10])/2,closeTime:last.time+step};
    const signal={...asOf,observation,next,plans:[plan(last,1),plan(last,-1)]};
    function preview(bar){
      if(!Array.isArray(bar)||bar[0]!==last.time||stale)return null;
      const [,o,h,l,c,v]=bar;
      if(![o,h,l,c,v].every(Number.isFinite)||v<0||l<=0||Math.min(o,c)<l||Math.max(o,c)>h)return null;
      // Hypothetical close at the current price. Retain previous closed volume;
      // OI, funding and on-chain values are capped to the last completed bar.
      const provisional=[...bar];provisional[5]=a.at(-1)[5];provisional[6]=null;
      const clipped={...input,rows:[...a,provisional]};
      for(const key of ['oi','funding','chain'])clipped[key]=(input[key]||[]).filter(r=>r[0]<=last.time);
      const f=features(clipped).at(-1);
      f.ext=last.ext.slice();f.oiPct=last.oiPct;f.fundPct=last.fundPct;f.taker=last.taker;
      return predict(f,ff,outcomes,n);
    }
    return {signal,preview,evaluate};
  }
  return {fit,features,settle,plan,createFunding,summarize,walkForward};
})();
if(typeof module!=='undefined'&&module.exports){
  module.exports=BTCModel;
  if(require.main===module){
    try{
      const x=JSON.parse(require('node:fs').readFileSync(0,'utf8'));
      const model=BTCModel.fit(x),evaluation=model.evaluate();
      if(!process.argv.includes('--full'))for(const s of Object.values(evaluation.strategies))delete s.trades;
      console.log(JSON.stringify({market:x.market,tf:x.tf,source:x.source,errors:x.errors,signal:model.signal,evaluation}));
    }catch(error){console.error(error.message);process.exitCode=1}
  }
}
