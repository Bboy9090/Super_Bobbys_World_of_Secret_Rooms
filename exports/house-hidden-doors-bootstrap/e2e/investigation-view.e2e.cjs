const {chromium}=require('playwright');
const fs=require('node:fs'),path=require('node:path');
const OUT=process.env.HHD_OUT,URL=process.env.HHD_URL;
if(!OUT||!URL)throw Error('HHD_OUT and HHD_URL required');
const results=[];function check(name,ok,detail=''){results.push({name,ok:Boolean(ok),detail});console.log(ok?'PASS':'FAIL',name,detail);}
const ids=['foyer-wall-seam','foyer-pocket-watch','foyer-wax-seal','foyer-silver-compass','foyer-velvet-glove','foyer-oil-lantern'];
const delay=p=>p.waitForTimeout(120);
const geometry=p=>p.evaluate(()=>{
 const v=document.querySelector('.scene-viewport'),plane=v.querySelector('.investigation-plane'),svg=v.querySelector('.scene-svg'),c=v.querySelector('canvas');
 const r=v.getBoundingClientRect(),b=plane.getBoundingClientRect(),s=svg.getBoundingClientRect(),a=c?.getBoundingClientRect();
 return {w:r.width,h:r.height,x:r.x,y:r.y,pw:b.width,ph:b.height,px:b.left-r.left,py:b.top-r.top,zoom:Number(v.dataset.zoom),expanded:v.dataset.expanded,aligned:!a||Math.abs(a.left-s.left)<1&&Math.abs(a.top-s.top)<1&&Math.abs(a.width-s.width)<1&&Math.abs(a.height-s.height)<1,ratio:b.width/b.height,stage:Number(v.dataset.stageAspect)||2,scroll:document.documentElement.scrollWidth,screen:innerWidth};
});
const found=p=>p.locator('.hidden-obj.found-obj').count();
const score=p=>p.locator('#hud-score').textContent();
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,chromiumSandbox:true,headless:true});
 const errors=[];
 try{
  const ctx=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true,deviceScaleFactor:1});
  const p=await ctx.newPage();p.on('pageerror',e=>errors.push(String(e)));
  await p.goto(URL);await p.locator('#mode-toggle').tap();await delay(p);
  const base=await geometry(p);check('default full-room fit unchanged',Math.abs(base.ph-base.h)<1&&Math.abs(base.pw-base.w)<1&&base.zoom===1&&base.aligned,JSON.stringify(base));
  await p.locator('#investigation-expand').tap();await delay(p);
  // The portrait baseline is the 3:4 foyer stage (taller than the old 2:1 one), so expanded is compared with it: taller, and still on screen.
  let g=await geometry(p);check('expanded portrait is taller than the 3:4 baseline and fits the screen',g.h>base.h&&g.h<=844&&g.zoom>2&&g.expanded==='true',JSON.stringify(g));
  check('expanded canvas and hit layer use one stage projection (stage aspect)',g.aligned&&Math.abs(g.ratio-g.stage)<.005&&g.scroll<=g.screen+1);
  await p.locator('.scene-viewport').screenshot({path:path.join(OUT,'portrait-expanded.png')});
  const before=await score(p),n=await found(p),statusBefore=await p.locator("#status").textContent();
  // Real multi-touch injection via CDP. Pinch around a visible central location.
  const session=await ctx.newCDPSession(p);const v=await p.locator('.scene-viewport').boundingBox();
  const x=v.x+v.width/2,y=v.y+v.height/2;
  const points=(r)=>[{x:x-r,y,id:1},{x:x+r,y,id:2}];
  await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:points(35)});
  await session.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:points(53)});
  await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await delay(p);
  const pinched=await geometry(p);check('real two-finger pinch increases zoom',pinched.zoom>g.zoom+.1&&pinched.aligned,JSON.stringify(pinched));
  check('pinch does not score or find objects',await found(p)===n&&await score(p)===before);
  // Real touch drag with intermediate points; should pan, not trigger a miss/find.
  const old=await geometry(p);const touch=(xx)=>[{x:xx,y,id:3}];
  await session.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:touch(x)});
  for(const d of [15,35,65,95])await session.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:touch(x+d)});
  await session.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});await delay(p);
  const dragged=await geometry(p);check('touch drag pans shared plane',dragged.px>old.px+25&&dragged.aligned,JSON.stringify(dragged));
  check('drag does not score or find objects',await found(p)===n&&await score(p)===before);
  check('gesture input does not trigger a miss notice',await p.locator('#status').textContent()===statusBefore);
  await p.locator('#investigation-left').tap();await delay(p);const left=await geometry(p);
  check('accessible pan button moves toward left edge',left.px>=dragged.px+1&&left.aligned);
  // Keyboard focus moves clipped target into visible viewport, then tap real target.
  for(const id of ids){
   const el=p.locator('[data-hotspot="'+id+'"]');await el.focus();await delay(p);
   const b=await el.boundingBox(),r=await p.locator('.scene-viewport').boundingBox();
   const cx=b.x+b.width/2,cy=b.y+b.height/2;
   check('focus reveals '+id,cx>=r.x&&cx<=r.x+r.width&&cy>=r.y&&cy<=r.y+r.height);
   await p.touchscreen.tap(cx,cy);await delay(p);
   check('touch discovery after pan '+id,await el.evaluate(g=>g.classList.contains('found-obj')));
  }
  check('all six physical discoveries found in expanded view',await found(p)===6);
  check('expanded zoom survives gameplay rerenders',(await geometry(p)).zoom>2);
  await p.locator('.scene-viewport').screenshot({path:path.join(OUT,'portrait-found.png')});
  await p.locator('#investigation-fit').tap();await delay(p);
  const fit=await geometry(p);check('fit shows full undistorted room',fit.zoom===1&&fit.aligned&&Math.abs(fit.ratio-fit.stage)<.005);
  await p.locator('#investigation-expand').focus();await p.keyboard.press('Escape');await delay(p);
  check('Escape exits expanded mode',(await geometry(p)).expanded==='false');
  await p.selectOption('#challenge-select','mirror_mist');await p.locator('#ngplus-toggle').tap();await p.locator('#investigation-expand').tap();await delay(p);
  check('mirror and seeded mode retain aligned canvas and SVG',await p.locator('.foyer-env-canvas.mirror-mist').count()===1&&await p.locator('.scene-svg.mirror-mist').count()===1&&(await geometry(p)).aligned);
  const watch=p.locator('[data-hotspot="foyer-pocket-watch"]');await watch.focus();await p.keyboard.press('Enter');await delay(p);
  check('mirrored expanded keyboard discovery works',await watch.evaluate(g=>g.classList.contains('found-obj')));
  await p.locator('.scene-viewport').screenshot({path:path.join(OUT,'portrait-mirror.png')});
  await p.setViewportSize({width:844,height:390});await delay(p);const rotated=await geometry(p);
  check('rotation keeps projection aligned and bounds clamped',rotated.aligned&&Math.abs(rotated.ratio-2)<.005&&rotated.scroll<=rotated.screen+1);
  await ctx.close();
  const d=await browser.newContext({viewport:{width:1280,height:900}}),dp=await d.newPage();dp.on('pageerror',e=>errors.push(String(e)));await dp.goto(URL);await delay(dp);
  await dp.locator('#investigation-plus').click();await delay(dp);const dz=await geometry(dp);
  check('desktop zoom works',dz.zoom>1&&dz.aligned);
  await dp.locator('#investigation-fit').click();await delay(dp);check('desktop fit restores full view',(await geometry(dp)).zoom===1);
  const blank=await dp.locator('.scene-viewport').boundingBox();
  await dp.mouse.click(blank.x+blank.width*.5,blank.y+blank.height*.85);
  check('negative control: an ordinary empty-room click still registers a miss',/Nothing hidden there/.test(await dp.locator('#status').textContent()));

  await d.close();
  check('no page errors',errors.length===0,errors.join('; '));
 }finally{await browser.close();}
 fs.writeFileSync(path.join(OUT,'results.json'),JSON.stringify(results,null,2));const n=results.filter(x=>x.ok).length;console.log(n+'/'+results.length+' investigation view checks passed');process.exitCode=n===results.length?0:1;
})().catch(e=>{console.error(e);process.exitCode=2;});
