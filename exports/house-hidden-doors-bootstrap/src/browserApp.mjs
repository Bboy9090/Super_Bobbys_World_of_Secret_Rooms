import { createHouseGraph, DOOR_STATES } from "./doorGraph.mjs";
import { ACTIONS, createNewGame, reduceGameAction } from "./gameReducer.mjs";
import { readSaveWithBackup, serializeSave, writeSaveVerified } from "./saveState.mjs";
import { roomContent } from "./roomContent.mjs";
import {
  DEFAULT_DIAL_SEQUENCE,
  getChallengeModifier,
  normalizeSeed,
  permuteRoomLayout,
} from "./cluePermutation.mjs";
import { createRoomDiorama3D, describeGlbAssetState, RELIC_GLB_ASSETS } from "./roomDiorama3d.mjs";
import { createFoyerEnvironment, foyerViewBoxAnchors, foyerDiscoveryVariant, foyerHotspotWorldAnchor, projectFoyerPoint } from "./foyerEnvironment3d.mjs";
import { LANDSCAPE_ASPECT, PAN_LIMIT, PAN_STEP, PORTRAIT_OPENING_PAN, PORTRAIT_STAGE_ASPECT, clampPan, investigationView, isPortraitAspect, viewBoxHeight } from "./investigationCamera.mjs";
import { viewGeometry, zoomAt, panBy, MAX_ZOOM } from "./investigationView.mjs";

let investigation = {room:null,expanded:false,zoom:1,cx:.5,cy:.5};
let disposeInvestigation = null;
function resetInvestigation() { investigation={room:null,expanded:false,zoom:1,cx:.5,cy:.5}; }

function installInvestigation(stage,viewport,plane,svg,env) {
  const controls=document.createElement("div");
  controls.className="investigation-controls";
  controls.setAttribute("role","group");
  controls.setAttribute("aria-label","Investigation view controls");
  const button=(id,label,accessible,fn)=>{
    const b=document.createElement("button");b.type="button";b.id=id;b.textContent=label;b.setAttribute("aria-label",accessible);
    b.addEventListener("click",fn);controls.append(b);return b;
  };
  let g=null;
  const readout=document.createElement("span");readout.className="investigation-readout";readout.setAttribute("aria-live","polite");
  const size=()=>({w:viewport.clientWidth,h:viewport.clientHeight});
  function apply(next) {
    const {w,h}=size();if(!w||!h)return;
    g=next||viewGeometry(w,h,investigation.zoom,investigation.cx,investigation.cy,Number(viewport.dataset.stageAspect)||2);
    Object.assign(investigation,{zoom:g.zoom,cx:g.cx,cy:g.cy});
    Object.assign(plane.style,{width:g.w+"px",height:g.h+"px",left:g.x+"px",top:g.y+"px"});
    viewport.dataset.zoom=g.zoom.toFixed(3);viewport.dataset.expanded=String(investigation.expanded);
    viewport.classList.toggle("investigation-pannable",g.w>w+1||g.h>h+1);
    expand.textContent=investigation.expanded?"Exit expanded":"Expand";
    expand.setAttribute("aria-expanded",String(investigation.expanded));
    minus.disabled=g.zoom<=1.001;plus.disabled=g.zoom>=MAX_ZOOM-.001;
    readout.textContent=Math.round(g.zoom*100)+"% · "+(g.w>w+1||g.h>h+1?"Drag or use arrows":"Full room");
    for(const b of arrows)b.disabled=!(g.w>w+1||g.h>h+1);
    env?.render();
  }
  function changeZoom(z,px,py){if(!g)return;const {w,h}=size();apply(zoomAt(w,h,g,z,px??w/2,py??h/2));}
  function move(dx,dy){if(!g)return;const {w,h}=size();apply(panBy(w,h,g,dx,dy));}
  const expand=button("investigation-expand","Expand","Toggle expanded investigation",()=>{
    investigation.expanded=!investigation.expanded;
    viewport.classList.toggle("investigation-expanded",investigation.expanded);
    const {w,h}=size();
    investigation.zoom=investigation.expanded?Math.min(MAX_ZOOM,Math.max(1,h*2/w)):1;
    investigation.cx=.5;investigation.cy=.5;apply();
    if(investigation.expanded)stage.scrollIntoView({block:"start",behavior:"instant"});
  });
  const minus=button("investigation-minus","−","Zoom out",()=>changeZoom(g.zoom/1.35));
  const plus=button("investigation-plus","+","Zoom in",()=>changeZoom(g.zoom*1.35));
  button("investigation-fit","Fit","Fit entire room",()=>{investigation.zoom=1;investigation.cx=.5;investigation.cy=.5;apply();});
  const arrows=[button("investigation-left","←","Pan left",()=>move(size().w*.3,0)),button("investigation-right","→","Pan right",()=>move(-size().w*.3,0)),button("investigation-up","↑","Pan up",()=>move(0,size().h*.3)),button("investigation-down","↓","Pan down",()=>move(0,-size().h*.3))];
  controls.append(readout);
  stage.append(controls);
  viewport.classList.toggle("investigation-expanded",investigation.expanded);
  const pointers=new Map();let suppressClick=false,gesture=false;
  viewport.addEventListener("pointerdown",e=>{
    if(e.button!==0||e.target.closest("button"))return;
    if(!pointers.size){suppressClick=false;gesture=false;}
    pointers.set(e.pointerId,{x:e.clientX,y:e.clientY,startX:e.clientX,startY:e.clientY});
    if(pointers.size>=2){gesture=true;suppressClick=true;for(const id of pointers.keys())try{viewport.setPointerCapture(id);}catch{}}
  });
  viewport.addEventListener("pointermove",e=>{
    const old=pointers.get(e.pointerId);if(!old||!g)return;
    const before=[...pointers.values()];const dx=e.clientX-old.x,dy=e.clientY-old.y;
    pointers.set(e.pointerId,{...old,x:e.clientX,y:e.clientY});
    const after=[...pointers.values()];
    if(after.length===2){
      const dist=a=>Math.hypot(a[0].x-a[1].x,a[0].y-a[1].y);
      const r=viewport.getBoundingClientRect(),d=dist(before);
      if(d>0)changeZoom(g.zoom*dist(after)/d,(before[0].x+before[1].x)/2-r.left,(before[0].y+before[1].y)/2-r.top);
      move((after[0].x+after[1].x-before[0].x-before[1].x)/2,(after[0].y+after[1].y-before[0].y-before[1].y)/2);
    }else if(after.length===1&&(gesture||Math.hypot(e.clientX-old.startX,e.clientY-old.startY)>7)){
      gesture=true;suppressClick=true;try{viewport.setPointerCapture(e.pointerId);}catch{}
      move(dx,dy);
    }
  });
  const end=e=>{pointers.delete(e.pointerId);if(!pointers.size)gesture=false;};
  for(const name of ["pointerup","pointercancel"])viewport.addEventListener(name,end);
  // Touch begins with implicit capture on the SVG target. Transferring that
  // capture to the viewport bubbles lostpointercapture from the old target.
  // Only loss of the viewport's own capture terminates its tracked gesture.
  viewport.addEventListener("lostpointercapture",e=>{if(e.target===viewport)end(e);});
  viewport.addEventListener("click",e=>{if(suppressClick&&e.detail!==0){e.preventDefault();e.stopImmediatePropagation();suppressClick=false;}},true);
  stage.addEventListener("keydown",e=>{
    if(e.key==="Escape"&&investigation.expanded){e.preventDefault();expand.click();expand.focus();}
  });
  // Keyboard focus must never leave a hidden object outside the clipped viewport.
  // A pointer or touch focus must not move the camera: a re-render would swap the node out from under the click.
  let lastPointerAt=-Infinity;
  viewport.addEventListener("pointerdown",()=>{lastPointerAt=performance.now();},true);
  svg.addEventListener("focusin",e=>{
    if(!e.target.matches(".hidden-obj"))return;
    // A camera reveal re-renders the scene; the refocus it schedules lands on this installation's replacement, which centres it.
    const pointerFocus=performance.now()-lastPointerAt<600;
    if(!pointerFocus&&revealHotspotByCamera(e.target.dataset.hotspot))return;
    if(!g)return;
    const a=e.target.getBoundingClientRect(),b=viewport.getBoundingClientRect();
    const x=a.left+a.width/2,y=a.top+a.height/2;
    if(x<b.left+12||x>b.right-12||y<b.top+12||y>b.bottom-12)move(b.left+b.width/2-x,b.top+b.height/2-y);
    // Browser focus scrolling can push the whole stage off screen; bring the stage back so the focused target is tappable.
    if(isPortraitAspect(Number(viewport.dataset.stageAspect)||2)){
      const stageNow=viewport.getBoundingClientRect();
      if(stageNow.top<0||stageNow.bottom>innerHeight)viewport.scrollIntoView({block:"nearest",inline:"nearest"});
    }
  });
  const observer=new ResizeObserver(()=>apply());observer.observe(viewport);
  disposeInvestigation=()=>observer.disconnect();
  // Initial layout runs after insertion, before user input.
  requestAnimationFrame(()=>{if(viewport.isConnected)apply();});
}

let selectedRelic = null;
let relicView = {yaw:0,zoom:1};
let relicRosterSignature = "";
const diorama3d =
  typeof document !== "undefined"
    ? createRoomDiorama3D(document.querySelector("#room-diorama-3d"), { onAssetState: () => {updateDioramaCaption();updateRelicCabinet();renderDiorama();} })
    : null;

function updateDioramaCaption() {
  const dioramaSub = typeof document !== "undefined" ? document.querySelector("#diorama-sub") : null;
  if (!dioramaSub) return;
  const message = diorama3d
    ? describeGlbAssetState(diorama3d.getAssetState(selectedRelic || state.currentRoom))
    : "Sculpted GLB preview unavailable (WebGL not available in this context)";
  dioramaSub.textContent=selectedRelic?message.replace("Sculpted GLB","Individual game-mesh GLB"):message;
}

const dioramaMotionPreference = typeof window !== "undefined"
  ? window.matchMedia?.("(prefers-reduced-motion: reduce)") : null;
let dioramaFrame = null;

