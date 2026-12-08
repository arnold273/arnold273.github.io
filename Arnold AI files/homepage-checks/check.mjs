import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as pause } from 'node:timers/promises';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const profile = path.join(here, 'browser-profile');
const temp = path.join(here, 'temp');
await mkdir(profile, { recursive: true });
await mkdir(temp, { recursive: true });
const chrome = spawn('C:/Program Files/Google/Chrome/Application/chrome.exe', [
  '--headless=new', '--remote-debugging-port=0', '--remote-allow-origins=*',
  '--disable-breakpad', '--disable-crash-reporter', '--disable-component-update',
  '--disable-background-networking', '--disable-sync', '--disable-gpu',
  '--no-first-run', '--no-default-browser-check', '--hide-scrollbars',
  '--user-data-dir=' + profile, 'about:blank',
], { cwd: here, windowsHide: true, env: { ...process.env, TEMP: temp, TMP: temp },
     stdio: ['ignore', 'ignore', 'pipe'] });
let browserLog = '';
chrome.stderr.on('data', chunk => { browserLog = (browserLog + chunk).slice(-5000); });
let socket;
const pending = new Map();
let nextId = 0;
const failures = [];
const bundleUrl = 'https://cdn.jsdelivr.net/npm/mathjax@3.2.2/es5/tex-svg.js';
const bundle = await readFile(path.join(here, 'mathjax-3.2.2-tex-svg.js'), 'base64');
function check(condition, label) {
  if (!condition) failures.push(label);
  console.log(condition ? 'PASS' : 'FAIL', label);
}
function send(method, params = {}) {
  const id = ++nextId;
  return new Promise((resolve, reject) => {
    pending.set(id, {resolve, reject});
    socket.send(JSON.stringify({id, method, params}));
  });
}
async function evaluate(expression) {
  const data = await send('Runtime.evaluate', { expression, returnByValue: true, awaitPromise: true });
  if (data.exceptionDetails) throw Error(data.exceptionDetails.exception?.description ?? data.exceptionDetails.text);
  return data.result.value;
}
async function until(predicate, label, timeout = 7000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    try { if (await predicate()) return; } catch {}
    await pause(60);
  }
  throw Error('Timeout ' + label);
}
const original = pathToFileURL(path.join(root, 'index.html')).href;
const design = pathToFileURL(path.join(root, 'indexAIdesign.html')).href;
const prior = pathToFileURL(path.join(here, 'pre-revision.html')).href;
const dataWidths = [[1440,1000],[768,1024],[390,844],[320,760]];
const panelWidths = [dataWidths[0],[1024,768],[834,1112],dataWidths[1],[641,900],[640,900],dataWidths[2],dataWidths[3]];
const saveShots = w => [1440,390,320].includes(w);
async function go(url) {
  await send('Page.navigate', {url});
  await until(() => evaluate('location.href === ' + JSON.stringify(url) + ' && document.readyState === "complete"'), url);
  await pause(130);
}
async function width(w, height) {
  await send('Emulation.setDeviceMetricsOverride', { width:w, height, deviceScaleFactor:1, mobile:w<=834 });
  await send('Emulation.setTouchEmulationEnabled', { enabled:w<=834 });
  await pause(80);
}
async function shot(name) {
  const {data} = await send('Page.captureScreenshot', { format:'png', captureBeyondViewport:false });
  await writeFile(path.join(here, name + '.png'), Buffer.from(data, 'base64'));
}
const shown = '(e => !!e && !!e.getClientRects().length && getComputedStyle(e).visibility !== "hidden")';
async function headings() {
  return evaluate('Array.from(document.querySelectorAll("h1,h2,h3")).filter(' + shown + ').map(h=>h.textContent.trim())');
}
async function expectHeading(text, label) {
  await until(async()=> (await headings()).some(h=>h.toLowerCase().includes(text)), label);
  check(true, label);
}
async function navigate(label) {
  const hash = '#'+label;
  await evaluate('document.querySelector(' + JSON.stringify('nav a[href="'+hash+'"]') + ').click()');
  await until(() => evaluate('location.hash === '+JSON.stringify(hash)), 'navigate '+hash);
  await pause(60);
}
async function confirmTop(label) {
  await pause(120);
  const state = await evaluate('({offset:scrollY, headerTop:document.querySelector("header").getBoundingClientRect().top})');
  check(state.offset===0 && state.headerTop>=-1, label+' starts at masthead (scrollY='+state.offset+')');
}
async function overview() {
  return evaluate(`({
    inner: innerWidth, scroll: document.documentElement.scrollWidth,
    nav: Array.from(document.querySelectorAll('nav a')).filter(`+shown+`).map(a=>a.textContent.trim()),
    excess: Array.from(document.querySelectorAll('body *')).filter(`+shown+`).filter(e=>{
      const r=e.getBoundingClientRect();return r.left < -1 || r.right>innerWidth+1;
    }).slice(0,8).map(e=>[e.tagName,e.className,e.getBoundingClientRect().right]),
    brokenImages: Array.from(document.images).filter(`+shown+`).filter(e=>e.complete && !e.naturalWidth).map(e=>e.getAttribute('src')),
    visible: document.body.innerText.slice(0,120),
  })`);
}
async function archiveInventory() {
  return evaluate(`({
      abstracts: Array.from(document.querySelectorAll('.paper-abstract')).map(e=>[e.id,e.textContent.replace(/\\s+/g,' ').trim()]),
      paperLinks: Array.from(document.querySelector('.abstract-toggle')?.closest('ol')?.querySelectorAll('a[href]')||[]).map(e=>e.getAttribute('href')),
      count: document.querySelector('.abstract-toggle')?.closest('ol')?.children.length
  })`);
}
async function rowMetrics(selector) {
  return evaluate(`(()=>{
    const items=Array.from(document.querySelector(`+JSON.stringify(selector)+`).children);
    const rows=items.map(li=>li.getBoundingClientRect());
    return {count:rows.length,firstFive:rows.slice(0,5).map((r,i)=>Math.round(rows[i+1].top-r.top)),
      mean:Math.round((rows[5].top-rows[0].top)/5),
      visible:rows.filter(r=>r.top>=-1 && r.top<innerHeight).length,
      full:rows.filter(r=>r.top>=-1 && r.bottom<=innerHeight+1).length};
  })()`);
}
async function measureArchive(url, name) {
  const samples={};
  for(const [w,h] of dataWidths) {
    samples[w]={};
    await width(w,h);
    for(const [page,id] of [['publications','tab3'],['video','tab2']]) {
      if(name==='original') {
        await go(url);
        await evaluate(`(()=>{
          document.querySelectorAll('.tab-pane').forEach(p=>{
            p.classList.toggle('active',p.id===`+JSON.stringify(id)+`);
            p.classList.toggle('in',p.id===`+JSON.stringify(id)+`);
          }); window.scrollTo(0,0); 
        })()`);
      } else {
        await go(url+'#'+page);
      }
      samples[w][page]=await rowMetrics('#'+(name==='original'?id:page)+' ol');
    }
  }
  await writeFile(path.join(here, name+'-density.json'),JSON.stringify(samples,null,2));
  return samples;
}
async function testMobileMath(w) {
  for(const i of [0,3,15]) {
    const setup=await evaluate(`(()=>{ const b=document.querySelectorAll('.abstract-toggle')[`+i+`];
      b.click();return b.getAttribute('aria-controls'); })()`);
    const sel = 'document.getElementById('+JSON.stringify(setup)+')';
    await until(()=>evaluate(sel+'.dataset.typeset==="true"'),'math typesetting '+setup);
    const result=await evaluate(`(()=>{ const p=`+sel+`; return {
      doc:document.documentElement.scrollWidth, w:innerWidth,
      math:p.querySelectorAll('mjx-container svg').length, error:p.querySelectorAll('[data-mml-node="merror"]').length,
      rect:p.getBoundingClientRect().right, panelWidth:p.clientWidth, contentWidth:p.scrollWidth } })()`);
    check(result.doc===w && result.math>0 && result.rect<=w+1 && result.error===0, 'Expanded abstract '+(i+1)+' fits at '+w+'px with '+result.math+' equations');
    if(result.doc!==w || result.error || !result.math) console.log('Mobile math',result);
    await evaluate('document.querySelectorAll(".abstract-toggle")['+i+'].click()');
  }
}
try {
  await until(async()=> {
    if(chrome.exitCode!==null) return false;
    const port = (await readFile(path.join(profile, 'DevToolsActivePort'),'utf8')).split(/\r?\n/)[0];
    const tabs = await fetch('http://127.0.0.1:'+port+'/json/list').then(r=>r.json());
    const target=tabs.find(t=>t.type==='page');
    if (!target) return false;
    socket = new WebSocket(target.webSocketDebuggerUrl);
    await new Promise((ok,no)=>{socket.onopen=ok;socket.onerror=no;});
    return true;
  },'launching Chrome',12000);
  socket.onmessage = event => {
    const message=JSON.parse(event.data);
    if(message.method==='Fetch.requestPaused') {
      const {requestId, request} = message.params;
      const allowBundle = request.url === bundleUrl;
      const method = allowBundle ? 'Fetch.fulfillRequest' : 'Fetch.failRequest';
      const params = allowBundle ? {requestId, responseCode:200,
        responseHeaders:[{name:'Content-Type',value:'text/javascript'}],body:bundle} :
        {requestId,errorReason:'BlockedByClient'};
      send(method,params).catch(()=>{});
      return;
    }
    const request=pending.get(message.id);
    if(!request) return;
    pending.delete(message.id);
    if(message.error) request.reject(Error(message.error.message));
    else request.resolve(message.result);
  };
  await send('Page.enable');
  await send('Network.enable');
  await send('Fetch.enable',{patterns:[{urlPattern:'http://*'},{urlPattern:'https://*'}]});
  await width(1440,1000);
  await go(original);
  const originalArchive = await archiveInventory();
  console.log('Source papers', originalArchive.count, 'abstracts',originalArchive.abstracts.length);
  if(process.argv.includes('--portrait')) {
    for(const [w,h] of dataWidths) {
      await width(w,h);
      await go(design);
      const photo=await evaluate(`(()=>{
        const image=document.querySelector('#home img[src*="profile5"]');
        const wrapper=image?.parentElement;
        if(!image||!wrapper) return {};
        const r=image.getBoundingClientRect(), style=getComputedStyle(wrapper);
        return {native:image.naturalWidth,loaded:image.complete,rendered:[r.width,r.height],left:r.left,right:r.right,top:r.top,
          svg:!!wrapper.querySelector('svg'),background:style.backgroundColor,image:style.backgroundImage,
          screen:innerWidth, documentWidth:document.documentElement.scrollWidth};
      })()`);
      check(photo.loaded && photo.native===678 && photo.rendered[0]>0 && photo.rendered[1]>0 && photo.top>=0 && photo.right<=w && photo.left>=0, 'Portrait loads and fits at '+w+'px');
      check(photo.background==='rgba(0, 0, 0, 0)' && photo.image==='none' && !photo.svg, 'Portrait backdrop is clear at '+w+'px');
      check(photo.documentWidth===w && photo.screen===w,'Home fits at '+w+'px');
      console.log('Photo',w,JSON.stringify(photo));
      if(saveShots(w)) await shot('revised-home-'+w);
    }
  } else if(process.argv.includes('--baseline')) {
    console.log('Prior design', JSON.stringify(await measureArchive(prior,'previous')));
    console.log('Original', JSON.stringify(await measureArchive(original,'original')));
  } else if(!process.argv.includes('--smoke')) {
    await go(design);
    const archive=await archiveInventory();
    check(archive.count===originalArchive.count,'Publication paper count matches source');
    check(JSON.stringify(archive.abstracts)===JSON.stringify(originalArchive.abstracts),'Every abstract matches the original');
    check(JSON.stringify(archive.paperLinks)===JSON.stringify(originalArchive.paperLinks),'Publication links match the original');
    const currentMetrics=await measureArchive(design,'revised');
    const priorMetrics=JSON.parse(await readFile(path.join(here,'previous-density.json')));
    for(const [w,h] of dataWidths) {
      for(const page of ['publications','video']) {
        const newRow=currentMetrics[w][page],oldRow=priorMetrics[w][page];
        check(newRow.mean<oldRow.mean, 'Average first-five '+page+' row pitch at '+w+'px reduced from '+oldRow.mean+'px to '+newRow.mean+'px; '+newRow.visible+' entries start onscreen');
      }
    }
    for(const [w,h] of panelWidths) {
      await width(w,h);
      await go(design);
      if(saveShots(w)) await shot('revised-home-'+w);
      const noActions = await evaluate("!document.querySelector('#home .intro a[href=\"#publications\"],#home .intro a[href=\"#contact\"],#home .actions')");
      check(noActions,'Home has no Publications/Contact action row at '+w+'px');
      for(const page of ['home','publications','video','team','personal']) {
        if(page!=='home') await navigate(page);
        await confirmTop(page+' at '+w+'px');
        const report=await overview();
        check(report.scroll === report.inner, 'No horizontal overflow in '+page+' at '+w+'px');
        check(report.brokenImages.length===0,'Visible images load in '+page+' at '+w+'px');
        check(report.nav.filter(n=>['home','publications','video','team','personal'].includes(n.toLowerCase())).length===5,'All five navigation links visible at '+w+'px '+page);
        if(report.scroll!==report.inner||report.brokenImages.length) console.log(report);
        if((page==='publications'||page==='video') && saveShots(w)) await shot('revised-'+page+'-'+w);
        if(page==='publications' && w<=390) await testMobileMath(w);
        if(page==='team') {
          const membership = await evaluate("Array.from(document.querySelectorAll('#team li')).find(li=>li.textContent.includes('Orr Fischer'))?.textContent");
          check(/2024\s*[-–—]\s*2026/.test(membership),'Orr Fischer shows 2024–2026 at '+w+'px');
        }
      }
    }
    await width(1440,1000);
    for(const [id, expected] of [['tab2','video'],['tab3','publications'],['tab4','team'],['tab5','personal']]) {
      await go(design+'#'+id);
      await expectHeading(expected,'Direct legacy #'+id+' opens '+expected);
      await confirmTop('Legacy #'+id);
    }
    for (const id of ['home','publications','video','team','personal']) {
      await go(design+'#'+id);
      await confirmTop('Direct #'+id);
    }
    await go(design+'#publications');
    await evaluate("document.querySelector('.abstract-toggle').click()");
    await until(()=>evaluate("document.querySelector('.paper-abstract').dataset.typeset === 'true'"), 'genuine MathJax typesets the open abstract');
    const math=await evaluate(`(()=>{
      const panel=document.querySelector('.paper-abstract');
      return {version:MathJax.version,svgs:panel.querySelectorAll('mjx-container[jax="SVG"] svg').length,
        errors:panel.querySelectorAll('mjx-merror,[data-mml-node="merror"]').length};
    })()`);
    check(math.version==='3.2.2' && math.svgs>0 && math.errors===0, 'MathJax '+math.version+' rendered '+math.svgs+' equations with zero errors');
    await evaluate("document.querySelector('.abstract-toggle').click()");
    const toggleTest=await evaluate(`(()=>{
      const buttons=Array.from(document.querySelectorAll('.abstract-toggle'));
      return buttons.length>0 && buttons.every(b=>{
        const p=document.getElementById(b.getAttribute('aria-controls'));
        if(!p||!p.hidden||b.getAttribute('aria-expanded')!=='false') return false;
        b.click();
        const open=!p.hidden && b.getAttribute('aria-expanded')==='true' && !!p.getClientRects().length && p.textContent.trim().length>0;
        b.click();
        return open && p.hidden && b.getAttribute('aria-expanded')==='false';
      });
    })()`);
    check(toggleTest,'Every abstract opens and closes with the matching accessible state');
    await navigate('team');
    await navigate('video');
    await evaluate('history.back()');
    await expectHeading('team','Back restores team');
    await confirmTop('Back');
    await evaluate('history.forward()');
    await expectHeading('video','Forward restores video');
    await confirmTop('Forward');
    await navigate('team');
    const jump = await evaluate(`(()=>{
      const link=document.querySelector('#team a[href="#contact"]');
      if(!link) return null;
      link.click(); return link.getAttribute('href');
    })()`);
    if(jump) {
      await pause(850);
      const location=await evaluate(`(()=>{
        const el=document.getElementById(`+JSON.stringify(jump.slice(1))+`);
        if(!el) return null;
        const r=el.getBoundingClientRect(); return {height:r.height,top:r.top,scroll:scrollY,screen:innerHeight};
      })()`);
      check(location?.height>0 && location.top < location.screen && location.top>=-5, 'Team email link displays the home contact details');
      console.log('Contact',jump,location);
    } else check(false, 'A contact jump exists');
  }
  if(failures.length) process.exitCode=1;
} catch (error) {
  console.error(String(error), browserLog);
  process.exitCode=1;
} finally {
  if(socket?.readyState===1) {
    socket.send(JSON.stringify({id: ++nextId,method:'Browser.close'}));
    socket.close();
  }
  await pause(300);
  if(chrome.exitCode===null) chrome.kill();
}
