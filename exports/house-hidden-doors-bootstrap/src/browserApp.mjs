import { createHouseGraph, DOOR_STATES } from "./doorGraph.mjs";
import { ACTIONS, createNewGame, reduceGameAction } from "./gameReducer.mjs";
import { LOAD_OUTCOMES, readSaveWithBackup, serializeSave, writeSaveVerified } from "./saveState.mjs";
import { describeRoute, newlyRevealedDoors, relicProgress, relicRoster, relicStatus } from "./investigationModel.mjs";
import { roomContent } from "./roomContent.mjs";
import {
  DEFAULT_DIAL_SEQUENCE,
  getChallengeModifier,
  normalizeSeed,
  permuteRoomLayout,
} from "./cluePermutation.mjs";
import { assignDiscoveries } from "./discoveryPlacement.mjs";
import { createRoomDiorama3D, describeGlbAssetState } from "./roomDiorama3d.mjs";
import { createFoyerEnvironment, foyerViewBoxAnchors, foyerWorldAnchorForViewPoint, projectFoyerPoint, FOYER_PHYSICAL_OBJECTS } from "./foyerEnvironment3d.mjs";
import { LANDSCAPE_ASPECT, PAN_LIMIT, PAN_STEP, PORTRAIT_OPENING_PAN, PORTRAIT_STAGE_ASPECT, cameraPanPerPixel, clampPan, investigationView, isPortraitAspect, viewBoxHeight } from "./investigationCamera.mjs";
import { createFoyerGlbEnvironment } from "./foyerGlbEnvironment.mjs";

const diorama3d =
  typeof document !== "undefined"
    ? createRoomDiorama3D(document.querySelector("#room-diorama-3d"), { onAssetState: () => updateDioramaCaption() })
    : null;

function updateDioramaCaption() {
  const dioramaSub = typeof document !== "undefined" ? document.querySelector("#diorama-sub") : null;
  if (!dioramaSub) return;
  dioramaSub.textContent = diorama3d
    ? describeGlbAssetState(diorama3d.getAssetState(state.currentRoom))
    : "Sculpted GLB preview unavailable (WebGL not available in this context)";
}

const dioramaMotionPreference = typeof window !== "undefined"
  ? window.matchMedia?.("(prefers-reduced-motion: reduce)") : null;
let dioramaFrame = null;