function updateRelicCabinet() {
  const list=document.querySelector("#relic-list");
  const count=document.querySelector("#relic-count");
  if(!list||!count)return;
  const roster=ROOM_SCENES[state.currentRoom]?.bonusItems||[];
  const found=new Set(arcade.foundBonus[state.currentRoom]||[]);
  const total=Object.entries(ROOM_SCENES).reduce((n,[,r])=>n+r.bonusItems.length,0);
  const collected=Object.entries(ROOM_SCENES).reduce((n,[id,r])=>n+r.bonusItems.filter(b=>(arcade.foundBonus[id]||[]).includes(b.id)).length,0);
  if(!roster.some(b=>b.id===selectedRelic&&found.has(b.id))){selectedRelic=null;relicView={yaw:0,zoom:1};}
  count.textContent=`${roster.filter(b=>found.has(b.id)).length}/${roster.length} room relics · ${collected}/${total} house relics`;
  const sig=JSON.stringify([state.currentRoom,[...found].sort(),selectedRelic]);
  if(sig!==relicRosterSignature){
    const focused=document.activeElement?.dataset?.relic;
    relicRosterSignature=sig;list.replaceChildren();
    for(const b of roster){
      const collected=found.has(b.id);
      const supported=Object.hasOwn(RELIC_GLB_ASSETS,b.id);
      const el=document.createElement("button");el.type="button";el.dataset.relic=b.id;
      el.disabled=!collected||!supported;el.setAttribute("aria-pressed",String(selectedRelic===b.id));
      el.textContent=b.label+" · "+(!collected?"Not found":supported?"Collected — inspect":"Collected — no individual model");
      el.addEventListener("click",()=>{if(!found.has(b.id)||!supported)return;selectedRelic=b.id;relicView={yaw:0,zoom:1};updateHud();});
      list.append(el);
      if(focused===b.id&&!el.disabled)el.focus();
    }
  }
  const controls=document.querySelector("#relic-inspection-controls");controls.hidden=!selectedRelic;
  const canvas=document.querySelector("#room-diorama-3d");
  canvas.classList.toggle("relic-inspection",Boolean(selectedRelic));
  const w=selectedRelic?480:320,h=selectedRelic?320:140;
  if(canvas.width!==w||canvas.height!==h){canvas.width=w;canvas.height=h;}

  for(const id of ["relic-turn-left","relic-turn-right","relic-zoom-out","relic-zoom-in","relic-reset"])document.querySelector("#"+id).disabled=!diorama3d||diorama3d.getAssetState(selectedRelic).status!=="loaded";
}
function renderDiorama(timeSec = performance.now() * 0.001) {
  diorama3d?.render(selectedRelic || state.currentRoom, dioramaMotionPreference?.matches ? 0 : timeSec, arcade.lanternOn, selectedRelic ? relicView : null);
}

const graph = createHouseGraph();
let state = createNewGame(graph);
const saveKey = "bobbys-house-hidden-doors:save:v1";
const metaKey = "bobbys-house-hidden-doors:seekmeta:v1";

const ROOM_ORDER = ["foyer", "library", "basement-landing", "workshop", "hidden-wing", "attic"];
const STAGE_SECONDS = 90;

// WebAudio synth for crisp tactile seek-and-find feedback
const AudioCtx = window.AudioContext || window.webkitAudioContext;
let actx = null;
let sfxEnabled = true;

function playTone(freq, dur = 0.14, type = "triangle", slide = 1.4) {
  if (!sfxEnabled) return;
  try {
    if (!actx) actx = new AudioCtx();
    const o = actx.createOscillator();
    const g = actx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, actx.currentTime);
    o.frequency.exponentialRampToValueAtTime(Math.max(40, freq * slide), actx.currentTime + dur);
    g.gain.setValueAtTime(0.09, actx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, actx.currentTime + dur);
    o.connect(g);
    g.connect(actx.destination);
    o.start();
    o.stop(actx.currentTime + dur);
  } catch {}
}

// Persistent arcade meta (stars, best times, bonus hidden objects found)
// Arcade metadata persistence. Every outcome is reported; nothing is dropped silently.
//   no stored record        -> fresh defaults, no notice
//   valid stored record     -> loaded, no notice
//   unreadable stored record -> preserved under a fresh quarantine key BEFORE anything
//                              may replace it. If preservation cannot be verified, the
//                              original is left in place and new saves are refused.
//   storage unreadable      -> fresh defaults, persistent notice, saves refused
// The quarantine prefix is collision-safe: keys are chosen by checking for a free slot,
// existing quarantined records are never overwritten, and each write is read back.
const metaQuarantinePrefix = metaKey + ":unreadable:";
const freshMeta = () => ({ stars: {}, bestTimes: {}, highScore: 0 });
function isValidMeta(m) {
  const plain = (v) => v !== null && typeof v === "object" && !Array.isArray(v);
  const isStars = (v) => Number.isInteger(v) && v >= 0 && v <= 3;
  const isTime = (v) => Number.isFinite(v) && v >= 0;
  if (!plain(m) || !plain(m.stars) || !plain(m.bestTimes)) return false;
  if (!Object.values(m.stars).every(isStars)) return false;
  if (!Object.values(m.bestTimes).every(isTime)) return false;
  return m.highScore === undefined || (Number.isFinite(m.highScore) && m.highScore >= 0);
}
function quarantineRaw(raw) {
  try {
    let key = null;
    for (let i = 1; i < 10000; i += 1) {
      const candidate = metaQuarantinePrefix + i;
      if (localStorage.getItem(candidate) === null) { key = candidate; break; }
    }
    if (key === null) return { ok: false, reason: "no free quarantine slot" };
    localStorage.setItem(key, raw);
    if (localStorage.getItem(key) !== raw) return { ok: false, reason: "verification read-back failed" };
    return { ok: true, key };
  } catch (error) {
    const reason = error && error.name === "QuotaExceededError" ? "browser storage is full" : "browser storage is unavailable";
    return { ok: false, reason };
  }
}
let metaLoadProblem = null;   // persists for the session; only a reload re-evaluates it
let metaSaveFailure = null;   // cleared by a later successful save of the same record
let metaOriginalKept = false; // true while an unpreserved unreadable original occupies metaKey
function renderMetaNotice() {
  const el = document.querySelector("#meta-notice");
  if (!el) return;
  const text = [metaSaveFailure, metaLoadProblem].filter(Boolean).join(" ");
  el.textContent = text;
  el.hidden = text === "";
}
function loadMeta() {
  let raw;
  try {
    raw = localStorage.getItem(metaKey);
  } catch {
    return { meta: freshMeta(), problem: "Arcade records could not be read because browser storage is unavailable. Progress will not be kept after this page closes." };
  }
  if (raw === null) return { meta: freshMeta(), problem: null };
  let parsed;
  try { parsed = JSON.parse(raw); } catch { parsed = undefined; }
  if (isValidMeta(parsed)) return { meta: parsed, problem: null };
  const quarantine = quarantineRaw(raw);
  if (quarantine.ok) {
    return { meta: freshMeta(), problem: `Saved arcade records were unreadable and were preserved as "${quarantine.key}". New progress is saved in their place.` };
  }
  metaOriginalKept = true;
  return { meta: freshMeta(), problem: `Saved arcade records are unreadable and could not be preserved (${quarantine.reason}). The original record was left untouched, so new progress will not be saved until this is resolved.` };
}
function saveMeta(m) {
  if (metaOriginalKept) {
    metaSaveFailure = "Progress was NOT saved because the unreadable original record could not be preserved. Free browser storage and reload to try again.";
    renderMetaNotice();
    return false;
  }
  try {
    localStorage.setItem(metaKey, JSON.stringify(m));
    metaSaveFailure = null;
  } catch (error) {
    const reason = error && error.name === "QuotaExceededError" ? "browser storage is full" : "browser storage is unavailable";
    metaSaveFailure = `Progress was NOT saved because ${reason}. It will be lost when you leave this page.`;
  }
  renderMetaNotice();
  return metaSaveFailure === null;
}

const initialMeta = loadMeta();
metaLoadProblem = initialMeta.problem;
let arcade = {
  timedMode: true,
  newGamePlus: false,
  seed: 2026,
  challengeId: "standard",
  timeLeft: STAGE_SECONDS,
  frozenLeft: 0,
  score: 0,
  combo: 1,
  lastFindAt: 0,
  hints: 3,
  freezes: 2,
  lanternOn: false,
  hintTargetId: null,
  hintUntil: 0,
  foundBonus: {}, // { roomId: [id, ...] }
  roomCleared: {}, // { roomId: true }
  timeExpired: false,
  meta: initialMeta.meta,
};

function currentModifier() {
  return getChallengeModifier(arcade.challengeId);
}

function activeStageSeconds() {
  return currentModifier().seconds;
}

function activeDialSequence() {
  const target = state.puzzles?.workshopCoordinateDial?.targetSequence;
  return Array.isArray(target) && target.length === 3 ? target : DEFAULT_DIAL_SEQUENCE;
}

