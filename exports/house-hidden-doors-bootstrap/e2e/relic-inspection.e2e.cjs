const {chromium}=require('playwright');const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const OUT=process.env.HHD_OUT,URL=process.env.HHD_URL;if(!OUT||!URL)throw Error('HHD_OUT and HHD_URL required');
const ids=['foyer-pocket-watch','foyer-wax-seal','foyer-silver-compass','foyer-velvet-glove','foyer-oil-lantern'];
const results=[];function check(name,ok,detail=''){results.push({name,ok:Boolean(ok),detail});console.log(ok?'PASS':'FAIL',name,detail);}
(async()=>{
 const browser=await chromium.launch({executablePath:process.env.CHROME_BIN,chromiumSandbox:true,headless:true});
 try{
 const ctx=await browser.newContext({viewport:{width:1280,height:900},reducedMotion:'reduce'});
 const p=await ctx.newPage();const errors=[];p.on('pageerror',e=>errors.push(String(e)));
 await p.goto(URL);await p.locator('#mode-toggle').click();
 const count=()=>p.locator('#relic-count').textContent();
 const preview=p.locator('#room-diorama-3d');
 const loaded=()=>p.waitForFunction(()=>document.querySelector('#diorama-sub').textContent.includes('GLB loaded'));
 await loaded();
 check('canonical room and house totals',await count()==='0/5 room relics · 0/30 house relics',await count());
 check('uncollected relics cannot be inspected',await p.locator('#relic-list button:disabled').count()===5);
 await p.locator('[data-hotspot="foyer-wall-seam"]').click();check('story clue not counted as relic',await count()==='0/5 room relics · 0/30 house relics');
 const images=new Set();
 for(let i=0;i<ids.length;i++){
  const id=ids[i];await p.locator('[data-hotspot="'+id+'"]').click();
  check('collection count '+id,await count()===(i+1)+'/5 room relics · '+(i+1)+'/30 house relics');
  const b=p.locator('[data-relic="'+id+'"]');await b.click();await loaded();
  check('selected model is '+id,await b.getAttribute('aria-pressed')==='true'&&/Relic inspection/.test(await p.locator('#diorama-title').textContent())&&/Individual game-mesh GLB loaded/.test(await p.locator('#diorama-sub').textContent()));
  const image=await preview.screenshot({path:path.join(OUT,id+'.png')});images.add(crypto.createHash('sha256').update(image).digest('hex'));
  await p.locator('#relic-turn-right').click();const turn=await preview.screenshot({path:path.join(OUT,id+'-turned.png')});
  check('rotation changes real rendered pixels '+id,!image.equals(turn));
  await p.locator('#relic-zoom-in').click();const zoom=await preview.screenshot();
  check('zoom changes real rendered pixels '+id,!turn.equals(zoom));
  await p.locator('#relic-reset').click();const reset=await preview.screenshot();check('reset restores exact preview '+id,image.equals(reset));
 }
 check('five distinct rendered relics',images.size===5,images.size);
 await p.locator('#relic-room-preview').click();await loaded();check('room preview restored',/3D Relic Diorama/.test(await p.locator('#diorama-title').textContent())&&await p.locator('#relic-inspection-controls').isHidden());
 await p.locator('[data-door="foyer-library"] button').click();await p.locator('[data-door="foyer-library"] button').click();
 check('room navigation preserves house count',await count()==='0/5 room relics · 5/30 house relics',await count());
 await p.locator('#new-game').click();check('new investigation clears session collection',await count()==='0/5 room relics · 0/30 house relics');
 await ctx.close();
 const mobile=await browser.newContext({viewport:{width:390,height:844},hasTouch:true,isMobile:true,reducedMotion:'reduce'});
 const mp=await mobile.newPage();mp.on('pageerror',e=>errors.push(String(e)));await mp.route('**/relics/foyer-pocket-watch.glb',r=>r.fulfill({status:404,body:'missing'}));await mp.goto(URL);
 await mp.locator('[data-hotspot="foyer-pocket-watch"]').tap();await mp.locator('[data-relic="foyer-pocket-watch"]').tap();
 await mp.waitForFunction(()=>/failed to load/.test(document.querySelector('#diorama-sub').textContent));
 check('missing individual model has truthful failure and disabled transform',/HTTP 404/.test(await mp.locator('#diorama-sub').textContent())&&await mp.locator('#relic-turn-right').isDisabled());
 check('mobile relic cabinet has no page overflow',await mp.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
 await mp.locator('.diorama-bar').screenshot({path:path.join(OUT,'mobile-missing.png')});await mobile.close();
 check('no page errors',errors.length===0,errors.join('; '));
 }finally{await browser.close();}
 fs.writeFileSync(path.join(OUT,'results.json'),JSON.stringify(results,null,2));const n=results.filter(x=>x.ok).length;console.log(n+'/'+results.length+' relic checks passed');process.exitCode=n===results.length?0:1;
})().catch(e=>{console.error(e);process.exitCode=2;});