function renderDiorama(timeSec = performance.now() * 0.001) {
  diorama3d?.render(state.currentRoom, dioramaMotionPreference?.matches ? 0 : timeSec, arcade.lanternOn);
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
/**
 * New Game+ layout. Rooms without a surface-classed pool keep the legacy permutation.
 * Classed pools (foyer) use surface-compatible assignment. When no complete compatible
 * assignment exists, every item keeps its canonical home anchor, which is valid by construction.
 */
function surfaceAwareLayout(roomId, story, bonus, seed, enabled, pool) {
  if (!enabled || !pool || !pool.some((a) => a.name)) {
    return permuteRoomLayout(roomId, story, bonus, seed, enabled, pool);
  }
  const itemIds = [...Object.keys(story), ...bonus.map((b) => b.id)];
  const result = assignDiscoveries({ seed, roomId, anchors: pool, itemIds });
  if (!result.ok) {
    return { storyPositions: { ...story }, bonusItems: bonus.map((b) => ({ ...b })), fallback: result.reason };
  }
  const at = (id) => pool.find((a) => a.name === result.assignment[id]);
  const storyPositions = {};
  for (const key of Object.keys(story)) {
    const pt = at(key);
    storyPositions[key] = { ...story[key], x: pt.x, y: pt.y };
  }
  const bonusItems = bonus.map((item) => {
    const pt = at(item.id);
    return { ...item, x: pt.x, y: pt.y };
  });
  return { storyPositions, bonusItems };
}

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
      // Wave 25 fix: canonical item had no authored position and fell back to the room centre.
      "brass-eye-key": { x: 700, y: 404, icon: "key", scale: 1.0 },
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
// portrait camera, which pans sideways (no stretch, no rotation). The illustrated 2D fallback never changes
// shape: it is a painted illustration, and reshaping it would distort it.
let sceneCamera = { room: null, pan: 0 };
function foyerStageIsPortrait() {
  return foyerScene3DActive() && globalThis.innerHeight > globalThis.innerWidth;
}
function currentStageAspect() {
  return foyerStageIsPortrait() ? PORTRAIT_STAGE_ASPECT : LANDSCAPE_ASPECT;
}
// A room is seeded with the portrait opening pan the first time it is shown on a portrait stage. Seeding waits
// for the portrait stage, so an early landscape or not-yet-loaded call cannot latch the room at pan 0.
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

function getRoomObjects(room) {
  const baseCfg = ROOM_SCENES[state.currentRoom] || ROOM_SCENES.foyer;
  let sceneCfg = baseCfg;
  let pool = null;
  if (foyerScene3DActive()) {
    // Foyer hotspots sit on projected 3D anchors (see foyerEnvironment3d.mjs).
    // NG+ permutes within the projected pool, so placements stay on visible surfaces.
    const anchors = foyerViewBoxAnchors(currentFoyerView());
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
  // The wall seam is architecture: it is pinned and never takes part in NG+ permutation.
  const pinnedStory = {};
  let permutableStory = sceneCfg.storyPositions;
  if (pool) {
    const { "foyer-wall-seam": seamPos, ...rest } = sceneCfg.storyPositions;
    permutableStory = rest;
    if (seamPos) {
      const seam = foyerViewBoxAnchors(currentFoyerView()).pinned["foyer-wall-seam"];
      pinnedStory["foyer-wall-seam"] = { ...seamPos, x: seam.x, y: seam.y };
    }
  }
  const layout0 = surfaceAwareLayout(
    state.currentRoom,
    permutableStory,
    sceneCfg.bonusItems || [],
    state.seed ?? arcade.seed,
    Boolean(state.newGamePlus),
    pool,
  );
  const layout = { storyPositions: { ...layout0.storyPositions, ...pinnedStory }, bonusItems: layout0.bonusItems };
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
  updateProgress();
  const totalStars = Object.values(arcade.meta.stars || {}).reduce((a, b) => a + b, 0);
  document.querySelector("#hud-stars").textContent = `${totalStars} / ${ROOM_ORDER.length * 3}`;
  document.querySelector("#hint-count").textContent = String(arcade.hints);
  document.querySelector("#freeze-count").textContent = String(arcade.freezes);
  document.querySelector("#btn-hint").disabled = arcade.hints <= 0 || arcade.timeExpired;
  document.querySelector("#btn-freeze").disabled = arcade.freezes <= 0 || !arcade.timedMode || arcade.timeExpired;
  document.querySelector("#btn-lantern").classList.toggle("active", arcade.lanternOn);
  updateBoosterNotes();
  const ngBtn = document.querySelector("#ngplus-toggle");
  if (ngBtn) {
    const isNg = Boolean(state.newGamePlus);
    ngBtn.textContent = isNg ? `NG+: ON (#${state.seed ?? arcade.seed})` : "NG+: OFF";
    ngBtn.classList.toggle("active", isNg);
  }
  const chSel = document.querySelector("#challenge-select");
  if (chSel && chSel.value !== arcade.challengeId) chSel.value = arcade.challengeId;

  const dioramaTitle = document.querySelector("#diorama-title");
  if (dioramaTitle) {
    dioramaTitle.textContent = `3D Relic Diorama — ${roomContent(state.currentRoom).title}`;
  }
  updateDioramaCaption();
  renderDiorama();
}

// Booster state is derived only from real counters, modes, timers and toggles.
function boosterStates(now = Date.now()) {
  const hint = arcade.timeExpired ? "unavailable"
    : arcade.hints <= 0 ? "exhausted"
    : (arcade.hintUntil && arcade.hintUntil > now) ? "active"
    : "available";
  const freeze = (!arcade.timedMode || arcade.timeExpired) ? "unavailable"
    : arcade.freezes <= 0 ? "exhausted"
    : (arcade.frozenLeft > 0) ? "active"
    : "available";
  const lantern = arcade.lanternOn ? "active" : "available";
  return { hint, freeze, lantern };
}

// Each booster explains its current state from real counters and modes, never from a fixed label.
function updateBoosterNotes() {
  const states = boosterStates();
  for (const [id, key] of [["#btn-hint", "hint"], ["#btn-freeze", "freeze"], ["#btn-lantern", "lantern"]]) {
    const el = document.querySelector(id);
    if (el) el.dataset.state = states[key];
  }
  const hintNote = document.querySelector("#booster-hint-note");
  if (hintNote) {
    hintNote.textContent = arcade.timeExpired
      ? "Unavailable: time is up"
      : arcade.hints > 0
        ? `${arcade.hints} left · reveals one unfound object for 5.5 s`
        : "None left in this challenge";
  }
  const freezeNote = document.querySelector("#booster-freeze-note");
  if (freezeNote) {
    freezeNote.textContent = !arcade.timedMode
      ? "Relaxed mode has no clock to freeze"
      : arcade.timeExpired
        ? "Unavailable: time is up"
        : arcade.freezes > 0
          ? `${arcade.freezes} left · +15 s and a frozen clock for 8 s`
          : "None left in this challenge";
  }
  const lanternNote = document.querySelector("#booster-lantern-note");
  if (lanternNote) {
    lanternNote.textContent = arcade.lanternOn ? "On · relics in this room are lit" : "Off · relics use the normal light";
  }
  renderRelicPanel();
}

// Relics are the bonus collectibles from the room configuration. The denominator is the whole house roster.
function renderRelicPanel() {
  const roster = relicRoster(ROOM_SCENES, ROOM_ORDER);
  const progress = relicProgress(roster, arcade.foundBonus);
  const room = state.currentRoom;
  const roomItems = roster.rooms[room] ?? [];
  const roomProgress = progress.byRoom[room] ?? { collected: 0, total: roomItems.length };

  const count = document.querySelector("#relic-count");
  if (count) count.textContent = `Relics collected: ${progress.collected} of ${progress.total} across the house · this room ${roomProgress.collected} of ${roomProgress.total}`;

  if (!roomItems.some((i) => i.id === arcade.selectedRelic)) arcade.selectedRelic = roomItems[0]?.id ?? null;
  const list = document.querySelector("#relic-list");
  // Rebuild only when the content changes, so keyboard focus survives ordinary HUD refreshes.
  const signature = `${room}|${arcade.selectedRelic}|${roomItems.map((i) => `${i.id}:${(arcade.foundBonus[room] ?? []).includes(i.id) ? 1 : 0}`).join(",")}`;
  if (list && arcade.relicSignature !== signature) {
    arcade.relicSignature = signature;
    list.replaceChildren();
    for (const item of roomItems) {
      const found = (arcade.foundBonus[room] ?? []).includes(item.id);
      const li = document.createElement("li");
      const b = document.createElement("button");
      b.type = "button";
      b.className = `relic-chip relic-chip--${found ? "collected" : "open"}`;
      b.dataset.relic = item.id;
      b.setAttribute("aria-pressed", String(item.id === arcade.selectedRelic));
      b.setAttribute("aria-label", `${item.label}: ${found ? "collected" : "not yet found"}`);
      b.innerHTML = `<span class="relic-mark" aria-hidden="true">${found ? "✓" : "○"}</span><span class="relic-name"></span><span class="relic-status">${found ? "Collected" : "Not yet found"}</span>`;
      b.querySelector(".relic-name").textContent = item.label;
      b.addEventListener("click", () => {
        arcade.selectedRelic = item.id;
        renderRelicPanel();
      });
      li.append(b);
      list.append(li);
    }
  }

  const detail = document.querySelector("#relic-detail");
  if (detail) {
    const info = arcade.selectedRelic ? relicStatus(roster, arcade.foundBonus, arcade.selectedRelic) : null;
    detail.textContent = info
      ? info.collected
        ? `${info.label}: collected in ${roomContent(info.room).title}.`
        : `${info.label}: not yet found in ${roomContent(info.room).title}. Search the room to locate it.`
      : "This room has no relics to inspect.";
  }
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
  pulseScore();
  return pts;
}

// Investigation progress for the current room, counted from the room config and the live found state.
function updateProgress() {
  const text = document.querySelector("#progress-text");
  const fill = document.querySelector("#progress-fill");
  if (!text || !fill) return;
  const cfg = ROOM_SCENES[state.currentRoom];
  if (!cfg) { text.textContent = "Clues 0 / 0 · Objects 0 / 0"; fill.style.width = "0%"; return; }
  const clueIds = Object.keys(cfg.storyPositions || {});
  const clues = clueIds.filter((id) => state.discoveredSecrets.includes(id)).length;
  const objects = (cfg.bonusItems || []).length;
  const objectsFound = (arcade.foundBonus[state.currentRoom] || []).length;
  text.textContent = `Clues ${clues} / ${clueIds.length} · Objects ${objectsFound} / ${objects}`;
  const total = clueIds.length + objects;
  fill.style.width = `${total ? Math.round(((clues + objectsFound) / total) * 100) : 0}%`;
}

// The HUD score visibly responds to each find (restarts the CSS pulse even on rapid finds).
function pulseScore() {
  const el = document.querySelector("#hud-score");
  if (!el) return;
  el.classList.remove("score-bump");
  void el.offsetWidth;
  el.classList.add("score-bump");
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
    const pts = awardFind(obj, viewport, evt);
    // The journal flashes the newest clue once; the marker clears so later re-renders do not replay it.
    arcade.lastFoundClue = obj.id;
    setTimeout(() => { arcade.lastFoundClue = null; }, 1700);
    setStatus(`Found key clue: ${obj.label}! +${pts} points. Added to your Clue Journal.`);
  } else {
    arcade.foundBonus[state.currentRoom] = [...(arcade.foundBonus[state.currentRoom] || []), obj.id];
    const pts = awardFind(obj, viewport, evt);
    setStatus(`Spotted hidden object: ${obj.label}! +${pts} points.`);
    render();
  }
  arcade.hintTargetId = null;
  checkRoomCompletion();
  updateHud();
}

// One shared foyer WebGL context per mounted environment. Modes (URL ?foyer=):
//   procedural (default) - the procedural WebGL foyer. It is the release baseline: the GLB scene still
//                          lacks the console, chandelier, portraits, coat rack and rug.
//   glb           - opt-in Blender GLB architecture via Three.js; falls back to procedural if it fails
//   svg           - no 3D; the SVG painted backdrop only
let foyerCanvas = null;
let foyerEnv = undefined;
let foyerEnvStatus = "not-started";
let foyerRendererMode = "none"; // "three-glb" | "procedural" | "svg"
let foyerFailureReason = "";
let glbEnvRef = null;
const foyerRequestedMode = (() => {
  try { return new URLSearchParams(globalThis.location?.search || "").get("foyer") || "procedural"; } catch { return "procedural"; }
})();
function mountFoyerCanvas() {
  const c = document.createElement("canvas");
  c.className = "foyer-env-canvas";
  c.setAttribute("aria-hidden", "true");
  return c;
}
function startFoyerProcedural(reason) {
  try { glbEnvRef?.dispose?.(); } catch { /* disposal must not block the fallback */ }
  glbEnvRef = null;
  foyerCanvas = mountFoyerCanvas();
  const reducedMotion = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
  foyerEnv = createFoyerEnvironment(foyerCanvas, {
    reducedMotion,
    onStatus: (s) => { foyerEnvStatus = s; },
  });
  if (foyerEnv) {
    foyerRendererMode = "procedural";
  } else {
    foyerRendererMode = "svg";
    foyerEnvStatus = "unavailable";
  }
  foyerFailureReason = reason || "";
  return foyerEnv;
}
function scheduleFoyerRerender() {
  setTimeout(() => { try { render(); } catch (err) { console.error("foyer re-render failed", err); } }, 0);
}
function onFoyerGlbStatus(s) {
  foyerEnvStatus = s;
  if (s.startsWith("failed:")) {
    const reason = s.slice("failed:".length);
    startFoyerProcedural(`Blender GLB not loaded: ${reason}`);
    scheduleFoyerRerender();
  } else if (s === "loaded" || s === "context-lost" || s === "restored") {
    scheduleFoyerRerender();
  }
}
function getFoyerEnvironment() {
  if (foyerEnv !== undefined) return foyerEnv;
  if (typeof document === "undefined") { foyerEnv = null; return null; }
  if (foyerRequestedMode === "svg") {
    foyerEnv = null;
    foyerRendererMode = "svg";
    foyerEnvStatus = "disabled-by-url";
    return null;
  }
  if (foyerRequestedMode !== "glb") return startFoyerProcedural("release baseline");
  foyerCanvas = mountFoyerCanvas();
  foyerEnv = null; // placeholder: a synchronous failure below must not be overwritten
  const glb = createFoyerGlbEnvironment(foyerCanvas, { onStatus: onFoyerGlbStatus });
  if (foyerEnv === null) {
    glbEnvRef = glb;
    foyerEnv = glb;
    foyerRendererMode = "three-glb";
  } else {
    glb.dispose();
  }
  return foyerEnv;
}

// ---- Mobile investigation zoom ------------------------------------------------------------
// The scene (3D canvas, SVG hotspots, lantern mask) lives in one transformed layer. Hotspots stay in the
// same coordinate system as the model because the browser maps pointer hits through CSS transforms.
const SCENE_ZOOM_MIN = 1;
const SCENE_ZOOM_MAX = 3;
const HIT_TARGET_CSS_PX = 22;   // comfortable touch radius on coarse pointers (44 CSS px diameter)
let sceneZoom = { room: null, scale: 1, x: 0, y: 0 };
let sceneHitObserver = null;

function clampSceneZoom(viewport) {
  const W = viewport.clientWidth || 1000;
  const H = viewport.clientHeight || 500;
  sceneZoom.scale = Math.min(SCENE_ZOOM_MAX, Math.max(SCENE_ZOOM_MIN, sceneZoom.scale));
  sceneZoom.x = Math.min(0, Math.max(W - W * sceneZoom.scale, sceneZoom.x));
  sceneZoom.y = Math.min(0, Math.max(H - H * sceneZoom.scale, sceneZoom.y));
}

// Hit radius in viewBox units. Coarse pointers get a 44 CSS px target, capped so no two regions overlap.
function fitHitRegions(viewport) {
  const hits = viewport._hits;
  if (!hits || !hits.length) return;
  const W = viewport.clientWidth;
  if (!W) return;
  const cssPerUnit = (W * sceneZoom.scale) / 1000;
  const coarse = typeof matchMedia === "function" && matchMedia("(pointer: coarse)").matches;
  let r = coarse ? HIT_TARGET_CSS_PX / cssPerUnit : 24;
  let minD = Infinity;
  for (let i = 0; i < hits.length; i += 1) {
    for (let j = i + 1; j < hits.length; j += 1) {
      minD = Math.min(minD, Math.hypot(hits[i].x - hits[j].x, hits[i].y - hits[j].y));
    }
  }
  if (Number.isFinite(minD)) r = Math.min(r, minD * 0.5);
  for (const h of hits) h.circle.setAttribute("r", (r / h.scale).toFixed(2));
  viewport.dataset.hitRadius = r.toFixed(2);
}

function applySceneZoom(viewport, layer) {
  clampSceneZoom(viewport);
  layer.style.transform = `translate(${sceneZoom.x}px, ${sceneZoom.y}px) scale(${sceneZoom.scale})`;
  viewport.classList.toggle("zoomed", sceneZoom.scale > 1.001);
  viewport.dataset.zoom = sceneZoom.scale.toFixed(2);
  const [zin, zout, zreset] = viewport.querySelectorAll(".scene-zoom-controls button");
  if (zin) zin.disabled = sceneZoom.scale >= SCENE_ZOOM_MAX - 1e-6;
  if (zout) zout.disabled = sceneZoom.scale <= SCENE_ZOOM_MIN + 1e-6;
  if (zreset) zreset.disabled = sceneZoom.scale <= SCENE_ZOOM_MIN + 1e-6;
  fitHitRegions(viewport);
}

// Zoom about a point in viewport pixels, keeping that point fixed on screen.
function zoomSceneAt(viewport, layer, px, py, nextScale) {
  const prev = sceneZoom.scale;
  const next = Math.min(SCENE_ZOOM_MAX, Math.max(SCENE_ZOOM_MIN, nextScale));
  const k = next / prev;
  sceneZoom.x = px - (px - sceneZoom.x) * k;
  sceneZoom.y = py - (py - sceneZoom.y) * k;
  sceneZoom.scale = next;
  applySceneZoom(viewport, layer);
}

// Expanded investigation: the scene fills the screen with the page chrome hidden. The scene keeps its
// 2:1 art, so its size is limited by the narrower of the screen width and twice its height.
// Native fullscreen is not requested; this is a layout mode inside the page.
function isSceneExpanded() {
  return document.body.classList.contains("scene-expanded");
}

function setSceneExpanded(on, origin) {
  const stage = document.querySelector(".scene-stage");
  if (!stage) return;
  document.body.classList.toggle("scene-expanded", on);
  stage.classList.toggle("is-expanded", on);
  const expandBtn = stage.querySelector("[data-zoom='expand']");
  if (expandBtn) {
    expandBtn.setAttribute("aria-pressed", String(on));
    expandBtn.textContent = on ? "Collapse" : "Expand";
  }
  let exit = stage.querySelector(".scene-exit");
  if (on && !exit) {
    exit = document.createElement("button");
    exit.type = "button";
    exit.className = "scene-exit";
    exit.textContent = "Exit expanded view";
    exit.addEventListener("click", () => setSceneExpanded(false));
    stage.prepend(exit);
  } else if (!on && exit) {
    exit.remove();
  }
  requestAnimationFrame(() => {
    const viewport = stage.querySelector(".scene-viewport");
    const layer = viewport?.querySelector(".scene-zoom-layer");
    if (viewport && layer) applySceneZoom(viewport, layer);
    if (on) stage.querySelector(".scene-exit")?.focus();
    else (stage.querySelector("[data-zoom='expand']") ?? origin)?.focus();
  });
}

document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && isSceneExpanded()) setSceneExpanded(false);
});
window.addEventListener("resize", () => {
  const viewport = document.querySelector(".scene-viewport");
  const layer = viewport?.querySelector(".scene-zoom-layer");
  if (viewport && Number(viewport.dataset.stageAspect) !== currentStageAspect()) { render(); return; }
  if (viewport && layer) applySceneZoom(viewport, layer);
});