// Handcrafted Seek-and-Find Scene Layouts (1000x500 viewBox)
// Each room includes exact coordinates for its canonical roomContent hotspots PLUS 5 camouflaged bonus hidden objects!
const ROOM_SCENES = {
  foyer: {
    palette: { wall1: "#1E1924", wall2: "#131019", floor: "#281D16", trim: "#7C5E36", glow: "#F5B841" },
    storyPositions: {
      "brass-key": { x: 158, y: 356, icon: "key", scale: 1.0 },
      "foyer-door-plaque": { x: 782, y: 176, icon: "plaque", scale: 1.0 },
      // Wave 24 fix: this canonical clue had no authored position and fell back to the door centre.
      "foyer-wall-seam": { x: 132, y: 174, icon: "plaque", scale: 1.0 },
    },
    bonusItems: [
      { id: "foyer-pocket-watch", label: "Pocket Watch", x: 312, y: 274, icon: "watch" },
      { id: "foyer-wax-seal", label: "Crimson Wax Seal", x: 545, y: 382, icon: "seal" },
      { id: "foyer-silver-compass", label: "Silver Compass", x: 868, y: 392, icon: "compass" },
      { id: "foyer-velvet-glove", label: "Monocle Lens", x: 438, y: 162, icon: "monocle" },
      { id: "foyer-oil-lantern", label: "Miniature Lantern", x: 648, y: 248, icon: "lantern" },
    ],
    backdrop: () => `
      <rect x="0" y="0" width="1000" height="330" fill="url(#wallGrad)" />
      <rect x="0" y="330" width="1000" height="170" fill="#231914" />
      <!-- Wainscoting & Wallpaper Stripes -->
      ${Array.from({ length: 16 }, (_, i) => `<rect x="${i * 64}" y="0" width="2" height="230" fill="rgba(245,184,65,0.06)"/>`).join("")}
      <rect x="0" y="230" width="1000" height="100" fill="#1A141C" stroke="#5A4528" stroke-width="2" />
      ${Array.from({ length: 10 }, (_, i) => `<rect x="${18 + i * 98}" y="244" width="76" height="72" rx="4" fill="none" stroke="rgba(161,126,70,0.32)" stroke-width="2"/>`).join("")}
      <!-- Grand Archway & Double Doors -->
      <path d="M405 330 V135 A95 85 0 0 1 595 135 V330 Z" fill="#18121B" stroke="#8C6B3B" stroke-width="5"/>
      <line x1="500" y1="60" x2="500" y2="330" stroke="#6B512D" stroke-width="3"/>
      <!-- Chandelier & Warm Light Cone -->
      <polygon points="500,32 280,490 720,490" fill="url(#lightCone)" opacity="0.22"/>
      <line x1="500" y1="0" x2="500" y2="42" stroke="#B68B4C" stroke-width="4"/>
      <path d="M440 48 Q500 72 560 48" fill="none" stroke="#D9A84E" stroke-width="4"/>
      <circle cx="445" cy="44" r="6" fill="#FDE68A"/><circle cx="500" cy="54" r="7" fill="#FDE68A"/><circle cx="555" cy="44" r="6" fill="#FDE68A"/>
      <!-- Left Console Table & Coat Rack -->
      <rect x="75" y="275" width="195" height="16" rx="3" fill="#473021" stroke="#7A5638" stroke-width="2"/>
      <rect x="92" y="291" width="14" height="72" fill="#362317"/><rect x="240" y="291" width="14" height="72" fill="#362317"/>
      <rect x="115" y="105" width="115" height="135" rx="6" fill="#15121D" stroke="#9A743C" stroke-width="5"/>
      <circle cx="172" cy="155" r="24" fill="#2B2438"/><path d="M135 228 Q172 182 210 228 Z" fill="#251F30"/>
      <!-- Right Staircase & Portrait -->
      <polygon points="695,330 980,180 980,330" fill="#2A1E18" stroke="#6C4E31" stroke-width="3"/>
      ${Array.from({ length: 8 }, (_, i) => `<line x1="${715 + i * 32}" y1="${320 - i * 16}" x2="${715 + i * 32}" y2="${260 - i * 16}" stroke="#7C5C38" stroke-width="3"/>`).join("")}
      <line x1="700" y1="265" x2="975" y2="122" stroke="#B48748" stroke-width="5"/>
      <!-- Ornate Floor Rug -->
      <polygon points="270,470 360,350 640,350 730,470" fill="#4A1B26" stroke="#C49A48" stroke-width="4"/>
      <polygon points="310,452 380,368 620,368 690,452" fill="none" stroke="rgba(245,184,65,0.45)" stroke-width="2" stroke-dasharray="6 4"/>
    `,
  },
  library: {
    palette: { wall1: "#1A1624", wall2: "#100E18", floor: "#231A15", trim: "#8A6238", glow: "#F59E0B" },
    storyPositions: {
      "library-bookcase-latch": { x: 175, y: 215, icon: "latch", scale: 1.0 },
      "library-marginalia": { x: 654, y: 312, icon: "scroll", scale: 1.0 },
    },
    bonusItems: [
      { id: "lib-quill", label: "Golden Quill", x: 472, y: 356, icon: "quill" },
      { id: "lib-hourglass", label: "Brass Hourglass", x: 318, y: 146, icon: "hourglass" },
      { id: "lib-crystal", label: "Prism Crystal", x: 842, y: 266, icon: "prism" },
      { id: "lib-spectacles", label: "Reading Spectacles", x: 528, y: 422, icon: "monocle" },
      { id: "lib-bookmark", label: "Wax-Sealed Letter", x: 766, y: 158, icon: "seal" },
    ],
    backdrop: () => `
      <rect x="0" y="0" width="1000" height="335" fill="url(#wallGrad)" />
      <rect x="0" y="335" width="1000" height="165" fill="#1F1612" />
      <!-- Left & Right Floor-to-Ceiling Bookcases -->
      <rect x="45" y="40" width="320" height="295" fill="#2A1C15" stroke="#7A5433" stroke-width="4"/>
      <rect x="645" y="40" width="310" height="295" fill="#2A1C15" stroke="#7A5433" stroke-width="4"/>
      ${[96, 154, 212, 270].map((y) => `
        <rect x="52" y="${y}" width="306" height="9" fill="#4A3222"/>
        <rect x="652" y="${y}" width="296" height="9" fill="#4A3222"/>
      `).join("")}
      ${Array.from({ length: 28 }, (_, i) => {
        const bx = (i < 14 ? 62 + i * 20 : 662 + (i - 14) * 20);
        const cols = ["#7F1D1D", "#1E3A5F", "#14532D", "#78350F", "#4C1D95", "#374151"];
        return `<rect x="${bx}" y="54" width="15" height="42" fill="${cols[i % cols.length]}" rx="1"/>
                <rect x="${bx}" y="112" width="14" height="42" fill="${cols[(i + 2) % cols.length]}" rx="1"/>
                <rect x="${bx}" y="170" width="16" height="42" fill="${cols[(i + 4) % cols.length]}" rx="1"/>
                <rect x="${bx}" y="228" width="15" height="42" fill="${cols[(i + 1) % cols.length]}" rx="1"/>`;
      }).join("")}
      <!-- Rolling Library Ladder -->
      <line x1="255" y1="32" x2="225" y2="345" stroke="#B68B4C" stroke-width="6"/>
      <line x1="295" y1="32" x2="265" y2="345" stroke="#B68B4C" stroke-width="6"/>
      ${Array.from({ length: 7 }, (_, i) => `<line x1="${252 - i * 4}" y1="${70 + i * 38}" x2="${292 - i * 4}" y2="${70 + i * 38}" stroke="#D9A84E" stroke-width="3"/>`).join("")}
      <!-- Center Arched Fireplace & Mantle -->
      <rect x="405" y="160" width="200" height="175" fill="#231D28" stroke="#6B5A4C" stroke-width="4"/>
      <path d="M445 335 V245 A60 55 0 0 1 565 245 V335 Z" fill="#0F0B10" stroke="#7A5B3E" stroke-width="3"/>
      <ellipse cx="505" cy="322" rx="42" ry="14" fill="rgba(251,146,60,0.45)"/>
      <path d="M482 325 Q505 268 528 325 Z" fill="rgba(245,158,11,0.55)"/>
      <!-- Reading Desk & Green Banker Lamp -->
      <rect x="370" y="348" width="290" height="22" rx="4" fill="#3D2618" stroke="#8A5E3B" stroke-width="2"/>
      <rect x="392" y="370" width="20" height="86" fill="#2D1B11"/><rect x="618" y="370" width="20" height="86" fill="#2D1B11"/>
      <ellipse cx="425" cy="316" rx="26" ry="11" fill="#10B981" stroke="#34D399" stroke-width="2"/>
      <polygon points="425,326 365,425 495,425" fill="url(#lightCone)" opacity="0.25"/>
    `,
  },
  "basement-landing": {
    palette: { wall1: "#121A24", wall2: "#0B1018", floor: "#171D26", trim: "#5B6B7C", glow: "#38BDF8" },
    storyPositions: {
      "basement-pipe-map": { x: 245, y: 175, icon: "map", scale: 1.0 },
      "workshop-key": { x: 752, y: 294, icon: "key", scale: 1.0 },
    },
    bonusItems: [
      { id: "base-wrench", label: "Copper Valve Wrench", x: 148, y: 388, icon: "wrench" },
      { id: "base-gauge", label: "Pressure Gauge", x: 525, y: 122, icon: "compass" },
      { id: "base-lantern", label: "Storm Lantern", x: 432, y: 372, icon: "lantern" },
      { id: "base-fuse", label: "Brass Fuse Coil", x: 874, y: 174, icon: "gear" },
      { id: "base-tag", label: "Numbered Brass Tag", x: 642, y: 416, icon: "plaque" },
    ],
    backdrop: () => `
      <rect x="0" y="0" width="1000" height="340" fill="url(#wallGrad)" />
      <rect x="0" y="340" width="1000" height="160" fill="#141922" />
      <!-- Brick Masonry Courses -->
      ${Array.from({ length: 8 }, (_, r) => `<line x1="0" y1="${r * 42}" x2="1000" y2="${r * 42}" stroke="rgba(148,163,184,0.08)" stroke-width="2"/>`).join("")}
      <!-- Stone Archways -->
      <path d="M120 340 V140 A110 95 0 0 1 340 140 V340 Z" fill="#0D131D" stroke="#334155" stroke-width="5"/>
      <path d="M650 340 V140 A110 95 0 0 1 870 140 V340 Z" fill="#0D131D" stroke="#334155" stroke-width="5"/>
      <!-- Overhead Copper Pipe Network -->
      <rect x="0" y="70" width="1000" height="16" fill="#7C4A2B" stroke="#B47244" stroke-width="2"/>
      <rect x="0" y="102" width="1000" height="10" fill="#475569"/>
      <rect x="480" y="70" width="14" height="270" fill="#7C4A2B" stroke="#B47244" stroke-width="2"/>
      <circle cx="487" cy="215" r="24" fill="none" stroke="#DC2626" stroke-width="6"/>
      <!-- Utility Fuse Cabinet & Crates -->
      <rect x="705" y="185" width="115" height="145" rx="4" fill="#1E293B" stroke="#64748B" stroke-width="3"/>
      <rect x="85" y="315" width="135" height="95" fill="#3B2A1E" stroke="#6B4D35" stroke-width="3"/>
      <line x1="85" y1="315" x2="220" y2="410" stroke="#6B4D35" stroke-width="3"/>
      <rect x="555" y="335" width="110" height="82" fill="#33241A" stroke="#5C422F" stroke-width="3"/>
      <!-- Hanging Bulb Cone -->
      <polygon points="500,45 300,490 700,490" fill="url(#lightCone)" opacity="0.18"/>
      <circle cx="500" cy="45" r="8" fill="#BAE6FD"/>
    `,
  },
  workshop: {
    palette: { wall1: "#1D1916", wall2: "#110F0D", floor: "#1D1712", trim: "#B47B38", glow: "#F5B841" },
    storyPositions: {
      "impossible-wing-blueprint": { x: 258, y: 318, icon: "map", scale: 1.0 },
      "brass-coordinate-dial": { x: 525, y: 185, icon: "gear", scale: 1.05 },
      "hidden-wing-coordinates": { x: 816, y: 248, icon: "compass", scale: 1.0 },
    },
    bonusItems: [
      { id: "ws-caliper", label: "Brass Wrench", x: 146, y: 158, icon: "wrench" },
      { id: "ws-pocketwatch", label: "Clockwork Watch", x: 432, y: 368, icon: "watch" },
      { id: "ws-prism", label: "Optical Lens Prism", x: 676, y: 336, icon: "prism" },
      { id: "ws-quill", label: "Drafting Quill", x: 356, y: 238, icon: "quill" },
      { id: "ws-seal", label: "Architect's Seal", x: 882, y: 404, icon: "seal" },
    ],
    backdrop: () => `
      <rect x="0" y="0" width="1000" height="330" fill="url(#wallGrad)" />
      <rect x="0" y="330" width="1000" height="170" fill="#1A140F" />
      <!-- Tool Pegboard -->
      <rect x="65" y="55" width="320" height="185" rx="6" fill="#231D18" stroke="#7A5B36" stroke-width="3"/>
      <!-- Giant Brass Clockwork Wall Cabinet -->
      <rect x="425" y="45" width="210" height="220" rx="8" fill="#1A1510" stroke="#C59342" stroke-width="4"/>
      <circle cx="530" cy="155" r="72" fill="none" stroke="rgba(245,184,65,0.28)" stroke-width="4" stroke-dasharray="10 6"/>
      <!-- Architectural Drafting Window -->
      <rect x="695" y="55" width="245" height="205" rx="6" fill="#0F172A" stroke="#64748B" stroke-width="4"/>
      <line x1="817" y1="55" x2="817" y2="260" stroke="#475569" stroke-width="3"/>
      <line x1="695" y1="158" x2="940" y2="158" stroke="#475569" stroke-width="3"/>
      <!-- Heavy Timber Workbench -->
      <rect x="55" y="300" width="890" height="32" rx="4" fill="#4B311D" stroke="#9A6B3A" stroke-width="3"/>
      <rect x="95" y="332" width="28" height="135" fill="#352214"/><rect x="875" y="332" width="28" height="135" fill="#352214"/>
      <!-- Blueprint Sheet on Bench -->
      <rect x="155" y="294" width="215" height="96" transform="rotate(-3 260 340)" fill="#1E3A8A" stroke="#93C5FD" stroke-width="2" opacity="0.88"/>
      <polygon points="525,18 295,495 755,495" fill="url(#lightCone)" opacity="0.22"/>
    `,
  },
  "hidden-wing": {
    palette: { wall1: "#141428", wall2: "#090A16", floor: "#131424", trim: "#7E6BA8", glow: "#A78BFA" },
    storyPositions: {
      "future-room-photograph": { x: 492, y: 245, icon: "plaque", scale: 1.05 },
    },
    bonusItems: [
      { id: "hw-hourglass", label: "Sands of Tomorrow", x: 184, y: 292, icon: "hourglass" },
      { id: "hw-prism", label: "Moonlit Prism", x: 762, y: 184, icon: "prism" },
      { id: "hw-watch", label: "Stopped Pocket Watch", x: 325, y: 404, icon: "watch" },
      { id: "hw-lantern", label: "Ghost Lantern", x: 842, y: 368, icon: "lantern" },
      { id: "hw-key", label: "Silver Skeleton Key", x: 645, y: 392, icon: "key" },
    ],
    backdrop: () => `
      <rect x="0" y="0" width="1000" height="335" fill="url(#wallGrad)" />
      <rect x="0" y="335" width="1000" height="165" fill="#101222" />
      <!-- Conservatory Moonlit Glass Vault -->
      <path d="M120 335 V120 A380 180 0 0 1 880 120 V335 Z" fill="#0B1022" stroke="#4C4F7A" stroke-width="4"/>
      <circle cx="770" cy="115" r="42" fill="#E2E8F0" opacity="0.22"/>
      ${[240, 370, 500, 630, 760].map((x) => `<line x1="${x}" y1="45" x2="${x}" y2="335" stroke="rgba(167,139,250,0.16)" stroke-width="2"/>`).join("")}
      <!-- Pedestal Display in Center -->
      <rect x="430" y="275" width="130" height="115" fill="#1E2038" stroke="#8B7BB8" stroke-width="3"/>
      <rect x="415" y="265" width="160" height="14" rx="3" fill="#31355C"/>
      <!-- Draped Alcove Statues -->
      <path d="M140 360 Q180 170 220 360 Z" fill="#1E223A" stroke="#535A82" stroke-width="2"/>
      <path d="M780 360 Q825 175 870 360 Z" fill="#1E223A" stroke="#535A82" stroke-width="2"/>
      <polygon points="500,20 260,490 740,490" fill="url(#lightCone)" opacity="0.24"/>
    `,
  },
  attic: {
    palette: { wall1: "#161422", wall2: "#0A0912", floor: "#221914", trim: "#9A7440", glow: "#FDE68A" },
    storyPositions: {
      "rafters-star-map": { x: 515, y: 158, icon: "map", scale: 1.05 },
    },
    bonusItems: [
      { id: "att-compass", label: "Celestial Compass", x: 224, y: 368, icon: "compass" },
      { id: "att-monocle", label: "Stargazer Monocle", x: 768, y: 312, icon: "monocle" },
      { id: "att-hourglass", label: "Attic Hourglass", x: 382, y: 294, icon: "hourglass" },
      { id: "att-lantern", label: "Rafter Lantern", x: 848, y: 186, icon: "lantern" },
      { id: "att-scroll", label: "Astronomer's Scroll", x: 642, y: 418, icon: "scroll" },
    ],
    backdrop: () => `
      <rect x="0" y="0" width="1000" height="340" fill="url(#wallGrad)" />
      <rect x="0" y="340" width="1000" height="160" fill="#1D1510" />
      <!-- Pitched Timber Rafters -->
      <polygon points="0,200 500,10 1000,200 1000,0 0,0" fill="#120E14"/>
      <line x1="0" y1="200" x2="500" y2="12" stroke="#6B4C2D" stroke-width="14"/>
      <line x1="1000" y1="200" x2="500" y2="12" stroke="#6B4C2D" stroke-width="14"/>
      <line x1="130" y1="150" x2="870" y2="150" stroke="#593E24" stroke-width="10"/>
      <!-- Circular Starlight Skylight -->
      <circle cx="500" cy="145" r="76" fill="#0B132B" stroke="#9A7440" stroke-width="5"/>
      ${[[468,118],[518,108],[542,146],[482,168],[522,182],[455,152]].map(([sx,sy]) => `<circle cx="${sx}" cy="${sy}" r="2.5" fill="#FDE68A"/>`).join("")}
      <!-- Steamer Trunks & Antique Telescope -->
      <rect x="115" y="305" width="185" height="105" rx="6" fill="#3B2418" stroke="#9A7440" stroke-width="4"/>
      <line x1="115" y1="342" x2="300" y2="342" stroke="#C59342" stroke-width="3"/>
      <rect x="695" y="295" width="175" height="110" rx="6" fill="#2A1F2D" stroke="#7A5F8A" stroke-width="4"/>
      <line x1="410" y1="340" x2="475" y2="255" stroke="#D9A84E" stroke-width="8" stroke-linecap="round"/>
      <line x1="442" y1="298" x2="420" y2="395" stroke="#6B4C2D" stroke-width="4"/>
      <line x1="442" y1="298" x2="468" y2="395" stroke="#6B4C2D" stroke-width="4"/>
      <polygon points="500,80 280,490 720,490" fill="url(#lightCone)" opacity="0.2"/>
    `,
  },
};

