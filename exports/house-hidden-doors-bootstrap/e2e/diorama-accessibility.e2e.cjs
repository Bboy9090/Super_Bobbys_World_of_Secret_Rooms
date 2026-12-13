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
    window.__dioramaProbe={matrices:[],maxIndices:0,drawCalls:0,countsSeen:[]};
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
      if(this.canvas.id==="room-diorama-3d"){window.__dioramaProbe.maxIndices=Math.max(window.__dioramaProbe.maxIndices,count);window.__dioramaProbe.drawCalls+=1;window.__dioramaProbe.countsSeen.push(count);}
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
    return evaluate("({width:innerWidth,reduce:matchMedia('(prefers-reduced-motion: reduce)').matches,mesh:window.__dioramaProbe.maxIndices,drawCalls:window.__dioramaProbe.drawCalls,countsSeen:[...new Set(window.__dioramaProbe.countsSeen)],save:localStorage.getItem('bobbys-house-hidden-doors:save:v1'),layout:(()=>{const b=document.querySelector('.diorama-bar').getBoundingClientRect();return [...document.querySelector('.diorama-bar').children].map(el=>{const r=el.getBoundingClientRect();return {left:r.left,right:r.right,barLeft:b.left,barRight:b.right,top:r.top,bottom:r.bottom};});})()})");
  }
  async function sample(){
    await evaluate("window.__dioramaProbe.matrices.length=0");
    await delay(2400);
    return evaluate("({count:window.__dioramaProbe.matrices.length,distinct:new Set(window.__dioramaProbe.matrices.map(m=>JSON.stringify(m))).size})");
  }
  const narrow=await load(320,"reduce");
  check("320px viewport and actual sculpted GLB draw",narrow.width===320&&narrow.reduce&&narrow.mesh>36,narrow);
  check("no prior save",narrow.save===null,narrow.save);
  check("diorama children within bar",narrow.layout.every(r=>r.left>=r.barLeft-1&&r.right<=r.barRight+1),narrow.layout);
  const frozen=await sample();
  check("reduced motion remains fixed across timed HUD redraws",frozen.count>=2&&frozen.distinct===1,frozen);
  const wide=await load(1280,"no-preference");
  check("desktop layout remains side-by-side",wide.width===1280&&Math.abs(wide.layout[0].top-wide.layout[1].top)<wide.layout[0].bottom-wide.layout[0].top&&wide.layout[1].left>=wide.layout[0].right-1,wide.layout);
  const normal=await sample();
  check("default motion continues rotating",normal.count>=2&&normal.distinct>=2,normal);
  await call("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-motion",value:"reduce"}]});
  await delay(100);
  const switched=await sample();
  check("live preference change freezes rotation",switched.count>=2&&switched.distinct===1,switched);
  await call("Emulation.setEmulatedMedia",{features:[{name:"prefers-reduced-motion",value:"no-preference"}]});
  await delay(100);
  const resumed=await sample();
  check("live preference change resumes rotation",resumed.count>=2&&resumed.distinct>=2,resumed);
  console.log(checks.filter(c=>c.ok).length+"/"+checks.length+" browser checks passed");
  process.exitCode=checks.every(c=>c.ok)?0:1;
})().catch(e=>{console.error(e);process.exitCode=2;}).finally(()=>{socket?.close();proc?.kill();server.close();});