// Moves the investigation camera and re-projects every hotspot and model in place, so a drag keeps its pointer.
function setScenePan(viewport, pan) {
  sceneCamera = { room: state.currentRoom, pan: clampPan(viewport._cam.aspect, pan), seeded: true };
  return repositionScene(viewport);
}

function repositionScene(viewport) {
  const prev = viewport._cam;
  const view = currentFoyerView();
  const moves = [];
  for (const node of viewport._sceneNodes || []) {
    const anchor = foyerWorldAnchorForViewPoint(node.obj.x, node.obj.y, prev);
    if (!anchor) return false;   // a hotspot without a known anchor: the caller re-renders the whole scene
    moves.push({ node, anchor });
  }
  for (const { node, anchor } of moves) {
    const q = projectFoyerPoint(anchor, view.aspect, view.pan);
    node.obj.x = q.x;
    node.obj.y = q.y;
    node.g.setAttribute("transform", `translate(${q.x}, ${q.y}) scale(${node.obj.scale})`);
    const hit = viewport._hits.find((h) => h.circle === node.g.querySelector(".hit-region"));
    if (hit) { hit.x = q.x; hit.y = q.y; }
  }
  viewport._cam = { aspect: view.aspect, pan: view.pan };
  viewport.dataset.cameraPan = String(view.pan);
  getFoyerEnvironment()?.setPan?.(view.pan);
  fitHitRegions(viewport);
  return true;
}