function drawObjectGlyph(icon, isStory) {
  const stroke = isStory ? "#FDE68A" : "#E2E8F0";
  const fill = isStory ? "#D97706" : "#94A3B8";
  switch (icon) {
    case "key":
      return `<circle cx="-12" cy="0" r="9" fill="none" stroke="${stroke}" stroke-width="3.5"/><line x1="-3" y1="0" x2="18" y2="0" stroke="${stroke}" stroke-width="3.5"/><line x1="10" y1="0" x2="10" y2="7" stroke="${stroke}" stroke-width="3"/><line x1="16" y1="0" x2="16" y2="6" stroke="${stroke}" stroke-width="3"/>`;
    case "plaque":
      return `<rect x="-20" y="-12" width="40" height="24" rx="4" fill="#3B2A1A" stroke="${stroke}" stroke-width="2.5"/><line x1="-12" y1="-3" x2="12" y2="-3" stroke="${stroke}" stroke-width="2"/><line x1="-8" y1="4" x2="8" y2="4" stroke="${stroke}" stroke-width="2"/>`;
    case "watch":
      return `<circle cx="0" cy="2" r="13" fill="#312415" stroke="#F5B841" stroke-width="3"/><circle cx="0" cy="-14" r="4" fill="none" stroke="#F5B841" stroke-width="2"/><line x1="0" y1="2" x2="0" y2="-5" stroke="#FFF" stroke-width="2"/><line x1="0" y1="2" x2="6" y2="4" stroke="#FFF" stroke-width="2"/>`;
    case "seal":
      return `<circle cx="0" cy="0" r="13" fill="#B91C1C" stroke="#FCA5A5" stroke-width="2.5"/><polygon points="0,-7 2,0 9,0 3,4 5,10 0,6 -5,10 -3,4 -9,0 -2,0" fill="#FDE68A"/>`;
    case "compass":
      return `<circle cx="0" cy="0" r="14" fill="#1E293B" stroke="#38BDF8" stroke-width="2.5"/><polygon points="0,-10 4,0 0,10 -4,0" fill="#F5B841"/>`;
    case "monocle":
      return `<circle cx="0" cy="0" r="12" fill="rgba(56,189,248,0.28)" stroke="#F5B841" stroke-width="3"/><path d="M11 6 Q18 18 14 26" fill="none" stroke="#F5B841" stroke-width="2"/>`;
    case "lantern":
      return `<rect x="-9" y="-9" width="18" height="20" rx="3" fill="rgba(251,191,36,0.35)" stroke="#F5B841" stroke-width="2.5"/><path d="M-7 -9 Q0 -19 7 -9" fill="none" stroke="#F5B841" stroke-width="2.5"/><circle cx="0" cy="1" r="4" fill="#FEF08A"/>`;
    case "latch":
      return `<rect x="-14" y="-14" width="28" height="28" rx="4" fill="#4A2F1C" stroke="#F5B841" stroke-width="2.5"/><circle cx="4" cy="0" r="5" fill="#F5B841"/>`;
    case "scroll":
      return `<rect x="-18" y="-10" width="36" height="20" rx="3" fill="#E7D7B9" stroke="#9A6B3A" stroke-width="2"/><line x1="-11" y1="-3" x2="11" y2="-3" stroke="#5C4024" stroke-width="2"/><line x1="-11" y1="3" x2="7" y2="3" stroke="#5C4024" stroke-width="2"/>`;
    case "quill":
      return `<path d="M-15 14 Q-4 -8 16 -16 Q10 2 -15 14 Z" fill="#FDE68A" stroke="#D97706" stroke-width="2"/><line x1="-15" y1="14" x2="10" y2="-10" stroke="#78350F" stroke-width="2"/>`;
    case "hourglass":
      return `<polygon points="-11,-14 11,-14 0,0" fill="rgba(250,204,21,0.45)" stroke="#F5B841" stroke-width="2.2"/><polygon points="-11,14 11,14 0,0" fill="rgba(250,204,21,0.75)" stroke="#F5B841" stroke-width="2.2"/>`;
    case "prism":
      return `<polygon points="0,-16 15,12 -15,12" fill="rgba(167,139,250,0.45)" stroke="#C4B5FD" stroke-width="2.5"/>`;
    case "map":
      return `<polygon points="-20,-12 -6,-15 8,-10 20,-14 20,12 8,15 -6,10 -20,14" fill="#1E3A8A" stroke="#93C5FD" stroke-width="2.2"/><circle cx="2" cy="1" r="4" fill="none" stroke="#FDE68A" stroke-width="2"/>`;
    case "wrench":
      return `<path d="M-15 12 L8 -11 A7 7 0 1 1 14 -5 L-9 18 Z" fill="#CBD5E1" stroke="#64748B" stroke-width="2"/>`;
    case "gear":
      return `<circle cx="0" cy="0" r="14" fill="#3B2B18" stroke="#F5B841" stroke-width="3.5" stroke-dasharray="5 3"/><circle cx="0" cy="0" r="5" fill="#FDE68A"/>`;
    default:
      return `<circle cx="0" cy="0" r="12" fill="${fill}" stroke="${stroke}" stroke-width="2.5"/>`;
  }
}

