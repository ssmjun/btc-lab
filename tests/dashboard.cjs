const fs=require("fs"),vm=require("vm"),assert=require('node:assert/strict');
const root=__dirname+'/../',files=['seed.js','replay.js','engine.js','graphics.js','model.js','insight.js','trend.js','report.js','signals.js','intraday.js','intraday-report.js','intraday-ui.js','settlement.js','event-report.js','event-ui.js','app.js'],src=files.map(f=>fs.readFileSync(root+f,'utf8')).join('\n;');
const ctx=new Proxy({measureText:()=>({width:77})},{get:(o,k)=>o[k]||(()=>{})});
const html=fs.readFileSync(root+'research.html','utf8'),el={};
for(const [,id] of html.matchAll(/ id="([^"]+)"/g))el[id]={value:'',id,style:{},dataset:{},innerHTML:'',addEventListener(){},checkValidity:()=>true,showModal(){},classList:{add(){},remove(){},toggle(){},contains:()=>false},getContext:()=>ctx,clientWidth:900,clientHeight:412};
Object.assign(el.fee,{value:'5'});el.slip.value='2';el.strategy.value='breakout';el.oos.value='0';
const input=JSON.parse(require('node:zlib').gunzipSync(fs.readFileSync(root+'research/btc4h.json.gz')));
const c={console,assert,input,innerWidth:1330,devicePixelRatio:2,document:{querySelector:()=>null,querySelectorAll:()=>[],getElementById:k=>{assert(el[k],k);return el[k]},addEventListener(){}},location:{hash:''},window:{addEventListener(){},scrollTo(){}},localStorage:{getItem:()=>null,setItem(){}},ResizeObserver:class{observe(){}},setInterval(){},setTimeout(){},clearTimeout(){},fetch:async()=>{throw Error('offline')},el};
Object.assign(c,c.window);c.window=c;vm.createContext(c);
vm.runInContext(src+`
for(const m of Object.keys(venues)){
 market=m;
 for(const t of Object.keys(steps)){
  tf=t;$('btTf').value=tf;
  for (const p of Object.keys(pages)){
   page=p;if(p==='intraday'&&!dayActive())continue;render();state();
   if(p==='chart'){
    for(const w of [325,960]){$('plot').clientWidth=w;cursor=[143,166];draw();opts.aiTrades=opts.rsi=opts.oi=opts.funding=opts.simulation=opts.liquidations=true;draw();opts.aiTrades=opts.rsi=opts.oi=opts.funding=opts.simulation=opts.liquidations=false}
   }
   if(p==='backtest')for(const type of ['breakout','ema']) {$('strategy').value=type;bt();assert($('results').innerHTML.includes('순수익률')||$('results').innerHTML.includes('평가 기간에'),$('results').textContent)}
  }
  $('save').onclick();review();
 }
}
for(const stage of Object.keys(stageNames)){
 signalStage=stage;showExperiment();assert($('experiment').innerHTML.includes(stageNames[stage]));
 assert(!/NaN|undefined|Infinity/.test($('experiment').innerHTML))
}
market='perp';tf='4h';
const now=input.rows.at(-1)[0]+steps[tf]+30000;
Date.now=()=>now;
d[keys()]=input.rows.slice(-999).concat([[now-30000,49435,49440,49430,49435,10,5]]);
historyAt[keys()]=seen[keys()]=now;factors.funding=input.funding.slice(-500);
page='signals';render();
assert($('signalNow').innerHTML.includes('최근 모의 진입 보기'));
assert($('signalNow').innerHTML.includes('관망'));
openTrade();assert(offset>0);
page='chart';draw();assert($('readout').innerHTML.includes('60봉 돌파'));
seen[keys()]=now-46000;assert.equal(channelSignal(),null);
info();
for(const [k,e] of Object.entries(el))if(/NaN|undefined|Infinity/.test(e.innerHTML))throw Error(k+' bad value');
page='research';tf='5m';render();
assert($('evNow').innerHTML.includes('확인'));
for(const wait of ['5m','15m','1h'])for(const sample of ['test','early','recent','full'])for(const weight of ['1','0.25','0.5']){
 eventClick({wait,sample,weight});
 for(const k of ['evStats','evRisk','evCompare'])assert($(k).innerHTML.length>90&&!/NaN|undefined|Infinity/.test($(k).innerHTML));
}
assert(book.length===18);assert($('journals').innerHTML.length>200);
console.log('OK: 18 market-interval pairs, all ten views, both strategies, journal, price chart at two widths, no NaN.');
`,c);
