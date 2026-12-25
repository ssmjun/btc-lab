const fs=require("fs"),vm=require("vm"),assert=require('node:assert/strict');
const root=__dirname+'/../',files=['seed.js','replay.js','engine.js','graphics.js','model.js','insight.js','app.js'],src=files.map(f=>fs.readFileSync(root+f,'utf8')).join('\n;');
const ctx=new Proxy({measureText:()=>({width:77})},{get:(o,k)=>o[k]||(()=>{})});
const html=fs.readFileSync(root+'index.html','utf8'),el={};
for(const [,id] of html.matchAll(/ id="([^"]+)"/g))el[id]={value:'',id,style:{},dataset:{},innerHTML:'',addEventListener(){},checkValidity:()=>true,showModal(){},classList:{add(){},remove(){},toggle(){},contains:()=>false},getContext:()=>ctx,clientWidth:900,clientHeight:412};
Object.assign(el.fee,{value:'5'});el.slip.value='2';el.strategy.value='breakout';el.oos.value='0';
const c={console,assert,innerWidth:1330,devicePixelRatio:2,document:{querySelectorAll:()=>[],getElementById:k=>{assert(el[k],k);return el[k]},addEventListener(){}},location:{hash:''},window:{addEventListener(){},scrollTo(){}},localStorage:{getItem:()=>null,setItem(){}},ResizeObserver:class{observe(){}},setInterval(){},setTimeout(){},clearTimeout(){},fetch:async()=>{throw Error('offline')},el};
Object.assign(c,c.window);c.window=c;vm.createContext(c);
vm.runInContext(src+`
for(const m of Object.keys(venues)){
 market=m;
 for(const t of Object.keys(steps)){
  tf=t;$('btTf').value=tf;
  for (const p of Object.keys(pages)){
   page=p;render();state();
   if(p==='chart'){
    for(const w of [325,960]){$('plot').clientWidth=w;cursor=[143,166];draw();opts.aiTrades=opts.rsi=opts.oi=opts.funding=opts.simulation=opts.liquidations=true;draw();opts.aiTrades=opts.rsi=opts.oi=opts.funding=opts.simulation=opts.liquidations=false}
   }
   if(p==='backtest')for(const type of ['breakout','ema']) {$('strategy').value=type;bt();assert($('results').innerHTML.includes('순수익률')||$('results').innerHTML.includes('평가 기간에'),$('results').textContent)}
  }
  $('save').onclick();review();
 }
}
info();
for(const [k,e] of Object.entries(el))if(/NaN|undefined|Infinity/.test(e.innerHTML))throw Error(k+' bad value');
assert(book.length===18);assert($('journals').innerHTML.length>200);
console.log('OK: 18 market-interval pairs, all seven views, both strategies, journal, price chart at two widths, no NaN.');
`,c);