const root = document.querySelector("#game");
const statusEl = document.querySelector("#status");

function setStatus(message) {
  statusEl.textContent = message;
}

function foyerScene3DActive() {
  const env = state.currentRoom === "foyer" ? getFoyerEnvironment() : null;
  return !!env && env.isReady();
}

// ---- Investigation camera (foyer 3D only) ---------------------------------------------------
// Landscape keeps the 2:1 stage and the authored camera. A portrait screen gets a 3:4 stage with the
// portrait camera, which pans sideways (no stretch, no rotation). The 2D fallback never changes shape:
// it is a painted illustration, and reshaping it would distort it.
let sceneCamera = { room: null, pan: 0, seeded: false };
let lastRenderedStageAspect = null;
function foyerStageIsPortrait() {
  return foyerScene3DActive() && globalThis.innerHeight > globalThis.innerWidth;
}
function currentStageAspect() {
  return foyerStageIsPortrait() ? PORTRAIT_STAGE_ASPECT : LANDSCAPE_ASPECT;
}
// A room is seeded with the portrait opening pan the first time it is shown on a portrait stage, so an early
// landscape or not-yet-loaded call cannot latch the room at pan 0.
function ensureSceneCamera() {
  if (sceneCamera.room !== state.currentRoom) sceneCamera = { room: state.currentRoom, pan: 0, seeded: false };
  if (!sceneCamera.seeded && foyerStageIsPortrait()) {
    sceneCamera = { ...sceneCamera, pan: PORTRAIT_OPENING_PAN, seeded: true };
  }
  return sceneCamera;
}
function currentFoyerView() {
  return investigationView(currentStageAspect(), ensureSceneCamera().pan);
}
function attachCameraPan(stage, view) {
  const id = "scene-camera-pan";
  const wrap = document.createElement("div");
  wrap.className = "scene-camera-pan";
  wrap.innerHTML = `
    <label for="${id}">Foyer camera</label>
    <input id="${id}" type="range" min="${-PAN_LIMIT}" max="${PAN_LIMIT}" step="${PAN_STEP}" value="${view.pan}" aria-describedby="${id}-note" />
    <span id="${id}-note" class="scene-camera-note">Slide to bring the far side of the foyer into view. Every hidden object can be reached this way.</span>
  `;
  const input = wrap.querySelector("input");
  let frame = 0;
  input.addEventListener("input", () => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      sceneCamera = { ...ensureSceneCamera(), pan: clampPan(PORTRAIT_STAGE_ASPECT, Number(input.value)), seeded: true };
      render();
      document.getElementById(id)?.focus();
    });
  });
  stage.append(wrap);
}
// Keyboard reveal on the portrait stage: when the focused hotspot is outside the camera frame, pan the camera
// to the nearest pan that frames it, then re-focus the same hotspot. Returns true when it re-rendered.
function revealHotspotByCamera(hotspotId) {
  if (!foyerStageIsPortrait()) return false;
  const world = foyerHotspotWorldAnchor(hotspotId, foyerDiscoveryVariant(state.seed ?? arcade.seed, state.newGamePlus));
  if (!world) return false;
  const inFrameAt = (pan) => {
    const q = projectFoyerPoint(world, PORTRAIT_STAGE_ASPECT, pan);
    return q.x >= 100 && q.x <= 900 && q.y >= 100 && q.y <= 1000 / PORTRAIT_STAGE_ASPECT - 100;
  };
  const cur = ensureSceneCamera().pan;
  if (inFrameAt(cur)) return false;
  let best = null;
  const steps = Math.round((2 * PAN_LIMIT) / PAN_STEP);
  for (let d = 1; d <= steps && best === null; d += 1) {
    for (const sign of [1, -1]) {
      const pan = clampPan(PORTRAIT_STAGE_ASPECT, cur + sign * d * PAN_STEP);
      if (inFrameAt(pan)) { best = pan; break; }
    }
  }
  if (best === null) return false;
  sceneCamera = { ...ensureSceneCamera(), pan: best, seeded: true };
  render();
  requestAnimationFrame(() => document.querySelector(`g.hidden-obj[data-hotspot="${hotspotId}"]`)?.focus());
  return true;
}
globalThis.addEventListener?.("resize", () => {
  if (lastRenderedStageAspect !== null && lastRenderedStageAspect !== currentStageAspect()) render();
});

function getRoomObjects(room) {
  const baseCfg = ROOM_SCENES[state.currentRoom] || ROOM_SCENES.foyer;
  let sceneCfg = baseCfg;
  let pool = null;
  const physicalLayout = foyerScene3DActive();
  if (physicalLayout) {
    // Foyer hotspots sit on projected 3D anchors (see foyerEnvironment3d.mjs).
    // NG+ selects an authored physical layout; illustrated fallback retains its separate permutation.
    const view = currentFoyerView();
    const anchors = foyerViewBoxAnchors(foyerDiscoveryVariant(state.seed ?? arcade.seed, state.newGamePlus), view.aspect, view.pan);
    sceneCfg = {
      ...baseCfg,
      storyPositions: Object.fromEntries(
        [...new Set([...Object.keys(baseCfg.storyPositions), ...room.hotspots.map((h) => h.id)])]
          .map((k) => [k, { ...(baseCfg.storyPositions[k] || { icon: "plaque", scale: 1.0 }), ...(anchors.byHotspot[k] || {}) }]),
      ),
      bonusItems: (baseCfg.bonusItems || []).map((b) => ({ ...b, ...(anchors.byHotspot[b.id] || {}) })),
    };
    pool = anchors.pool;
  }
  const layout = permuteRoomLayout(
    state.currentRoom,
    sceneCfg.storyPositions,
    sceneCfg.bonusItems || [],
    state.seed ?? arcade.seed,
    Boolean(state.newGamePlus) && !physicalLayout,
    pool,
  );
  const storyObjs = room.hotspots.map((h) => {
    const pos = layout.storyPositions[h.id] || { x: 500, y: 250, icon: "plaque", scale: 1 };
    const resolved = h.kind === "item"
      ? state.inventory.includes(h.id)
      : state.discoveredSecrets.includes(h.id);
    const blockedBySecret = Boolean(h.requiresSecret && !state.discoveredSecrets.includes(h.requiresSecret));
    const blockedByPuzzle = Boolean(h.requiresPuzzle && !state.puzzles?.[h.requiresPuzzle]?.solved);
    return {
      id: h.id,
      label: h.label,
      hint: h.hint,
      isStory: true,
      hotspot: h,
      x: pos.x,
      y: pos.y,
      icon: pos.icon,
      scale: pos.scale || 1,
      found: resolved,
      locked: blockedBySecret || blockedByPuzzle,
      lockReason: blockedBySecret
        ? `Find prerequisite clue first: ${h.hint}`
        : blockedByPuzzle
          ? `Solve the Brass Coordinate Dial first: ${h.hint}`
          : "",
    };
  });

  const foundBonusIds = arcade.foundBonus[state.currentRoom] || [];
  const bonusObjs = layout.bonusItems.map((b) => ({
    id: b.id,
    label: b.label,
    hint: `Hidden mystery artifact in ${room.title}.`,
    isStory: false,
    x: b.x,
    y: b.y,
    icon: b.icon,
    scale: 0.92,
    found: foundBonusIds.includes(b.id),
    locked: false,
    lockReason: "",
  }));

  return [...storyObjs, ...bonusObjs];
}

function spawnPop(viewport, clientX, clientY, text, kind) {
  const rect = viewport.getBoundingClientRect();
  const pop = document.createElement("div");
  pop.className = `fx-pop ${kind}`;
  pop.style.left = `${clientX - rect.left}px`;
  pop.style.top = `${clientY - rect.top}px`;
  pop.textContent = text;
  viewport.append(pop);
  setTimeout(() => pop.remove(), 920);
}

