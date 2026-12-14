const {chromium}=require('playwright');
const fs=require('node:fs');const path=require('node:path');
const assert=require('node:assert/strict');
const {execFileSync}=require('node:child_process');
const OUT=process.env.HHD_OUT;const URL=process.env.HHD_URL;
if(!OUT||!URL)throw new Error('HHD_OUT and HHD_URL required');
const ids=['foyer-wall-seam','foyer-pocket-watch','foyer-wax-seal','foyer-silver-compass','foyer-velvet-glove','foyer-oil-lantern'];
const results=[];function check(name,ok,detail=''){results.push({name,ok:Boolean(ok),detail});console.log(ok?'PASS':'FAIL',name,detail);}
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,chromiumSandbox:true,headless:true});
 try{
  const ctx=await browser.newContext({viewport:{width:1280,height:900},deviceScaleFactor:1});
  const page=await ctx.newPage();const errors=[];page.on('pageerror',e=>errors.push(String(e)));
  await page.goto(URL);await page.waitForTimeout(500);
  const stage=page.locator('.scene-viewport');
  check('standard uses physical discovery meshes',await stage.getAttribute('data-discovery-renderer')==='physical-mesh');
  check('exact six physical hotspots',await page.locator('g.physical-obj').count()===6);
  check('unfound physical hotspots have no painted SVG glyphs',await page.locator('g.physical-obj > :not(circle):not(title)').count()===0);
  await stage.screenshot({path:path.join(OUT,'standard-unfound.png')});
  // Render the production mesh with and without physical draws at the same dimensions.
  const pixels=await page.evaluate(async()=>{
    const mod=await import('./src/foyerEnvironment3d.mjs');
    const c=document.createElement('canvas');c.style.cssText='position:fixed;left:0;top:0;width:1000px;height:500px';
    document.body.append(c);const env=mod.createFoyerEnvironment(c);
    if(!env?.isReady())throw Error('WebGL unavailable for differential test');
    env.setPhysicalObjects(false);if(!env.render())throw Error('base draw failed');const base=c.toDataURL('image/png');
    env.setPhysicalObjects(true);if(!env.render())throw Error('physical draw failed');const physical=c.toDataURL('image/png');
    env.dispose();c.remove();
    return {base,physical,anchors:mod.foyerViewBoxAnchors().byHotspot};
  });
  for(const key of ['base','physical'])fs.writeFileSync(path.join(OUT,key+'.png'),Buffer.from(pixels[key].split(',')[1],'base64'));
  fs.writeFileSync(path.join(OUT,'anchors.json'),JSON.stringify(pixels.anchors));
  const py=`from PIL import Image,ImageChops
import json,sys
from pathlib import Path
p=Path(sys.argv[1]); a=Image.open(p/'base.png').convert('RGB'); b=Image.open(p/'physical.png').convert('RGB'); d=ImageChops.difference(a,b)
anchors=json.loads((p/'anchors.json').read_text()); result={}
for id in sys.argv[2:]:
 q=anchors[id]; x,y=round(q['x']),round(q['y']); box=(max(0,x-24),max(0,y-24),min(a.width,x+24),min(a.height,y+24)); crop=d.crop(box); result[id]=sum(max(v)>12 for v in crop.getdata())
print(json.dumps(result))`;
  const counts=JSON.parse(execFileSync('python3',['-I','-c',py,OUT,...ids],{encoding:'utf8'}));
  for(const id of ids)check('actual visible pixels '+id,counts[id]>=12,counts[id]);
  const count=()=>page.locator('.physical-obj.found-obj').count();
  for(const id of ids){const before=await count();await page.locator('[data-hotspot="'+id+'"]').click();check('pointer discovery '+id,await count()===before+1);check('persistent mark '+id,await page.locator('[data-hotspot="'+id+'"] .found-check').count()===1);}
  await stage.screenshot({path:path.join(OUT,'standard-found.png')});
  check('all six found',await count()===6);
  await page.selectOption('#challenge-select','mirror_mist');await page.click('#new-game');await page.waitForTimeout(200);
  check('Mirror Mist keeps both physical canvas and interaction overlay mirrored',await page.locator('.foyer-env-canvas.mirror-mist').count()===1&&await page.locator('.scene-svg.mirror-mist').count()===1);
  await page.locator('[data-hotspot="foyer-pocket-watch"]').focus();await page.keyboard.press('Enter');
  check('mirrored physical clue works by keyboard',await page.locator('[data-hotspot="foyer-pocket-watch"].found-obj').count()===1);
  await stage.screenshot({path:path.join(OUT,'mirror.png')});
  await page.selectOption('#challenge-select','standard');await page.click('#new-game');await page.click('#ngplus-toggle');await page.waitForTimeout(200);
  check('NG+ explicitly uses physical discoveries',await stage.getAttribute('data-discovery-renderer')==='physical-mesh'&&/Physical discoveries \(NG\+\)/.test(await page.locator('.env-tag').textContent()));
  check('NG+ keeps all six interactive physical hotspots',await page.locator('g.hidden-obj').count()===6&&await page.locator('g.physical-obj').count()===6);
  await stage.screenshot({path:path.join(OUT,'ngplus.png')});
  await ctx.close();
  const mobile=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true,deviceScaleFactor:1});
  const mp=await mobile.newPage();mp.on('pageerror',e=>errors.push(String(e)));await mp.goto(URL);await mp.waitForTimeout(300);
  await mp.locator('[data-hotspot="foyer-pocket-watch"]').tap();
  check('mobile touch discovers physical watch',await mp.locator('[data-hotspot="foyer-pocket-watch"].found-obj').count()===1);
  await mp.locator('.scene-viewport').screenshot({path:path.join(OUT,'mobile.png')});await mobile.close();
  check('no page errors',errors.length===0,errors.join('; '));
 }finally{await browser.close();}
 fs.writeFileSync(path.join(OUT,'results.json'),JSON.stringify(results,null,2));
 const passed=results.filter(r=>r.ok).length;console.log(passed+'/'+results.length+' discovery checks passed');process.exitCode=passed===results.length?0:1;
})().catch(e=>{console.error(e);process.exitCode=2;});
