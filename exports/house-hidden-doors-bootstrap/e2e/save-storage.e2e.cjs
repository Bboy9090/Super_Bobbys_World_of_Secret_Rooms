// Real Chromium/Chrome CDP regression. Node >=22; CHROME_BIN must name an installed browser.
// No external packages, user profile, or network service. Only the local game is served.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const http = require("node:http");
const { spawn } = require("node:child_process");
const root = path.resolve(__dirname, "..");
const delay = ms => new Promise(r => setTimeout(r, ms));
const profile = fs.mkdtempSync(path.join(os.tmpdir(), "hhd-chrome-"));
const bin = process.env.CHROME_BIN;
if (!bin || !fs.existsSync(bin)) throw Error("Set CHROME_BIN to an installed Chrome/Chromium binary");
const mime = {".html":"text/html",".css":"text/css",".mjs":"text/javascript",".js":"text/javascript",".svg":"image/svg+xml",".glb":"model/gltf-binary",".json":"application/json",".png":"image/png"};
const server = http.createServer((req,res)=>{
  const file = path.resolve(root, "." + new URL(req.url,"http://127.0.0.1").pathname);
  if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) { res.writeHead(404);res.end();return; }
  res.setHeader("Content-Type", mime[path.extname(file)] || "application/octet-stream");
  fs.createReadStream(file).pipe(res);
});
let proc, socket;
async function until(fn, label, ms=20000) {
  const end=Date.now()+ms;
  while(Date.now()<end){const v=await fn();if(v)return v;await delay(100);}
  throw Error("Timed out: "+label);
}
(async()=>{
  await new Promise((resolve,reject)=>{server.once("error",reject);server.listen(0,"127.0.0.1",resolve);});
  const port=server.address().port;
  proc=spawn(bin,["--headless","--remote-debugging-port=0","--user-data-dir="+profile,"--no-first-run","--no-default-browser-check","--disable-background-networking","--disable-component-update","--disable-sync","--disable-extensions","--window-size=1280,900","about:blank"],{stdio:"ignore"});
  const active=path.join(profile,"DevToolsActivePort");
  await until(()=>fs.existsSync(active),"Chrome debug port");
  const debugPort=Number(fs.readFileSync(active,"utf8").split("\n")[0]);
  const target=await (await fetch("http://127.0.0.1:"+debugPort+"/json/new?about:blank",{method:"PUT"})).json();
  socket=new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve,reject)=>{socket.addEventListener("open",resolve,{once:true});socket.addEventListener("error",reject,{once:true});});
  let id=0;const pending=new Map();
  socket.addEventListener("message",({data})=>{const m=JSON.parse(data);const cb=pending.get(m.id);if(cb){pending.delete(m.id);cb(m);}});
  function call(method,params={}){
    return new Promise((resolve,reject)=>{
      const n=++id;
      const timeout=setTimeout(()=>{pending.delete(n);reject(Error("CDP timeout "+method));},10000);
      pending.set(n,m=>{clearTimeout(timeout);if(m.error)reject(Error(method+": "+m.error.message));else resolve(m.result);});
      socket.send(JSON.stringify({id:n,method,params}));
    });
  }
  async function evaluate(expression){
    const r=await call("Runtime.evaluate",{expression,returnByValue:true,awaitPromise:true});
    if(r.exceptionDetails)throw Error("Page evaluation failed: "+expression);
    return r.result.value;
  }
  await call("Page.enable");
  await call("Network.enable");
  // Only the loopback origin is used by the test, and the inspected game is offline.
  await call("Page.addScriptToEvaluateOnNewDocument",{source:"("+(()=>{
    const proto=WebGLRenderingContext.prototype;
    const locations=new WeakSet(), origGet=proto.getUniformLocation, origMatrix=proto.uniformMatrix4fv, origDraw=proto.drawElements;
    window.__dioramaProbe={matrices:[],maxIndices:0};
    proto.getUniformLocation=function(program,name){
      const location=origGet.call(this,program,name);
      if(location && name==="uModel" && this.canvas.id==="room-diorama-3d")locations.add(location);
      return location;
    };
    proto.uniformMatrix4fv=function(location,transpose,value){
      const result=origMatrix.call(this,location,transpose,value);
      if(location && locations.has(location)){
        const list=window.__dioramaProbe.matrices;
        list.push(Array.from(value));
        if(list.length>1000)list.shift();
      }
      return result;
    };
    proto.drawElements=function(mode,count,type,offset){
      const result=origDraw.call(this,mode,count,type,offset);
      if(this.canvas.id==="room-diorama-3d")window.__dioramaProbe.maxIndices=Math.max(window.__dioramaProbe.maxIndices,count);
      return result;
    };
  }).toString()+")()"});
  const checks=[];
  const check=(name,ok,detail)=>{checks.push({name,ok:!!ok});console.log((ok?"PASS ":"FAIL ")+name+" "+JSON.stringify(detail));};
  async function load(width,motion){
    await call("Emulation.setDeviceMetricsOverride",{width,height:900,deviceScaleFactor:1,mobile:false});
    await call("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-motion",value:motion}]});
    const url="http://127.0.0.1:"+port+"/index.html?motion="+motion;
    await call("Page.navigate",{url});
    await until(()=>evaluate("location.href==="+JSON.stringify(url)+" && document.readyState==='complete' && window.__dioramaProbe?.maxIndices>36"),"real sculpted GLB draw");
    return evaluate("({width:innerWidth,reduce:matchMedia('(prefers-reduced-motion: reduce)').matches,mesh:window.__dioramaProbe.maxIndices,save:localStorage.getItem('bobbys-house-hidden-doors:save:v1'),layout:(()=>{const b=document.querySelector('.diorama-bar').getBoundingClientRect();return [...document.querySelector('.diorama-bar').children].map(el=>{const r=el.getBoundingClientRect();return {left:r.left,right:r.right,barLeft:b.left,barRight:b.right,top:r.top,bottom:r.bottom};});})()})");
  }
  async function val(expr){return evaluate(expr);}
  async function status(){return val("document.querySelector('#status').textContent");}
  async function room(){return val("document.querySelector('#game').dataset.room");}
  async function click(selector){
    const pos=await val("(()=>{const e=document.querySelector("+JSON.stringify(selector)+");if(!e)throw Error('missing selector');e.scrollIntoView({block:'center'});const r=e.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2}})()");
    await call("Input.dispatchMouseEvent",{type:"mousePressed",button:"left",clickCount:1,...pos});
    await call("Input.dispatchMouseEvent",{type:"mouseReleased",button:"left",clickCount:1,...pos});
  }
  async function shot(name){const r=await call("Page.captureScreenshot",{format:"png"});fs.writeFileSync(path.join(process.env.HHD_OUT,name+".png"),Buffer.from(r.data,"base64"));}
  await load(1280,"reduce");
  const key="bobbys-house-hidden-doors:save:v1";
  check("initial room",await room()==="foyer",await room());
  await click("#load");
  check("missing save disclosed",/No saved investigation/.test(await status()),await status());
  await shot("foyer");
  await click('[data-hotspot="foyer-wall-seam"]');
  check("real pointer clue",/Found key clue/.test(await status()),await status());
  await click('[data-door="foyer-library"] button');
  check("door opened before traversal",await val("document.querySelector('[data-door=foyer-library] .door-state').textContent")==="open",await room());
  await click('[data-door="foyer-library"] button');
  check("actual library transition",await room()==="library",await room());
  await shot("library");
  const before=Date.now();
  await click("#save");
  const saved=await val("localStorage.getItem("+JSON.stringify(key)+")");
  const payload=JSON.parse(saved);
  check("actual save writes library state",payload.state.currentRoom==="library"&&/saved/i.test(await status()),await status());
  const stamp=Date.parse(payload.savedAt);
  check("save timestamp reflects current clock",stamp>=before&&stamp<=Date.now(),payload.savedAt);
  await val("window.__oldSet=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k==="+JSON.stringify(key)+")throw new DOMException('test quota','QuotaExceededError');return window.__oldSet.call(this,k,v)}");
  await click("#save");
  check("quota failure explicitly disclosed",/could not save|save failed/i.test(await status()),await status());
  check("previous save retained",await val("localStorage.getItem("+JSON.stringify(key)+")")===saved,"same payload");
  await val("Storage.prototype.setItem=window.__oldSet");
  await val("window.__oldGet=Storage.prototype.getItem;Storage.prototype.getItem=function(k){if(k==="+JSON.stringify(key)+")throw new DOMException('test denied','SecurityError');return window.__oldGet.call(this,k)}");
  await click("#load");
  check("denied storage read explicitly disclosed",/could not load|load failed/i.test(await status()),await status());
  check("denied read preserves live room",await room()==="library",await room());
  await val("Storage.prototype.getItem=window.__oldGet");
  await call("Page.reload");
  await until(()=>val("document.readyState==='complete' && document.querySelector('#game')?.dataset.room==='foyer'"),"reload foyer");
  await click("#load");
  check("actual reload restores saved library",await room()==="library"&&/restored/i.test(await status()),await status());
  await shot("restored");
  await click("#new-game");
  check("new run starts in foyer",await room()==="foyer",await room());
  await val("window.__oldSet=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k==="+JSON.stringify(key)+")return;return window.__oldSet.call(this,k,v)}");
  await click("#save");
  check("silent dropped write never reports success",/Could not save investigation/.test(await status()),await status());
  check("silent drop preserves prior primary and verified backup",
    await val("localStorage.getItem("+JSON.stringify(key)+")==="+JSON.stringify(saved)+" && localStorage.getItem("+JSON.stringify(key+":backup")+")==="+JSON.stringify(saved)), "exact previous bytes");
  await val("Storage.prototype.setItem=window.__oldSet");
  await click("#save");
  check("new valid save succeeds after storage restored",/progress saved/.test(await status()),await status());
  await val("localStorage.setItem("+JSON.stringify(key)+",'{')");
  await call("Page.reload");
  await until(()=>val("document.readyState==='complete' && document.querySelector('#game')?.dataset.room==='foyer'"),"reload foyer, damaged primary");
  await click("#load");
  check("verified backup restores prior library",await room()==="library"&&/restored from verified backup/.test(await status()),await status());
  await click("#save");
  check("damaged original preserved and save blocked",await val("localStorage.getItem("+JSON.stringify(key)+")==='{'")&&/Could not save investigation/.test(await status()),await status());
  const future=JSON.stringify({...payload,schemaVersion:2});
  await val("localStorage.setItem("+JSON.stringify(key)+","+JSON.stringify(future)+")");
  await click("#load");
  check("future schema refuses fallback",/version is unsupported/.test(await status()),await status());
  await click("#save");
  check("future schema preserved",await val("localStorage.getItem("+JSON.stringify(key)+")==="+JSON.stringify(future))&&/Could not save investigation/.test(await status()),await status());
  console.log(checks.filter(c=>c.ok).length+"/"+checks.length+" browser checks passed");
  process.exitCode=checks.every(c=>c.ok)?0:1;
})().catch(e=>{console.error(e);process.exitCode=2;}).finally(()=>{socket?.close();proc?.kill();server.close();});