function updateHud() {
  const mins = Math.floor(Math.max(0, arcade.timeLeft) / 60);
  const secs = Math.floor(Math.max(0, arcade.timeLeft) % 60);
  const timerEl = document.querySelector("#hud-timer");
  const timerPill = document.querySelector("#timer-pill");
  const timerBar = document.querySelector("#timer-bar");

  if (!arcade.timedMode) {
    timerEl.textContent = "RELAXED";
    timerPill.className = "hud-pill timer-pill";
    timerBar.style.width = "100%";
    timerBar.className = "timer-bar";
  } else {
    const stageMax = activeStageSeconds();
    timerEl.textContent = `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
    const pct = Math.max(0, Math.min(100, (arcade.timeLeft / stageMax) * 100));
    timerBar.style.width = `${pct}%`;
    if (arcade.frozenLeft > 0) {
      timerPill.className = "hud-pill timer-pill frozen";
      timerBar.className = "timer-bar frozen";
    } else if (arcade.timeLeft <= 15) {
      timerPill.className = "hud-pill timer-pill urgent";
      timerBar.className = "timer-bar urgent";
    } else {
      timerPill.className = "hud-pill timer-pill";
      timerBar.className = "timer-bar";
    }
  }

  document.querySelector("#hud-score").textContent = arcade.score.toLocaleString();
  document.querySelector("#hud-combo").textContent = `x${arcade.combo}`;
  const totalStars = Object.values(arcade.meta.stars || {}).reduce((a, b) => a + b, 0);
  document.querySelector("#hud-stars").textContent = `${totalStars} / ${ROOM_ORDER.length * 3}`;
  document.querySelector("#hint-count").textContent = String(arcade.hints);
  document.querySelector("#freeze-count").textContent = String(arcade.freezes);
  document.querySelector("#btn-hint").disabled = arcade.hints <= 0 || arcade.timeExpired;
  document.querySelector("#btn-freeze").disabled = arcade.freezes <= 0 || !arcade.timedMode || arcade.timeExpired;
  document.querySelector("#btn-lantern").classList.toggle("active", arcade.lanternOn);
  const ngBtn = document.querySelector("#ngplus-toggle");
  if (ngBtn) {
    const isNg = Boolean(state.newGamePlus);
    ngBtn.textContent = isNg ? `NG+: ON (#${state.seed ?? arcade.seed})` : "NG+: OFF";
    ngBtn.classList.toggle("active", isNg);
  }
  const chSel = document.querySelector("#challenge-select");
  if (chSel && chSel.value !== arcade.challengeId) chSel.value = arcade.challengeId;

  updateRelicCabinet();
  const dioramaTitle = document.querySelector("#diorama-title");
  if (dioramaTitle) {
    const relic=ROOM_SCENES[state.currentRoom]?.bonusItems.find(b=>b.id===selectedRelic);
    dioramaTitle.textContent = relic ? `Relic inspection — ${relic.label}` : `3D Relic Diorama — ${roomContent(state.currentRoom).title}`;
  }
  updateDioramaCaption();
  renderDiorama();
}

function awardFind(obj, viewport, evt) {
  const now = Date.now();
  if (arcade.lastFindAt && now - arcade.lastFindAt <= 8500) {
    arcade.combo = Math.min(5, arcade.combo + 1);
  } else {
    arcade.combo = 1;
  }
  arcade.lastFindAt = now;
  const mod = currentModifier();
  const ngBonus = state.newGamePlus ? 1.2 : 1.0;
  const pts = Math.round((obj.isStory ? 250 : 150) * arcade.combo * mod.scoreMultiplier * ngBonus);
  arcade.score += pts;
  if (arcade.score > (arcade.meta.highScore || 0)) {
    arcade.meta.highScore = arcade.score;
    saveMeta(arcade.meta);
  }
  playTone(obj.isStory ? 660 : 540, 0.14, "triangle", 1.5);
  if (viewport && evt) {
    spawnPop(viewport, evt.clientX, evt.clientY, `+${pts} (x${arcade.combo})`, "good");
  }
}

function checkRoomCompletion() {
  const room = roomContent(state.currentRoom);
  const objs = getRoomObjects(room);
  const remaining = objs.filter((o) => !o.found);
  if (remaining.length === 0 && !arcade.roomCleared[state.currentRoom]) {
    arcade.roomCleared[state.currentRoom] = true;
    const stageMax = activeStageSeconds();
    const elapsed = Math.max(1, Math.round(stageMax - arcade.timeLeft));
    const stars = !arcade.timedMode
      ? 2
      : (arcade.timeLeft >= stageMax * 0.5 ? 3 : arcade.timeLeft >= stageMax * 0.22 ? 2 : 1);
    const prevStars = arcade.meta.stars[state.currentRoom] || 0;
    if (stars > prevStars) arcade.meta.stars[state.currentRoom] = stars;
    const prevBest = arcade.meta.bestTimes[state.currentRoom];
    if (!prevBest || elapsed < prevBest) arcade.meta.bestTimes[state.currentRoom] = elapsed;
    saveMeta(arcade.meta);
    playTone(880, 0.28, "sine", 1.25);
    setStatus(`Room Cleared! ${"★".repeat(stars)} (${elapsed}s) — Unlock the door below to advance!`);
  }
}

// Applies one or more reducer actions as a single transaction. Every action is applied
// to a copy of the state; the live state changes only if all of them succeed. A rejection
// anywhere leaves the game exactly as it was and returns false.
function dispatchAll(actions) {
  try {
    let next = state;
    for (const action of actions) next = reduceGameAction(next, graph, action);
    const prevRoom = state.currentRoom;
    state = next;
    if (state.currentRoom !== prevRoom) {
      // Fresh stage timer when entering a new room!
      arcade.timeLeft = activeStageSeconds();
      arcade.frozenLeft = 0;
      arcade.timeExpired = false;
      arcade.hintTargetId = null;
      arcade.combo = 1;
    }
    render();
    return true;
  } catch (error) {
    setStatus(error instanceof Error ? error.message : String(error));
    return false;
  }
}
function dispatch(action) {
  return dispatchAll([action]);
}

function activateObject(obj, viewport, evt) {
  if (arcade.timeExpired) return;
  if (obj.found) return;
  if (obj.locked) {
    playTone(180, 0.14, "sawtooth", 0.7);
    setStatus(obj.lockReason);
    if (viewport && evt) spawnPop(viewport, evt.clientX, evt.clientY, "CLUE NEEDED", "miss");
    return;
  }

  if (obj.isStory) {
    const h = obj.hotspot;
    const actions = h.kind === "item"
      ? [{ type: ACTIONS.PICK_UP_ITEM, itemId: h.id }]
      : [
          { type: ACTIONS.DISCOVER_SECRET, secretId: h.id },
          ...(h.revealsDoor ? [{ type: ACTIONS.REVEAL_DOOR, doorId: h.revealsDoor }] : []),
        ];
    if (!dispatchAll(actions)) {
      // Rejected as one transaction: the reducer's reason stays on screen, nothing changes.
      arcade.hintTargetId = null;
      updateHud();
      return;
    }
    awardFind(obj, viewport, evt);
    setStatus(`Found key clue: ${obj.label}!`);
  } else {
    arcade.foundBonus[state.currentRoom] = [...(arcade.foundBonus[state.currentRoom] || []), obj.id];
    awardFind(obj, viewport, evt);
    setStatus(`Spotted hidden object: ${obj.label}!`);
    render();
  }
  arcade.hintTargetId = null;
  checkRoomCompletion();
  updateHud();
}

// One shared foyer WebGL context, reused across re-renders (creating a context
// per render would exhaust the browser's context budget). `undefined` = not tried.
let foyerCanvas = null;
let foyerEnv = undefined;
let foyerEnvStatus = "not-started";
function getFoyerEnvironment() {
  if (foyerEnv !== undefined) return foyerEnv;
  if (typeof document === "undefined") { foyerEnv = null; return null; }
  foyerCanvas = document.createElement("canvas");
  foyerCanvas.className = "foyer-env-canvas";
  foyerCanvas.setAttribute("aria-hidden", "true");
  const reducedMotion = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  foyerEnv = createFoyerEnvironment(foyerCanvas, {
    reducedMotion,
    onStatus: (s) => { foyerEnvStatus = s; },
  });
  if (!foyerEnv) foyerEnvStatus = "unavailable";
  return foyerEnv;
}

function renderSceneStage(room) {
  const sceneCfg = ROOM_SCENES[state.currentRoom] || ROOM_SCENES.foyer;
  const objs = getRoomObjects(room);
  const foundCount = objs.filter((o) => o.found).length;

  const stage = document.createElement("section");
  stage.className = "scene-stage";
  stage.dataset.testid = "room-scene";

  const bar = document.createElement("div");
  bar.className = "scene-stage-bar";
  const best = arcade.meta.bestTimes[state.currentRoom];
  bar.innerHTML = `
    <span><strong>${room.sceneLabel}</strong> &bull; ${room.atmosphere}</span>
    <span>Found: <b style="color:#34D399">${foundCount}/${objs.length}</b>${best ? ` &bull; Best: ${best}s` : ""}</span>
  `;
  stage.append(bar);
  const envTag = document.createElement("span");
  envTag.className = "env-tag";
  bar.append(envTag);

  const mod = currentModifier();
  const viewport = document.createElement("div");
  viewport.className = `scene-viewport${mod.mirrorMist ? " mirror-mist" : ""}`;

  const plane = document.createElement("div");
  plane.className = "investigation-plane";
  viewport.append(plane);
  const pal = sceneCfg.palette;
  // Foyer uses the 3D environment behind the SVG layer when WebGL is available.
  // The SVG keeps the hotspots; the painted backdrop is dropped only in that case.
  const env = state.currentRoom === "foyer" ? getFoyerEnvironment() : null;
  const use3DFoyer = !!env && env.isReady();
  const physicalFoyer = use3DFoyer;
  const variant = foyerDiscoveryVariant(state.seed ?? arcade.seed, state.newGamePlus);
  const view = currentFoyerView();
  lastRenderedStageAspect = use3DFoyer ? view.aspect : null;
  viewport.dataset.stageAspect = String(use3DFoyer ? view.aspect : LANDSCAPE_ASPECT);
  viewport.dataset.cameraPan = String(view.pan);
  if (use3DFoyer) {
    env.setPan(view.pan);
    env.setPhysicalObjects(physicalFoyer);
    env.setDiscoveryVariant(variant);
    foyerCanvas.classList.toggle("mirror-mist", Boolean(mod.mirrorMist));
    plane.append(foyerCanvas);
    env.setLantern(arcade.lanternOn);
    env.render();
  }
  viewport.dataset.envRenderer = use3DFoyer ? "webgl-foyer" : "svg-backdrop";
  viewport.dataset.envStatus = state.currentRoom === "foyer" ? foyerEnvStatus : "not-applicable";
  viewport.dataset.discoveryRenderer = physicalFoyer ? "physical-mesh" : "illustrated";
  if (physicalFoyer) viewport.dataset.discoveryVariant = String(variant);
  envTag.textContent = state.currentRoom !== "foyer"
    ? ""
    : use3DFoyer
      ? `Environment: 3D foyer (WebGL) · ${state.newGamePlus ? "Physical discoveries (NG+)" : "Physical discoveries"}`
      : `Environment: 2D painted backdrop${foyerEnvStatus === "unavailable" ? " (WebGL unavailable)" : ` (${foyerEnvStatus})`}`;
  const showHint = arcade.hintTargetId && Date.now() < arcade.hintUntil;
  const hintObj = showHint ? objs.find((o) => o.id === arcade.hintTargetId && !o.found) : null;

  const svgNS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("viewBox", `0 0 1000 ${viewBoxHeight(use3DFoyer ? view.aspect : LANDSCAPE_ASPECT)}`);
  svg.setAttribute("class", `scene-svg${mod.mirrorMist ? " mirror-mist" : ""}`);
  svg.setAttribute("aria-label", `${room.title} seek and find scene`);
  svg.innerHTML = `
    <defs>
      <linearGradient id="wallGrad" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0%" stop-color="${pal.wall1}" />
        <stop offset="100%" stop-color="${pal.wall2}" />
      </linearGradient>
      <radialGradient id="lightCone" cx="50%" cy="15%" r="85%">
        <stop offset="0%" stop-color="${pal.glow}" stop-opacity="0.9"/>
        <stop offset="100%" stop-color="${pal.glow}" stop-opacity="0"/>
      </radialGradient>
    </defs>
    ${use3DFoyer ? "" : sceneCfg.backdrop()}
  `;

  // Render clickable hidden objects right inside the SVG artwork
  for (const obj of objs) {
    const g = document.createElementNS(svgNS, "g");
    g.setAttribute("transform", `translate(${obj.x}, ${obj.y}) scale(${obj.scale})`);
    g.setAttribute("class", `hidden-obj${obj.found ? " found-obj" : ""}${obj.locked ? " locked-obj" : ""}`);
    g.dataset.hotspot = obj.id;
    if (physicalFoyer) g.classList.add("physical-obj");
    g.setAttribute("role", "button");
    g.setAttribute("tabindex", obj.found ? "-1" : "0");
    g.setAttribute("aria-label", obj.label);
    g.innerHTML = `
      <circle cx="0" cy="0" r="24" fill="transparent" />
      ${physicalFoyer ? (obj.found ? '<path class="found-check" d="M-8 0 L-2 6 L10 -8" fill="none" stroke="#ead39d" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>' : "") : drawObjectGlyph(obj.icon, obj.isStory)}
      <title>${obj.locked ? obj.lockReason : obj.label}</title>
    `;
    g.addEventListener("click", (evt) => {
      evt.stopPropagation();
      activateObject(obj, viewport, evt);
    });
    // Keyboard parity: hotspots are focusable role="button" elements, so
    // Enter/Space must activate them exactly like a pointer click.
    g.addEventListener("keydown", (evt) => {
      if (evt.key !== "Enter" && evt.key !== " " && evt.key !== "Spacebar") return;
      evt.preventDefault();
      evt.stopPropagation();
      const r = g.getBoundingClientRect();
      activateObject(obj, viewport, { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 });
    });
    svg.append(g);
  }

  if (hintObj) {
    const ring = document.createElementNS(svgNS, "circle");
    ring.setAttribute("cx", String(hintObj.x));
    ring.setAttribute("cy", String(hintObj.y));
    ring.setAttribute("r", "34");
    ring.setAttribute("class", "hint-ring");
    svg.append(ring);
  }

  // Misclick handler on empty room clutter
  svg.addEventListener("click", (evt) => {
    if (arcade.timeExpired) return;
    arcade.combo = 1;
    const penalty = currentModifier().missPenalty;
    if (arcade.timedMode && arcade.frozenLeft <= 0) {
      arcade.timeLeft = Math.max(0, arcade.timeLeft - penalty);
    }
    playTone(145, 0.12, "sawtooth", 0.65);
    spawnPop(viewport, evt.clientX, evt.clientY, arcade.timedMode ? `MISS -${penalty}s` : "MISS", "miss");
    setStatus("Nothing hidden there — scan carefully or use your Magnifier!");
    updateHud();
  });

  plane.append(svg);

  // Interactive cursor lantern mask
  const lantern = document.createElement("div");
  lantern.className = `lantern-mask${arcade.lanternOn ? " on" : ""}`;
  viewport.addEventListener("mousemove", (e) => {
    const rect = viewport.getBoundingClientRect();
    lantern.style.setProperty("--mx", `${e.clientX - rect.left}px`);
    lantern.style.setProperty("--my", `${e.clientY - rect.top}px`);
  });
  viewport.append(lantern);

  // Time Expired / Retry Overlay
  const overlay = document.createElement("div");
  overlay.className = `stage-overlay${arcade.timeExpired ? " show" : ""}`;
  overlay.innerHTML = `
    <h3>TIME'S UP!</h3>
    <p>The hidden mechanism reset before all objects in ${room.title} were found. Retry this room with a fresh ${activeStageSeconds()}-second clock!</p>
  `;
  const retryBtn = document.createElement("button");
  retryBtn.textContent = "Retry Room Clock";
  retryBtn.className = "btn-booster";
  retryBtn.addEventListener("click", () => {
    arcade.timeLeft = activeStageSeconds();
    arcade.timeExpired = false;
    arcade.combo = 1;
    render();
  });
  overlay.append(retryBtn);
  viewport.append(overlay);

  stage.append(viewport);
  if (use3DFoyer && isPortraitAspect(view.aspect)) attachCameraPan(stage, view);
  installInvestigation(stage,viewport,plane,svg,use3DFoyer?env:null);

  // Bottom Target Checklist Tray (June's Journey / Criminal Case style)
  const tray = document.createElement("div");
  tray.className = "target-tray";
  for (const obj of objs) {
    const chip = document.createElement("div");
    chip.className = `target-chip${obj.isStory ? " story" : ""}${obj.found ? " found" : ""}${obj.locked ? " locked" : ""}`;
    chip.title = obj.locked ? obj.lockReason : obj.hint;
    chip.textContent = `${obj.isStory ? "🗝️ " : "🔎 "}${obj.label}${obj.locked ? " (Locked)" : ""}`;
    tray.append(chip);
  }
  stage.append(tray);
  return stage;
}

function renderWorkshopDial() {
  if (state.currentRoom !== "workshop" || !state.discoveredSecrets.includes("brass-coordinate-dial")) {
    return null;
  }
  const puzzle = state.puzzles?.workshopCoordinateDial ?? { entered: [], solved: false };
  const panel = document.createElement("section");
  panel.className = "panel-box dial-puzzle";
  panel.dataset.testid = "workshop-coordinate-dial";

  const seqText = activeDialSequence().join(" · ");
  const title = document.createElement("h3");
  title.textContent = state.newGamePlus
    ? `Brass Coordinate Dial Mini-Game (NG+ Seed #${state.seed})`
    : "Brass Coordinate Dial Mini-Game";
  const clue = document.createElement("p");
  clue.style.margin = "0 0 6px";
  clue.style.fontSize = "13px";
  clue.textContent = puzzle.solved
    ? "The dial locks into place! A golden beam reveals the Hidden Wing coordinates in the scene."
    : `The blueprint circles three room numbers in sequence: ${seqText}.`;
  const progress = document.createElement("p");
  progress.className = "dial-progress";
  progress.textContent = puzzle.solved
    ? "SEQUENCE SOLVED ✓"
    : `Entered: ${puzzle.entered.length ? puzzle.entered.join(" · ") : "—"}`;
  panel.append(title, clue, progress);

  if (!puzzle.solved) {
    const controls = document.createElement("div");
    controls.className = "dial-controls";
    for (let value = 1; value <= 6; value += 1) {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = String(value);
      b.addEventListener("click", () => {
        const before = state.puzzles?.workshopCoordinateDial?.entered?.length ?? 0;
        dispatch({ type: ACTIONS.TURN_WORKSHOP_DIAL, value });
        const after = state.puzzles?.workshopCoordinateDial?.entered?.length ?? 0;
        playTone(after > before ? 520 + value * 45 : 170, 0.11, "triangle", 1.2);
        if (after === 0 && before > 0) {
          setStatus(`The dial snaps back to zero. Re-read the blueprint: ${seqText}.`);
        }
      });
      controls.append(b);
    }
    panel.append(controls);
  }
  return panel;
}

function renderDoors() {
  const box = document.createElement("section");
  box.className = "panel-box";
  box.innerHTML = "<h3>Connected Doors &amp; Hidden Passages</h3>";
  const grid = document.createElement("div");
  grid.className = "door-grid";

  const doors = Object.values(graph.doors).filter((d) => d.from === state.currentRoom);
  for (const door of doors) {
    const doorState = state.doorStates[door.id];
    const card = document.createElement("article");
    card.className = `door-card door-card--${doorState}`;
    card.dataset.door = door.id;
    card.innerHTML = `<strong>${door.id.replaceAll("-", " ")}</strong><span class="door-state">${doorState}</span>`;

    if (doorState === DOOR_STATES.HIDDEN) {
      const p = document.createElement("p");
      p.style.cssText = "margin:0;font-size:12px;color:#94A3B8;";
      p.textContent = "Concealed passage. Spot the key story clue in the room above to expose the seam.";
      card.append(p);
    } else if (doorState !== DOOR_STATES.OPEN) {
      const b = document.createElement("button");
      b.type = "button";
      b.className = "btn-booster";
      b.textContent = door.requiredItem ? `Unlock with ${door.requiredItem}` : "Open Door";
      b.addEventListener("click", () => {
        playTone(440, 0.15, "triangle", 1.4);
        dispatch({ type: ACTIONS.OPEN_DOOR, doorId: door.id });
      });
      card.append(b);
    } else {
      const b = document.createElement("button");
      b.type = "button";
      b.textContent = `Enter ${graph.rooms[door.to].wing}: ${door.to} →`;
      b.addEventListener("click", () => {
        playTone(580, 0.14, "sine", 1.3);
        dispatch({ type: ACTIONS.TRAVERSE_DOOR, doorId: door.id });
      });
      card.append(b);
    }
    grid.append(card);
  }
  box.append(grid);
  return box;
}

function render() {
  disposeInvestigation?.();
  if(investigation.room!==state.currentRoom){resetInvestigation();investigation.room=state.currentRoom;}
  const room = roomContent(state.currentRoom);
  root.replaceChildren();
  root.dataset.room = state.currentRoom;

  const curIdx = Math.max(0, ROOM_ORDER.indexOf(state.currentRoom));
  const head = document.createElement("div");
  head.className = "room-head";
  const h2 = document.createElement("h2");
  h2.dataset.testid = "room-title";
  h2.textContent = room.title;
  const prog = document.createElement("p");
  prog.className = "progress";
  prog.dataset.testid = "room-progress";
  prog.textContent = `Room ${curIdx + 1} of ${ROOM_ORDER.length} · ${state.currentRoom}`;
  head.append(h2, prog);

  const desc = document.createElement("p");
  desc.className = "room-description";
  desc.textContent = room.description;

  root.append(head, desc, renderSceneStage(room));

  const lower = document.createElement("div");
  lower.className = "lower-grid";

  const leftCol = document.createElement("div");
  const dial = renderWorkshopDial();
  if (dial) leftCol.append(dial);
  leftCol.append(renderDoors());

  const rightCol = document.createElement("div");
  const inv = document.createElement("section");
  inv.className = "panel-box";
  inv.innerHTML = `<h3>Evidence &amp; Keys Satchel</h3>`;
  const tags = document.createElement("div");
  tags.className = "inv-tags";
  if (state.inventory.length) {
    for (const item of state.inventory) {
      const sp = document.createElement("span");
      sp.className = "inv-tag";
      sp.textContent = item.replaceAll("-", " ");
      tags.append(sp);
    }
  } else {
    tags.innerHTML = `<span style="font-size:12.5px;color:#94A3B8;">No keys or tools collected yet.</span>`;
  }
  inv.append(tags);

  const journal = document.createElement("section");
  journal.className = "panel-box";
  journal.dataset.testid = "clue-journal";
  journal.innerHTML = `<h3>Detective Clue Journal (${state.discoveredSecrets.length})</h3>`;
  if (!state.discoveredSecrets.length) {
    journal.innerHTML += `<p style="margin:0;font-size:12.5px;color:#94A3B8;">Spot golden story clues in the illustrated scene above.</p>`;
  } else {
    const ol = document.createElement("ol");
    ol.className = "journal-list";
    for (const s of state.discoveredSecrets) {
      const li = document.createElement("li");
      li.textContent = s.replaceAll("-", " ");
      ol.append(li);
    }
    journal.append(ol);
  }

  rightCol.append(inv, journal);
  lower.append(leftCol, rightCol);
  root.append(lower);
  updateHud();
}

// Booster & Control Bindings
document.querySelector("#btn-hint").addEventListener("click", () => {
  if (arcade.hints <= 0 || arcade.timeExpired) return;
  const room = roomContent(state.currentRoom);
  const avail = getRoomObjects(room).filter((o) => !o.found && !o.locked);
  if (!avail.length) {
    setStatus("Every currently unlocked object in this room has already been found!");
    return;
  }
  const target = avail[0];
  arcade.hints -= 1;
  arcade.hintTargetId = target.id;
  arcade.hintUntil = Date.now() + 5500;
  playTone(740, 0.18, "sine", 1.35);
  setStatus(`Magnifier lock: Look inside the pulsing golden ring for "${target.label}"!`);
  render();
});

function startFreshRun(statusMessage) {
  resetInvestigation();
  const mod = currentModifier();
  state = arcade.newGamePlus
    ? createNewGame(graph, { newGamePlus: true, seed: arcade.seed })
    : createNewGame(graph);
  arcade.timeLeft = mod.seconds;
  arcade.frozenLeft = 0;
  arcade.score = 0;
  arcade.combo = 1;
  arcade.hints = mod.hints;
  arcade.freezes = mod.freezes;
  arcade.foundBonus = {};
  arcade.roomCleared = {};
  arcade.timeExpired = false;
  arcade.hintTargetId = null;
  render();
  setStatus(statusMessage);
}

for(const [id,fn] of [
  ["relic-turn-left",()=>{relicView.yaw-=Math.PI/6;}],
  ["relic-turn-right",()=>{relicView.yaw+=Math.PI/6;}],
  ["relic-zoom-out",()=>{relicView.zoom=Math.max(.75,relicView.zoom-.15);}],
  ["relic-zoom-in",()=>{relicView.zoom=Math.min(1.45,relicView.zoom+.15);}],
  ["relic-reset",()=>{relicView={yaw:0,zoom:1};}],
  ["relic-room-preview",()=>{selectedRelic=null;relicView={yaw:0,zoom:1};}]
]){
  document.querySelector("#"+id).addEventListener("click",()=>{if(!selectedRelic)return;fn();updateHud();});
}
document.querySelector("#btn-freeze").addEventListener("click", () => {
  if (arcade.freezes <= 0 || !arcade.timedMode || arcade.timeExpired) return;
  arcade.freezes -= 1;
  arcade.timeLeft = Math.min(activeStageSeconds() + 30, arcade.timeLeft + 15);
  arcade.frozenLeft = 8;
  playTone(920, 0.22, "triangle", 0.75);
  setStatus("Time Freeze activated! +15s added and clock frozen for 8 seconds.");
  updateHud();
});

document.querySelector("#btn-lantern").addEventListener("click", () => {
  arcade.lanternOn = !arcade.lanternOn;
  render();
});

document.querySelector("#ngplus-toggle")?.addEventListener("click", () => {
  arcade.newGamePlus = !arcade.newGamePlus;
  startFreshRun(
    arcade.newGamePlus
      ? `New Game+ enabled (Seed #${arcade.seed}) — all 6 rooms & the Workshop Brass Dial are permuted (+20% score)!`
      : "Standard Investigation restored — classic clue coordinates and 3 · 1 · 4 dial sequence active.",
  );
});

document.querySelector("#reroll-seed")?.addEventListener("click", () => {
  arcade.newGamePlus = true;
  arcade.seed = normalizeSeed((arcade.seed * 1664525 + 1013904223) % 89999 + 10000);
  startFreshRun(`New Game+ Seed #${arcade.seed} rolled — fresh clue placements across all 6 rooms!`);
});

document.querySelector("#challenge-select")?.addEventListener("change", (e) => {
  arcade.challengeId = e.target.value;
  const mod = currentModifier();
  startFreshRun(`Challenge Modifier: ${mod.label} active (${mod.seconds}s clock, ${mod.hints} Magnifiers, ${mod.scoreMultiplier}x score).`);
});

document.querySelector("#mode-toggle").addEventListener("click", (e) => {
  arcade.timedMode = !arcade.timedMode;
  arcade.timeExpired = false;
  e.target.textContent = arcade.timedMode ? "Mode: Timed" : "Mode: Relaxed";
  render();
});

document.querySelector("#sfx-toggle").addEventListener("click", (e) => {
  sfxEnabled = !sfxEnabled;
  e.target.textContent = sfxEnabled ? "SFX: ON" : "SFX: OFF";
});

document.querySelector("#save").addEventListener("click", () => {
  try {
    const result = writeSaveVerified(localStorage, saveKey, serializeSave(state), graph);
    if (result.outcome === "verified") return setStatus("Investigation progress saved.");
    if (result.stage === "detached-backup") {
      return setStatus("Could not save investigation: the original save is missing but a backup exists. Both were left unchanged; resolve the storage issue first.");
    }
    if (result.stage === "backup-version") {
      return setStatus("Could not save investigation: the backup belongs to an unsupported version. It was left unchanged.");
    }
    if (result.outcome === "blocked") {
      return setStatus("Could not save investigation: the original save is damaged or from another version. It was left unchanged; resolve the storage issue first.");
    }
    setStatus(result.previousVerified
      ? "Could not save investigation. The previous save was verified unchanged or restored; your current progress is still open."
      : "Could not save investigation. Your current progress is still open; the new save was not verified. Check browser storage and retry.");
  } catch {
    setStatus("Could not save investigation. Your current progress is still open; check browser storage and retry.");
  }
});

document.querySelector("#load").addEventListener("click", () => {
  try {
    const result = readSaveWithBackup(localStorage, saveKey, graph);
    if (result.outcome === "missing") return setStatus("No saved investigation found.");
    if (result.outcome === "unsupported") {
      return setStatus("Could not load investigation. Save version is unsupported; the original was left unchanged.");
    }
    if (result.outcome !== "loaded") {
      return setStatus("Could not load investigation. The saved data is invalid or browser storage is unavailable.");
    }
    state = result.state;
    arcade.newGamePlus = Boolean(state.newGamePlus);
    if (state.seed) arcade.seed = state.seed;
    arcade.timeLeft = activeStageSeconds();
    arcade.timeExpired = false;
    render();
    setStatus(result.source === "backup"
      ? "Saved investigation restored from verified backup (previous save). Damaged original left unchanged; saving is blocked until repaired."
      : "Saved investigation restored.");
  } catch {
    setStatus("Could not load investigation. The saved data is invalid or browser storage is unavailable.");
  }
});

document.querySelector("#new-game").addEventListener("click", () => {
  startFreshRun(
    arcade.newGamePlus
      ? `New Game+ investigation started (Seed #${arcade.seed}) — scan the permuted Foyer before the clock runs out!`
      : "New timed investigation started — scan the Foyer before the clock runs out!",
  );
});

// 1-second countdown loop
setInterval(() => {
  if (!arcade.timedMode || arcade.timeExpired || arcade.roomCleared[state.currentRoom]) return;
  if (arcade.frozenLeft > 0) {
    arcade.frozenLeft -= 1;
    updateHud();
    return;
  }
  if (arcade.timeLeft > 0) {
    arcade.timeLeft -= 1;
    if (arcade.timeLeft <= 0) {
      arcade.timeExpired = true;
      playTone(120, 0.35, "sawtooth", 0.5);
      render();
      return;
    }
    updateHud();
  }
}, 1000);

render();

function tickDiorama(ts) {
  dioramaFrame = null;
  renderDiorama(ts * 0.001);
  if (!dioramaMotionPreference?.matches) {
    dioramaFrame = requestAnimationFrame(tickDiorama);
  }
}

function syncDioramaMotion() {
  if (!diorama3d || typeof requestAnimationFrame !== "function") return;
  if (dioramaMotionPreference?.matches) {
    if (dioramaFrame !== null) cancelAnimationFrame(dioramaFrame);
    dioramaFrame = null;
    renderDiorama(0);
  } else if (dioramaFrame === null) {
    dioramaFrame = requestAnimationFrame(tickDiorama);
  }
}

if (dioramaMotionPreference?.addEventListener) {
  dioramaMotionPreference.addEventListener("change", syncDioramaMotion);
} else {
  dioramaMotionPreference?.addListener?.(syncDioramaMotion);
}
syncDioramaMotion();

renderMetaNotice();
