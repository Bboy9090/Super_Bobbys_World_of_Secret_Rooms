const {chromium}=require('playwright');
const fs=require('node:fs'),path=require('node:path');
const {execFileSync}=require('node:child_process');
const OUT=process.env.HHD_OUT,URL=process.env.HHD_URL;
if(!OUT||!URL)throw Error('HHD_OUT and HHD_URL required');
const ids=['foyer-wall-seam','foyer-pocket-watch','foyer-wax-seal','foyer-silver-compass','foyer-velvet-glove','foyer-oil-lantern'];
const results=[];function check(name,ok,detail=''){results.push({name,ok:Boolean(ok),detail});console.log(ok?'PASS':'FAIL',name,detail);}
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,chromiumSandbox:true,headless:true});
 try{
  const ctx=await browser.newContext({viewport:{width:1280,height:900},deviceScaleFactor:1});
  const page=await ctx.newPage();const errors=[];page.on('pageerror',e=>errors.push(String(e)));
  await page.goto(URL);await page.locator('#mode-toggle').click();await page.locator('#ngplus-toggle').click();
  const seen=new Set();const stage=page.locator('.scene-viewport');
  for(let attempt=0;attempt<60&&seen.size<7;attempt++){
   const variant=Number(await stage.getAttribute('data-discovery-variant'));
   if(!seen.has(variant)){
    seen.add(variant);
    const actual=await page.locator('g.physical-obj').evaluateAll(gs=>gs.map(g=>{const m=/translate\(([-\d.]+), ([-\d.]+)\)/.exec(g.getAttribute('transform'));return {id:g.dataset.hotspot,x:Number(m[1]),y:Number(m[2])};}));
    const expected=await page.evaluate(async v=>(await import('./src/foyerEnvironment3d.mjs')).foyerViewBoxAnchors(v).byHotspot,variant);
    check('variant '+variant+' has six aligned physical hotspots',actual.length===6&&actual.every(g=>Math.hypot(g.x-expected[g.id].x,g.y-expected[g.id].y)<.01));
    await stage.screenshot({path:path.join(OUT,'variant-'+variant+'.png')});
    for(const id of ids){const el=page.locator('[data-hotspot="'+id+'"]');await el.click();check('variant '+variant+' discovers '+id,await el.evaluate(g=>g.classList.contains('found-obj')));}
    check('variant '+variant+' completes all six',await page.locator('g.physical-obj.found-obj').count()===6);
   }
   if(seen.size<7)await page.locator('#reroll-seed').click();
  }
  check('all seven variants reached through actual seed controls',seen.size===7,[...seen].join(','));
  // Independent same-camera draw comparison for every variant and each clue.
  const rendered=await page.evaluate(async()=>{
   const mod=await import('./src/foyerEnvironment3d.mjs'),c=document.createElement('canvas');
   c.style.cssText='position:fixed;left:0;top:0;width:1000px;height:500px';document.body.append(c);
   const env=mod.createFoyerEnvironment(c);if(!env?.isReady())throw Error('WebGL unavailable');
   env.setPhysicalObjects(false);if(!env.render())throw Error('base draw failed');const base=c.toDataURL('image/png');
   env.setPhysicalObjects(true);const variants=[];
   for(let v=1;v<=7;v++){env.setDiscoveryVariant(v);if(!env.render())throw Error('variant draw failed');variants.push({v,image:c.toDataURL('image/png'),anchors:mod.foyerViewBoxAnchors(v).byHotspot});}
   env.dispose();c.remove();return {base,variants};
  });
  fs.writeFileSync(path.join(OUT,'base.png'),Buffer.from(rendered.base.split(',')[1],'base64'));
  for(const v of rendered.variants){fs.writeFileSync(path.join(OUT,'mesh-'+v.v+'.png'),Buffer.from(v.image.split(',')[1],'base64'));fs.writeFileSync(path.join(OUT,'anchors-'+v.v+'.json'),JSON.stringify(v.anchors));}
  const py=`from PIL import Image,ImageChops
import json,sys
from pathlib import Path
p=Path(sys.argv[1]); a=Image.open(p/'base.png').convert('RGB'); out={}
for v in range(1,8):
 b=Image.open(p/f'mesh-{v}.png').convert('RGB'); d=ImageChops.difference(a,b); anchors=json.loads((p/f'anchors-{v}.json').read_text())
 for id in sys.argv[2:]:
  q=anchors[id]; x,y=round(q['x']),round(q['y']); crop=d.crop((max(0,x-24),max(0,y-24),min(a.width,x+24),min(a.height,y+24)));out[f'{v}:{id}']=sum(max(rgb)>12 for rgb in crop.getdata())
print(json.dumps(out))`;
  const counts=JSON.parse(execFileSync('python3',['-I','-c',py,OUT,...ids],{encoding:'utf8'}));
  for(const [id,n] of Object.entries(counts))check('visible pixels '+id,n>=12,n);
  await page.selectOption('#challenge-select','mirror_mist');await page.locator('#new-game').click();
  check('seeded mirror keeps physical layout',await stage.getAttribute('data-discovery-renderer')==='physical-mesh'&&await page.locator('.foyer-env-canvas.mirror-mist').count()===1&&await page.locator('.scene-svg.mirror-mist').count()===1);
  await page.locator('[data-hotspot="foyer-silver-compass"]').focus();await page.keyboard.press('Enter');check('seeded mirror keyboard discovery',await page.locator('[data-hotspot="foyer-silver-compass"].found-obj').count()===1);
  await ctx.close();
  const fallback=await browser.newContext({viewport:{width:390,height:844}});
  await fallback.addInitScript(()=>{const old=HTMLCanvasElement.prototype.getContext;HTMLCanvasElement.prototype.getContext=function(kind,...args){return /webgl/.test(kind)?null:old.call(this,kind,...args);};});
  const fp=await fallback.newPage();fp.on('pageerror',e=>errors.push(String(e)));await fp.goto(URL);await fp.locator('#ngplus-toggle').click();
  check('no WebGL retains genuine illustrated NG+ fallback',await fp.locator('.scene-viewport').getAttribute('data-discovery-renderer')==='illustrated'&&await fp.locator('g.physical-obj').count()===0&&await fp.locator('g.hidden-obj').count()===6);
  await fp.locator('[data-hotspot="foyer-wax-seal"]').click();check('illustrated NG+ fallback remains playable',await fp.locator('[data-hotspot="foyer-wax-seal"].found-obj').count()===1);
  await fallback.close();check('no page errors',errors.length===0,errors.join('; '));
 }finally{await browser.close();}
 fs.writeFileSync(path.join(OUT,'results.json'),JSON.stringify(results,null,2));const n=results.filter(x=>x.ok).length;console.log(n+'/'+results.length+' seeded discovery checks passed');process.exitCode=n===results.length?0:1;
})().catch(e=>{console.error(e);process.exitCode=2;});