function attachCameraPan(stage, viewport) {
  const id = "scene-camera-pan";
  const wrap = document.createElement("div");
  wrap.className = "scene-camera-pan";
  wrap.innerHTML = `
    <label for="${id}">Foyer camera</label>
    <input id="${id}" type="range" min="${-PAN_LIMIT}" max="${PAN_LIMIT}" step="${PAN_STEP}" value="${viewport._cam.pan}" aria-describedby="${id}-note" />
    <span id="${id}-note" class="scene-camera-note">Slide, or drag the scene, to bring the far side of the foyer into view. Every hidden object can be reached this way.</span>
  `;
  const input = wrap.querySelector("input");
  input.addEventListener("input", () => setScenePan(viewport, Number(input.value)));
  input.addEventListener("change", () => {
    render();
    document.getElementById(id)?.focus();
  });
  stage.append(wrap);
}

function attachSceneZoom(viewport, layer) {
  if (sceneZoom.room !== state.currentRoom) sceneZoom = { room: state.currentRoom, scale: 1, x: 0, y: 0 };
  ensureSceneCamera();
  const controls = document.createElement("div");
  controls.className = "scene-zoom-controls";
  controls.innerHTML = `
    <button type="button" data-zoom="in" aria-label="Zoom in on the scene">+</button>
    <button type="button" data-zoom="out" aria-label="Zoom out of the scene">&minus;</button>
    <button type="button" data-zoom="reset" aria-label="Reset scene zoom">Fit</button>
    <button type="button" data-zoom="expand" aria-pressed="false" aria-label="Expand the investigation view">Expand</button>
  `;
  const centre = () => ({ px: viewport.clientWidth / 2, py: viewport.clientHeight / 2 });
  controls.addEventListener("click", (e) => {
    const b = e.target.closest("button[data-zoom]");
    if (!b) return;
    e.stopPropagation();
    const c = centre();
    if (b.dataset.zoom === "in") zoomSceneAt(viewport, layer, c.px, c.py, sceneZoom.scale * 1.5);
    if (b.dataset.zoom === "out") zoomSceneAt(viewport, layer, c.px, c.py, sceneZoom.scale / 1.5);
    if (b.dataset.zoom === "reset") { sceneZoom.scale = 1; sceneZoom.x = 0; sceneZoom.y = 0; applySceneZoom(viewport, layer); }
    if (b.dataset.zoom === "expand") setSceneExpanded(!isSceneExpanded(), b);
  });
  viewport.append(controls);

  // Pointer gestures: two pointers pinch-zoom about their midpoint; one pointer pans when zoomed.
  // A gesture that moves more than 8 px suppresses the click that would otherwise follow it.
  const pointers = new Map();
  let pinchStart = null;
  let panStart = null;
  let camStart = null;
  let suppressClickUntil = 0;
  const local = (e) => { const r = viewport.getBoundingClientRect(); return { px: e.clientX - r.left, py: e.clientY - r.top }; };
  const fromControls = (e) => Boolean(e.target && e.target.closest && e.target.closest(".scene-zoom-controls"));
  viewport.addEventListener("pointerdown", (e) => {
    if (fromControls(e)) return;
    if (e.pointerType === "mouse" && e.button !== 0) return;
    pointers.set(e.pointerId, local(e));
    if (pointers.size === 2) {
      const [a, b] = [...pointers.values()];
      pinchStart = { d: Math.hypot(a.px - b.px, a.py - b.py) || 1, scale: sceneZoom.scale };
      panStart = null;
    } else if (pointers.size === 1 && sceneZoom.scale > 1.001) {
      panStart = { ...local(e), x: sceneZoom.x, y: sceneZoom.y, moved: 0 };
    } else if (pointers.size === 1 && isPortraitAspect(viewport._cam?.aspect)) {
      camStart = { ...local(e), pan: viewport._cam.pan, moved: 0 };
    }
  });
  viewport.addEventListener("pointermove", (e) => {
    if (!pointers.has(e.pointerId)) return;
    pointers.set(e.pointerId, local(e));
    if (pointers.size === 2 && pinchStart) {
      const [a, b] = [...pointers.values()];
      const d = Math.hypot(a.px - b.px, a.py - b.py) || 1;
      const mid = { px: (a.px + b.px) / 2, py: (a.py + b.py) / 2 };
      suppressClickUntil = Date.now() + 400;
      zoomSceneAt(viewport, layer, mid.px, mid.py, pinchStart.scale * (d / pinchStart.d));
    } else if (pointers.size === 1 && camStart) {
      const p = pointers.get(e.pointerId);
      const dx = p.px - camStart.px;
      camStart.moved = Math.max(camStart.moved, Math.hypot(dx, p.py - camStart.py));
      if (camStart.moved > 8) {
        suppressClickUntil = Date.now() + 400;
        // The scene follows the finger: drag right moves the view left. A mirrored scene reverses that.
        const sign = viewport.classList.contains("mirror-mist") ? 1 : -1;
        setScenePan(viewport, camStart.pan + sign * dx * cameraPanPerPixel(viewport._cam.aspect, viewport.clientWidth));
      }
    } else if (pointers.size === 1 && panStart) {
      const p = pointers.get(e.pointerId);
      const dx = p.px - panStart.px;
      const dy = p.py - panStart.py;
      panStart.moved = Math.max(panStart.moved, Math.hypot(dx, dy));
      if (panStart.moved > 8) {
        suppressClickUntil = Date.now() + 400;
        sceneZoom.x = panStart.x + dx;
        sceneZoom.y = panStart.y + dy;
        applySceneZoom(viewport, layer);
      }
    }
  });
  const release = (e) => {
    pointers.delete(e.pointerId);
    if (pointers.size < 2) pinchStart = null;
    if (pointers.size === 0) panStart = null;
    if (pointers.size === 0 && camStart) {
      const movedCamera = camStart.moved > 8;
      camStart = null;
      // Re-render once the drag ends, so the DOM, hit regions and labels are rebuilt from the final view.
      if (movedCamera) render();
    }
  };
  viewport.addEventListener("pointerup", release);
  viewport.addEventListener("pointercancel", release);
  // Swallow the click that ends a pan or pinch, so no hotspot is selected by accident.
  // The zoom controls are never suppressed: a Fit tap right after a pinch must still work.
  viewport.addEventListener("click", (e) => {
    if (fromControls(e)) return;
    if (Date.now() < suppressClickUntil) { e.stopPropagation(); e.preventDefault(); }
  }, true);
  // Double-tap toggles a 2x zoom at the tap point (keyboard users have the buttons).
  // A tap is one finger, down and up within 300 ms, moving less than 10 px, with no second finger
  // during the contact. Lifting the fingers after a pinch or pan is never a tap.
  let lastTap = 0;
  let tapDown = null;
  let multiTouch = false;
  viewport.addEventListener("pointerdown", (e) => {
    if (fromControls(e) || e.pointerType !== "touch") return;
    if (pointers.size >= 2) multiTouch = true;
    if (pointers.size === 1) { multiTouch = false; tapDown = { ...local(e), t: Date.now() }; }
  });
  viewport.addEventListener("pointerup", (e) => {
    if (fromControls(e) || e.pointerType !== "touch") return;
    const down = tapDown;
    tapDown = null;
    // The release handler above has already removed this pointer, so any remaining one is another finger.
    if (!down || multiTouch || pointers.size > 0) { lastTap = 0; return; }
    const p = local(e);
    const clean = Date.now() - down.t < 300 && Math.hypot(p.px - down.px, p.py - down.py) < 10;
    if (!clean) { lastTap = 0; return; }
    const now = Date.now();
    if (now - lastTap < 300) {
      zoomSceneAt(viewport, layer, p.px, p.py, sceneZoom.scale > 1.001 ? 1 : 2);
      lastTap = 0;
    } else lastTap = now;
  });

  applySceneZoom(viewport, layer);
  if (typeof ResizeObserver === "function") {
    if (sceneHitObserver) sceneHitObserver.disconnect();
    sceneHitObserver = new ResizeObserver(() => applySceneZoom(viewport, layer));
    sceneHitObserver.observe(viewport);
  }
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
  const layer = document.createElement("div");
  layer.className = "scene-zoom-layer";
  viewport._hits = [];
  viewport._sceneNodes = [];
  const view = currentFoyerView();
  viewport.style.aspectRatio = String(view.aspect);
  viewport.style.setProperty("--scene-aspect", String(view.aspect));
  viewport.dataset.stageAspect = String(view.aspect);
  viewport.dataset.camera = isPortraitAspect(view.aspect) ? "portrait-pan" : "landscape";
  viewport.dataset.cameraPan = String(view.pan);
  viewport._cam = { aspect: view.aspect, pan: view.pan };

  const pal = sceneCfg.palette;
  // Foyer uses the 3D environment behind the SVG layer when WebGL is available.
  // The SVG keeps the hotspots; the painted backdrop is dropped only in that case.
  const env = state.currentRoom === "foyer" ? getFoyerEnvironment() : null;
  const use3DFoyer = !!env && env.isReady();
  if (use3DFoyer) {
    foyerCanvas.classList.toggle("mirror-mist", Boolean(mod.mirrorMist));
    layer.append(foyerCanvas);
    // Each physical object moves with its interaction region (same anchor point).
    const placements = {};
    for (const o of objs) {
      if (!FOYER_PHYSICAL_OBJECTS.includes(o.id)) continue;
      const anchor = foyerWorldAnchorForViewPoint(o.x, o.y, view);
      if (anchor) placements[o.id] = anchor;
    }
    env.setPlacements(placements);
    env.setPan(view.pan);
    viewport.dataset.objectPlacements = JSON.stringify(placements);
    env.setFound(objs.filter((o) => o.found && FOYER_PHYSICAL_OBJECTS.includes(o.id)).map((o) => o.id));
    env.setLantern(arcade.lanternOn);
    env.render();
  }
  const glbLoading = state.currentRoom === "foyer" && foyerRendererMode === "three-glb" && !use3DFoyer && !foyerFailureReason;
  viewport.dataset.envRenderer = !use3DFoyer
    ? "svg-backdrop"
    : foyerRendererMode === "three-glb" ? "three-glb-foyer" : "webgl-foyer-procedural";
  viewport.dataset.envStatus = state.currentRoom === "foyer" ? foyerEnvStatus : "not-applicable";
  if (foyerFailureReason) viewport.dataset.envFailure = foyerFailureReason;
  if (use3DFoyer && foyerRendererMode === "three-glb" && typeof env.stats === "function") {
    viewport.dataset.glbStats = JSON.stringify(env.stats());
  }
  envTag.textContent = state.currentRoom !== "foyer"
    ? ""
    : use3DFoyer && foyerRendererMode === "three-glb"
      ? "Environment: Blender GLB foyer (Three.js WebGL)"
      : use3DFoyer
        ? foyerRequestedMode === "procedural"
          ? "Environment: procedural 3D foyer (release baseline)"
          : `Environment: PROCEDURAL FALLBACK (${foyerFailureReason})`
        : glbLoading
          ? "Environment: loading Blender GLB foyer..."
          : foyerRendererMode === "svg" && foyerEnvStatus === "disabled-by-url"
            ? "Environment: 2D painted backdrop (svg mode)"
            : `Environment: 2D painted backdrop${foyerEnvStatus === "unavailable" ? " (WebGL unavailable)" : ` (${foyerEnvStatus})`}`;
  const showHint = arcade.hintTargetId && Date.now() < arcade.hintUntil;
  const hintObj = showHint ? objs.find((o) => o.id === arcade.hintTargetId && !o.found) : null;

  const svgNS = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(svgNS, "svg");
  svg.setAttribute("viewBox", `0 0 1000 ${viewBoxHeight(view.aspect)}`);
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

  // In the Blender GLB foyer the physical objects are real models, so their floating glyphs are not drawn.
  // The accessible region (role, label, focus ring, title) stays, at the same anchor as the model.
  const modelsReplaceGlyphs = use3DFoyer && foyerRendererMode === "three-glb";
  // Render clickable hidden objects right inside the SVG artwork
  for (const obj of objs) {
    const modelled = modelsReplaceGlyphs && FOYER_PHYSICAL_OBJECTS.includes(obj.id);
    const g = document.createElementNS(svgNS, "g");
    g.setAttribute("transform", `translate(${obj.x}, ${obj.y}) scale(${obj.scale})`);
    g.setAttribute("class", `hidden-obj${obj.found ? " found-obj" : ""}${obj.locked ? " locked-obj" : ""}${modelled ? " modelled-obj" : ""}`);
    g.dataset.hotspot = obj.id;
    g.setAttribute("role", "button");
    g.setAttribute("tabindex", obj.found ? "-1" : "0");
    g.setAttribute("aria-label", obj.label);
    g.innerHTML = `
      <circle class="hit-region" cx="0" cy="0" r="24" fill="transparent" />
      ${modelled ? "" : `<g class="glyph">${drawObjectGlyph(obj.icon, obj.isStory)}</g>`}
      <g class="found-mark" aria-hidden="true"><circle cx="0" cy="-30" r="7" /><path d="M-3.2 -30 L-0.8 -27.6 L3.4 -32.2" /></g>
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
    viewport._sceneNodes.push({ g, obj });
    viewport._hits.push({ circle: g.querySelector(".hit-region"), x: obj.x, y: obj.y, scale: obj.scale || 1 });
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

  layer.append(svg);
  viewport.append(layer);

  // Interactive cursor lantern mask
  const lantern = document.createElement("div");
  lantern.className = `lantern-mask${arcade.lanternOn ? " on" : ""}`;
  viewport.addEventListener("mousemove", (e) => {
    const rect = layer.getBoundingClientRect();
    const k = sceneZoom.scale || 1;
    lantern.style.setProperty("--mx", `${(e.clientX - rect.left) / k}px`);
    lantern.style.setProperty("--my", `${(e.clientY - rect.top) / k}px`);
  });
  layer.append(lantern);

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

  attachSceneZoom(viewport, layer);
  stage.append(viewport);
  if (isPortraitAspect(view.aspect)) attachCameraPan(stage, viewport);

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
  // A rebuilt stage keeps the expanded state the player chose.
  if (isSceneExpanded()) {
    stage.classList.add("is-expanded");
    const expandBtn = stage.querySelector("[data-zoom='expand']");
    if (expandBtn) { expandBtn.setAttribute("aria-pressed", "true"); expandBtn.textContent = "Collapse"; }
    const exit = document.createElement("button");
    exit.type = "button";
    exit.className = "scene-exit";
    exit.textContent = "Exit expanded view";
    exit.addEventListener("click", () => setSceneExpanded(false));
    stage.prepend(exit);
  }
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

// Newly revealed doors are those that changed state since the last change in door states, not every render.
function currentNewlyRevealed() {
  const live = Object.fromEntries(Object.entries(state.doorStates));
  const key = JSON.stringify(live);
  if (arcade.routeKey !== key) {
    arcade.newlyRevealed = newlyRevealedDoors(arcade.routeLive, live);
    arcade.routeLive = live;
    arcade.routeKey = key;
  }
  return arcade.newlyRevealed ?? new Set();
}

function renderRouteStrip() {
  const strip = document.createElement("ol");
  strip.className = "route-strip";
  strip.setAttribute("aria-label", "House route");
  const steps = describeRoute({ currentRoom: state.currentRoom, doorStates: state.doorStates, newlyRevealed: currentNewlyRevealed() }, graph, ROOM_ORDER);
  for (const step of steps) {
    const li = document.createElement("li");
    li.className = `route-step route-step--${step.state}${step.newlyRevealed ? " route-step--new" : ""}`;
    li.dataset.room = step.room;
    li.dataset.state = step.state;
    if (step.state === "current") li.setAttribute("aria-current", "step");
    const name = document.createElement("strong");
    name.textContent = roomContent(step.room).title;
    const note = document.createElement("span");
    note.className = "route-note";
    note.textContent = step.newlyRevealed ? `${step.label} · newly revealed` : step.label;
    li.append(name, note);
    strip.append(li);
  }
  return strip;
}

function renderDoors() {
  const box = document.createElement("section");
  box.className = "panel-box route-panel";
  box.innerHTML = "<h3>Investigation Route</h3>";
  box.append(renderRouteStrip());
  const grid = document.createElement("div");
  grid.className = "door-grid";

  const doors = Object.values(graph.doors).filter((d) => d.from === state.currentRoom);
  for (const door of doors) {
    const doorState = state.doorStates[door.id];
    const card = document.createElement("article");
    card.className = `door-card door-card--${doorState}${currentNewlyRevealed().has(door.id) ? " door-card--new" : ""}`;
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
  inv.innerHTML = `<h3>Evidence &amp; Keys Satchel (${state.inventory.length})</h3>`;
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
      if (s === arcade.lastFoundClue) li.className = "just-added";
      ol.append(li);
    }
    journal.append(ol);
  }

  // Discovery checklist for this room: every clue and bonus object, found or not, from live state.
  const checklist = document.createElement("section");
  checklist.className = "panel-box checklist-box";
  checklist.dataset.testid = "discovery-checklist";
  const cfg = ROOM_SCENES[state.currentRoom];
  const labelOf = (id) => {
    const story = cfg?.storyPositions?.[id]?.label;
    const bonus = (cfg?.bonusItems || []).find((b) => b.id === id)?.label;
    return story || bonus || id.replace(/^foyer-/, "").replaceAll("-", " ").replace(/\b\w/g, (c) => c.toUpperCase());
  };
  const clueIds = Object.keys(cfg?.storyPositions || {});
  const bonusIds = (cfg?.bonusItems || []).map((b) => b.id);
  const foundBonusHere = arcade.foundBonus[state.currentRoom] || [];
  const doneCount = clueIds.filter((id) => state.discoveredSecrets.includes(id)).length + bonusIds.filter((id) => foundBonusHere.includes(id)).length;
  checklist.innerHTML = `<h3>Discovery Checklist (${doneCount} / ${clueIds.length + bonusIds.length})</h3>`;
  const list = document.createElement("ul");
  list.className = "checklist";
  const row = (id, found, kind) => {
    const li = document.createElement("li");
    li.className = found ? "check-done" : "check-open";
    li.innerHTML = `<span class="check-mark" aria-hidden="true">${found ? "&#10003;" : "&#9675;"}</span><span>${labelOf(id)}</span><span class="check-kind">${kind}</span>`;
    li.setAttribute("aria-label", `${labelOf(id)}, ${kind}, ${found ? "found" : "not yet found"}`);
    return li;
  };
  for (const id of clueIds) list.append(row(id, state.discoveredSecrets.includes(id), "clue"));
  for (const id of bonusIds) list.append(row(id, foundBonusHere.includes(id), "object"));
  if (!clueIds.length && !bonusIds.length) {
    list.innerHTML = `<li class="check-open">No discoveries in this room.</li>`;
  }
  checklist.append(list);

  rightCol.append(inv, journal, checklist);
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
  setTimeout(() => updateHud(), 5600);
  playTone(740, 0.18, "sine", 1.35);
  setStatus(`Magnifier lock: Look inside the pulsing golden ring for "${target.label}"!`);
  render();
});

function startFreshRun(statusMessage) {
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
  arcade.routeKey = null;
  arcade.routeLive = null;
  arcade.newlyRevealed = new Set();
  arcade.selectedRelic = null;
  arcade.relicSignature = null;
  render();
  setStatus(statusMessage);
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

const SAVE_MESSAGES = {
  verified: "Investigation saved and verified in this browser.",
  storage_denied: "Save failed: browser storage is blocked here. Your progress continues, but it is not saved.",
  quota_exceeded: "Save failed: browser storage is full. Your progress continues, but it is not saved.",
  verify_failed: "Save failed: the browser did not keep the record. The previous save, if any, was kept.",
  interrupted: "Save interrupted before it was verified. The previous save, if any, was kept.",
  rollback_unverified: "Save failed and the previous save could not be re-verified. Storage may hold an unverified record; use Save again.",
};
const LOAD_MESSAGES = {
  missing: "No saved investigation found in this browser.",
  storage_denied: "Load failed: browser storage is blocked here. Your current investigation is unchanged.",
  malformed_json: "Saved record is damaged (not valid data) and was not loaded. Your current investigation is unchanged.",
  unsupported_version: "Saved record uses an unsupported save version and was not loaded. Your current investigation is unchanged.",
  invalid_schema: "Saved record failed validation and was not loaded. Your current investigation is unchanged.",
  restore_failed: "Saved record could not be restored and was not loaded. Your current investigation is unchanged.",
  loaded: "Saved investigation restored.",
  recovered_from_backup: "The saved record was damaged. The previous verified save was restored from the backup slot. The damaged record stays in place until your next save.",
};

// Save writes through a verified staging path; load classifies the failure and keeps the live investigation on any error.
document.querySelector("#save").addEventListener("click", () => {
  const result = writeSaveVerified(localStorage, saveKey, serializeSave(state), graph);
  const key = result.outcome === "verify_failed" && result.previousRestored === false ? "rollback_unverified" : result.outcome;
  setStatus(SAVE_MESSAGES[key] ?? SAVE_MESSAGES.verify_failed);
});

document.querySelector("#load").addEventListener("click", () => {
  const result = readSaveWithBackup(localStorage, saveKey, graph);
  if (result.outcome !== LOAD_OUTCOMES.LOADED) {
    setStatus(LOAD_MESSAGES[result.outcome] ?? LOAD_MESSAGES.restore_failed);
    return;
  }
  const previous = { state, newGamePlus: arcade.newGamePlus, seed: arcade.seed, timeLeft: arcade.timeLeft, timeExpired: arcade.timeExpired };
  try {
    state = result.state;
    arcade.newGamePlus = Boolean(state.newGamePlus);
    if (state.seed) arcade.seed = state.seed;
    arcade.timeLeft = activeStageSeconds();
    arcade.timeExpired = false;
    render();
    setStatus(result.source === "backup" ? LOAD_MESSAGES.recovered_from_backup : LOAD_MESSAGES.loaded);
  } catch {
    Object.assign(arcade, { newGamePlus: previous.newGamePlus, seed: previous.seed, timeLeft: previous.timeLeft, timeExpired: previous.timeExpired });
    state = previous.state;
    setStatus(LOAD_MESSAGES.restore_failed);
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
