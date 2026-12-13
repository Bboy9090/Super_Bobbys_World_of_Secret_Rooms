import { BASE_CAMERA, LANDSCAPE_ASPECT, investigationView, projectToViewBox, viewProjection } from "./investigationCamera.mjs";
// Procedural 3D foyer environment (WebGL 1, zero dependencies, offline).
//
// Architecture is one static mesh. Each physical hidden object is its own mesh,
// drawn at its anchor, so New Game+ can move an object together with its
// interaction region. The "wall seam" is architecture and is pinned (never moved).
//
// Honest scope:
//  - Materials are per-vertex colour plus procedural shader patterns (wood grain,
//    fabric weave, stone mottling, metal/glass environment highlight). These are
//    NOT texture maps and NOT physically based shading. No real shadows,
//    reflections, ray tracing or volumetric lighting are implemented.
//  - Physical objects are enlarged (OBJECT_SCALE) so they read at the fixed camera.
//  - Hotspot regions are SVG overlays projected from these anchors. No raycasting.

export const FOYER_CAMERA = BASE_CAMERA;
const LANDSCAPE_VIEW = investigationView(LANDSCAPE_ASPECT, 0);

export const OBJECT_SCALE = 1.8;

export const FOYER_KEY_LIGHT = Object.freeze({ position: [0, 3.2, 0.2], color: [1.0, 0.74, 0.42], power: 1.35 });
export const FOYER_FILL_LIGHT = Object.freeze({ position: [-3.4, 3.0, 2.2], color: [0.5, 0.66, 1.0], power: 0.75 });

// Material kinds select procedural shader patterns.
const K = Object.freeze({ plain: 0, wood: 1, metal: 2, fabric: 3, stone: 4, glass: 5 });

// Reusable material definitions. c = base colour, e = emissive, s = specular, sh = shininess.
export const MATERIALS = Object.freeze({
  walnut: { c: [0.32, 0.20, 0.12], e: 0, s: 0.3, sh: 28, k: K.wood },
  oak: { c: [0.42, 0.28, 0.16], e: 0, s: 0.35, sh: 32, k: K.wood },
  floor: { c: [0.36, 0.24, 0.14], e: 0, s: 0.4, sh: 40, k: K.wood },
  floorDark: { c: [0.26, 0.17, 0.10], e: 0, s: 0.35, sh: 40, k: K.wood },
  wainscot: { c: [0.30, 0.20, 0.14], e: 0, s: 0.25, sh: 20, k: K.wood },
  brass: { c: [0.90, 0.68, 0.30], e: 0, s: 1.1, sh: 60, k: K.metal },
  brassDull: { c: [0.62, 0.46, 0.22], e: 0, s: 0.7, sh: 40, k: K.metal },
  iron: { c: [0.22, 0.22, 0.25], e: 0, s: 0.8, sh: 40, k: K.metal },
  stone: { c: [0.46, 0.43, 0.45], e: 0, s: 0.12, sh: 8, k: K.stone },
  plaster: { c: [0.24, 0.20, 0.28], e: 0, s: 0.08, sh: 6, k: K.stone },
  fabricRed: { c: [0.46, 0.13, 0.17], e: 0, s: 0.08, sh: 6, k: K.fabric },
  fabricGold: { c: [0.84, 0.64, 0.30], e: 0, s: 0.2, sh: 12, k: K.fabric },
  canvas: { c: [0.16, 0.11, 0.22], e: 0, s: 0.05, sh: 4, k: K.fabric },
  glass: { c: [0.82, 0.92, 1.0], e: 0.12, s: 1.2, sh: 90, k: K.glass },
  candleWax: { c: [0.95, 0.90, 0.78], e: 0, s: 0.15, sh: 10, k: K.plain },
  flame: { c: [1.0, 0.85, 0.5], e: 1.0, s: 0, sh: 1, k: K.plain },
  waxRed: { c: [0.60, 0.07, 0.06], e: 0, s: 0.45, sh: 30, k: K.plain },
  paper: { c: [0.86, 0.80, 0.62], e: 0, s: 0.05, sh: 4, k: K.plain },
  needleRed: { c: [0.85, 0.12, 0.10], e: 0, s: 0.4, sh: 20, k: K.metal },
  recess: { c: [0.03, 0.025, 0.05], e: 0, s: 0, sh: 1, k: K.plain },
  seam: { c: [0.04, 0.03, 0.03], e: 0, s: 0, sh: 1, k: K.plain },
});

// Anchor points in world space. `wall-seam` is pinned architecture.
export const FOYER_ANCHORS = Object.freeze({
  'wall-seam': [-3.99, 1.25, -3.7],
  // Moved from x -3.35: the watch now lies clear of the candle and the lamp base.
  'console-top': [-3.25, 0.86, -4.45],
  'rug-center': [0.5, 0.04, 0.4],
  'rug-corner': [-0.9, 0.04, 1.0],
  // Moved from z -2.4 (outside the frame at 16:9 once the portrait left the wall): left wall above the console.
  // Moved from z -4.3: the grandfather clock occluded the monocle there. At z -2.9 it is in front of the clock
  // plane and inside the 2:1 frame. This is the west wall; the name is kept for the canonical anchor table.
  'portrait-ledge': [-3.95, 1.75, -2.9],
  'coat-hook-lantern': [-2.52, 1.72, -2.6],
  'door-head': [0.0, 2.45, -4.78],
  // Moved from (-1.5, 2.9, -4.97): that point projects behind the arch and chandelier, and at z -4.85..-4.97
  // the wall surface hides any object (verified by render: visible at z -4.5, hidden at -4.85). (-2.8, 2.9, -4.5)
  // is clear dark plaster above the portrait.
  'back-wall-plaster': [-2.8, 2.9, -4.5],
  'baluster-stair': [2.36, 1.2, -0.42],
});

// Names that take part in New Game+ permutation (wall-seam is pinned).
export const FOYER_PERMUTABLE_ANCHORS = Object.freeze([
  'console-top', 'rug-center', 'rug-corner', 'portrait-ledge',
  'coat-hook-lantern', 'door-head', 'back-wall-plaster', 'baluster-stair',
]);

// Canonical foyer hotspot identifiers -> anchor name. Identifiers are unchanged.
export const FOYER_HOTSPOT_ANCHORS = Object.freeze({
  'foyer-wall-seam': 'wall-seam',
  'foyer-pocket-watch': 'console-top',
  'foyer-wax-seal': 'rug-center',
  'foyer-silver-compass': 'rug-corner',
  'foyer-velvet-glove': 'portrait-ledge',
  'foyer-oil-lantern': 'coat-hook-lantern',
  'brass-key': 'back-wall-plaster',
  'foyer-door-plaque': 'door-head',
});

// Physical object meshes (ids the 3D scene draws). Wall seam is architecture.
export const FOYER_PHYSICAL_OBJECTS = Object.freeze([
  'foyer-pocket-watch', 'foyer-wax-seal', 'foyer-silver-compass', 'foyer-velvet-glove', 'foyer-oil-lantern',
]);

// ---- math (shared with the Three.js renderer; see investigationCamera.mjs) ----

/** Projects a world point into the SVG viewBox for a stage of this aspect and pan (pure math, no GL). */
export function projectFoyerPoint(p, aspect = LANDSCAPE_ASPECT, pan = 0) {
  return projectToViewBox(p, investigationView(aspect, pan));
}

/**
 * Hotspot id -> viewBox point (all canonical foyer hotspots), the permutable pool
 * as named viewBox points, and the pinned wall-seam point.
 */
export function foyerViewBoxAnchors(view = LANDSCAPE_VIEW) {
  const byName = {};
  for (const [name, p] of Object.entries(FOYER_ANCHORS)) byName[name] = projectFoyerPoint(p, view.aspect, view.pan);
  const byHotspot = {};
  for (const [hotspotId, name] of Object.entries(FOYER_HOTSPOT_ANCHORS)) byHotspot[hotspotId] = byName[name];
  const pool = FOYER_PERMUTABLE_ANCHORS.map((name) => ({ name, ...byName[name] }));
  return { byHotspot, pool, pinned: { 'foyer-wall-seam': byName['wall-seam'] } };
}

/** World point for the permutable anchor nearest to a viewBox point (or null). */
export function foyerWorldAnchorForViewPoint(x, y, view = LANDSCAPE_VIEW) {
  let best = null;
  let bestD = Infinity;
  for (const name of Object.keys(FOYER_ANCHORS)) {
    const v = projectFoyerPoint(FOYER_ANCHORS[name], view.aspect, view.pan);
    const d = Math.hypot(v.x - x, v.y - y);
    if (d < bestD) { bestD = d; best = name; }
  }
  return bestD < 0.5 ? FOYER_ANCHORS[best] : null;
}

// ---- geometry -------------------------------------------------------------

function makeBuilder() {
  const pos = [];
  const nor = [];
  const col = [];
  const mat = [];
  const idx = [];
  let boxes = 0;
  let cylinders = 0;

  const quad = (p0, p1, p2, p3, n, m) => {
    const b = pos.length / 3;
    for (const p of [p0, p1, p2, p3]) pos.push(p[0], p[1], p[2]);
    for (let i = 0; i < 4; i += 1) {
      nor.push(n[0], n[1], n[2]);
      col.push(m.c[0], m.c[1], m.c[2]);
      mat.push(m.e, m.s, m.sh, m.k);
    }
    idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
  };
  const tri = (p0, p1, p2, n, m) => quad(p0, p1, p2, p2, n, m);
  const box = (x0, x1, y0, y1, z0, z1, m) => {
    boxes += 1;
    quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], m);
    quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], m);
    quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], m);
    quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], m);
    quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0], [0, 1, 0], m);
    quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0], m);
  };
  // Vertical faceted cylinder (axis y).
  const cylinder = (cx, cz, r, y0, y1, sides, m, caps = true) => {
    cylinders += 1;
    const pts = [];
    for (let i = 0; i < sides; i += 1) {
      const a = (Math.PI * 2 * i) / sides;
      pts.push([cx + Math.cos(a) * r, cz + Math.sin(a) * r]);
    }
    for (let i = 0; i < sides; i += 1) {
      const a0 = pts[i];
      const a1 = pts[(i + 1) % sides];
      const ang = (Math.PI * 2 * (i + 0.5)) / sides;
      quad([a0[0], y0, a0[1]], [a1[0], y0, a1[1]], [a1[0], y1, a1[1]], [a0[0], y1, a0[1]], [Math.cos(ang), 0, Math.sin(ang)], m);
      if (caps) {
        tri([cx, y1, cz], [a0[0], y1, a0[1]], [a1[0], y1, a1[1]], [0, 1, 0], m);
        tri([cx, y0, cz], [a1[0], y0, a1[1]], [a0[0], y0, a0[1]], [0, -1, 0], m);
      }
    }
  };
  // Disc facing +x (used for vertical lenses). Centre (x, y, z) in the YZ plane.
  const discX = (x, cy, cz, r, sides, m) => {
    const c = [x, cy, cz];
    for (let i = 0; i < sides; i += 1) {
      const a0 = (Math.PI * 2 * i) / sides;
      const a1 = (Math.PI * 2 * (i + 1)) / sides;
      tri(c, [x, cy + Math.cos(a0) * r, cz + Math.sin(a0) * r], [x, cy + Math.cos(a1) * r, cz + Math.sin(a1) * r], [1, 0, 0], m);
    }
  };
  // Disc facing +y (horizontal, lying on a surface).
  const discY = (cx, y, cz, r, sides, m) => {
    for (let i = 0; i < sides; i += 1) {
      const a0 = (Math.PI * 2 * i) / sides;
      const a1 = (Math.PI * 2 * (i + 1)) / sides;
      tri([cx, y, cz], [cx + Math.cos(a0) * r, y, cz + Math.sin(a0) * r], [cx + Math.cos(a1) * r, y, cz + Math.sin(a1) * r], [0, 1, 0], m);
    }
  };
  const finish = (scale = 1) => {
    const positions = new Float32Array(pos.length);
    for (let i = 0; i < pos.length; i += 1) positions[i] = pos[i] * scale;
    return {
      positions,
      normals: new Float32Array(nor),
      colors: new Float32Array(col),
      materials: new Float32Array(mat),
      indices: new Uint16Array(idx),
      stats: { boxes, cylinders, vertices: pos.length / 3, triangles: idx.length / 3 },
    };
  };
  return { box, cylinder, discX, discY, quad, tri, finish };
}

export function buildArchitecture() {
  const b = makeBuilder();
  const { box, cylinder } = b;
  const M = MATERIALS;
  const ROOM = { x0: -4, x1: 4, z0: -5, z1: 4.5, h: 4.2 };

  box(ROOM.x0, ROOM.x1, -0.1, 0, ROOM.z0, ROOM.z1, M.floor);
  for (let i = 0; i < 9; i += 1) {
    const z = -4.6 + i * 1.1;
    box(ROOM.x0, ROOM.x1, 0, 0.005, z, z + 0.04, M.floorDark);
  }
  for (let i = 0; i < 8; i += 1) {
    const x = -3.5 + i;
    box(x, x + 0.03, 0, 0.004, ROOM.z0, ROOM.z1, M.floorDark);
  }

  box(ROOM.x0, ROOM.x1, ROOM.h, ROOM.h + 0.15, ROOM.z0, ROOM.z1, M.plaster);
  box(-4.15, -4.0, 0, ROOM.h, ROOM.z0, ROOM.z1, M.plaster);
  box(4.0, 4.15, 0, ROOM.h, ROOM.z0, ROOM.z1, M.plaster);
  box(-4.0, -1.1, 0, ROOM.h, ROOM.z0, -4.7, M.plaster);
  box(1.1, 4.0, 0, ROOM.h, ROOM.z0, -4.7, M.plaster);
  box(-1.1, 1.1, 3.7, ROOM.h, ROOM.z0, -4.7, M.plaster);

  // Wainscot with raised panels on side walls.
  box(-4.05, -4.0, 0, 1.0, ROOM.z0, ROOM.z1, M.wainscot);
  box(4.0, 4.05, 0, 1.0, ROOM.z0, ROOM.z1, M.wainscot);
  for (let i = 0; i < 4; i += 1) {
    const z = -3.8 + i * 1.6;
    box(-4.07, -4.05, 0.18, 0.82, z, z + 1.2, M.wainscot);
    box(4.05, 4.07, 0.18, 0.82, z, z + 1.2, M.wainscot);
  }
  box(-4.0, -1.1, 0, 1.0, -4.72, -4.7, M.wainscot);
  box(1.1, 4.0, 0, 1.0, -4.72, -4.7, M.wainscot);
  box(-4.12, -4.0, 0, 0.14, ROOM.z0, ROOM.z1, M.brassDull);
  box(4.0, 4.12, 0, 0.14, ROOM.z0, ROOM.z1, M.brassDull);
  box(-4.0, -1.1, 0, 0.14, -4.78, -4.7, M.brassDull);
  box(1.1, 4.0, 0, 0.14, -4.78, -4.7, M.brassDull);

  // Crown moulding and cornice.
  box(-4.16, -4.0, 3.95, 4.2, ROOM.z0, ROOM.z1, M.stone);
  box(4.0, 4.16, 3.95, 4.2, ROOM.z0, ROOM.z1, M.stone);
  box(-4.2, -4.0, 3.82, 3.95, ROOM.z0, ROOM.z1, M.brassDull);
  box(4.0, 4.2, 3.82, 3.95, ROOM.z0, ROOM.z1, M.brassDull);

  // Pinned architectural wall seam (hairline panel outline on the west wall).
  box(-4.004, -4.0, 0.9, 1.9, -3.72, -3.68, M.seam);
  box(-4.004, -4.0, 1.88, 1.92, -3.9, -3.5, M.seam);

  // Fluted columns with plinth, capital and brass collar.
  for (const cx of [-1.3, 1.3]) {
    box(cx - 0.2, cx + 0.2, 0, 0.2, -4.85, -4.45, M.stone);
    cylinder(cx, -4.65, 0.16, 0.2, 3.7, 12, M.stone);
    box(cx - 0.22, cx + 0.22, 3.7, 3.82, -4.87, -4.43, M.stone);
    cylinder(cx, -4.65, 0.09, 3.82, 3.9, 10, M.brassDull);
  }

  // Archway: recess, voussoirs, brass band.
  box(-1.1, 1.1, 0, 3.7, -5.3, -5.0, M.recess);
  const springY = 2.6;
  const r = 1.1;
  for (let i = 0; i <= 12; i += 1) {
    const a = (Math.PI * i) / 12;
    const cx = Math.cos(a) * (r + 0.11);
    const cy = springY + Math.sin(a) * (r + 0.11);
    box(cx - 0.16, cx + 0.16, cy - 0.16, cy + 0.16, -4.78, -4.5, M.stone);
    box(cx - 0.2, cx + 0.2, cy - 0.2, cy + 0.2, -4.5, -4.47, M.brassDull);
  }
  box(-1.3, -1.1, 0, springY, -4.78, -4.5, M.stone);
  box(1.1, 1.3, 0, springY, -4.78, -4.5, M.stone);

  // Double doors: frame, two moulded panels per leaf, turned handles.
  for (const side of [-1, 1]) {
    const x0 = side < 0 ? -1.1 : 0.01;
    const x1 = side < 0 ? -0.01 : 1.1;
    box(x0, x1, 0, 2.6, -4.9, -4.84, M.walnut);
    for (const [py0, py1] of [[0.15, 1.2], [1.35, 2.4]]) {
      box(x0 + 0.1, x1 - 0.1, py0, py1, -4.84, -4.82, M.walnut);
      box(x0 + 0.16, x1 - 0.16, py0 + 0.06, py1 - 0.06, -4.82, -4.8, M.oak);
    }
    const hx = side < 0 ? x1 - 0.08 : x0 + 0.08;
    cylinder(hx, -4.76, 0.035, 0.98, 1.12, 10, M.brass);
    box(hx - 0.01, hx + 0.01, 1.0, 1.1, -4.79, -4.72, M.brass);
  }

  // Chandelier: stem, crown, arms, glass shades and flames.
  cylinder(0, 0.2, 0.035, 3.3, 4.2, 10, M.brass);
  cylinder(0, 0.2, 0.5, 3.28, 3.36, 20, M.brass);
  for (let i = 0; i < 8; i += 1) {
    const a = (Math.PI * 2 * i) / 8;
    const x = Math.cos(a) * 0.5;
    const z = 0.2 + Math.sin(a) * 0.5;
    box(Math.min(0, x), Math.max(0, x), 3.33, 3.36, Math.min(0.2, z), Math.max(0.2, z), M.brass);
    cylinder(x, z, 0.06, 3.36, 3.5, 10, M.candleWax);
    cylinder(x, z, 0.07, 3.5, 3.66, 10, M.glass, false);
    cylinder(x, z, 0.03, 3.5, 3.6, 8, M.flame, false);
  }

  // Grand staircase: stringers, oak treads, turned balusters, rail.
  const STEPS = 9;
  for (let i = 0; i < STEPS; i += 1) {
    const top = 0.2 * (i + 1);
    const zf = 1.2 - i * 0.36;
    box(2.4, 3.9, 0, top, zf - 0.36, zf, M.oak);
    box(2.4, 3.9, top - 0.02, top + 0.02, zf - 0.36, zf + 0.02, M.walnut);
    const bx = 2.36;
    cylinder(bx, zf - 0.18, 0.045, top, top + 0.42, 10, M.walnut);
    cylinder(bx, zf - 0.18, 0.06, top + 0.2, top + 0.24, 10, M.brass, false);
    box(bx - 0.04, bx + 0.04, top + 0.4, top + 0.46, zf - 0.22, zf - 0.14, M.walnut);
  }
  cylinder(2.36, 1.2 - 0.18, 0.08, 0, 1.1, 12, M.walnut);
  for (let i = 0; i < STEPS - 1; i += 1) {
    const top = 0.2 * (i + 1);
    const zf = 1.2 - i * 0.36;
    box(2.34, 2.42, top + 0.44, top + 0.52, zf - 0.36, zf - 0.27, M.walnut);
  }

  // Console table, drawer, brass lamp with glass shade.
  box(-3.6, -2.2, 0.78, 0.86, -4.7, -4.2, M.walnut);
  box(-3.6, -2.2, 0.66, 0.74, -4.66, -4.24, M.walnut);
  box(-3.2, -2.6, 0.58, 0.66, -4.64, -4.26, M.brass);
  for (const x of [-3.5, -2.3]) cylinder(x, -4.45, 0.05, 0, 0.78, 10, M.walnut);
  cylinder(-2.9, -4.45, 0.04, 0.86, 1.0, 12, M.brass);
  cylinder(-2.9, -4.45, 0.12, 1.0, 1.02, 14, M.brass);
  cylinder(-2.9, -4.45, 0.13, 1.02, 1.3, 14, M.glass, false);

  // Grandfather clock.
  box(-3.7, -3.1, 0, 0.1, 1.55, 2.25, M.walnut);
  box(-3.66, -3.14, 0.1, 2.0, 1.6, 2.2, M.walnut);
  box(-3.75, -3.05, 2.0, 2.5, 1.55, 2.25, M.walnut);
  cylinder(-3.46, 1.58, 0.1, 2.5, 2.6, 10, M.brass);
  cylinder(-3.4, 1.7, 0.16, 1.45, 1.6, 14, M.brass);
  box(-3.5, -3.3, 1.6, 1.9, 1.58, 1.6, M.brass);

  // Coat rack: iron base, fluted post, hooks.
  cylinder(-2.7, -2.75, 0.2, 0, 0.05, 14, M.iron);
  cylinder(-2.7, -2.75, 0.03, 0.05, 2.0, 10, M.walnut);
  for (let i = 0; i < 3; i += 1) {
    const a = -Math.PI / 3 + i * (Math.PI / 3);
    cylinder(-2.7 + Math.cos(a) * 0.14, -2.75 + Math.sin(a) * 0.14, 0.02, 1.84, 1.9, 6, M.brass, false);
  }

  // Framed portrait: gilded frame, moulding, dark canvas.
  box(-4.0, -3.94, 1.5, 2.6, -3.2, -2.0, M.brass);
  box(-3.94, -3.93, 1.56, 2.54, -3.14, -2.06, M.walnut);
  box(-3.93, -3.92, 1.62, 2.48, -3.1, -2.1, M.canvas);

  // Rug with gold border and fringe.
  box(-1.3, 1.3, 0, 0.02, -0.6, 1.4, M.fabricRed);
  box(-1.3, 1.3, 0.02, 0.03, 1.32, 1.4, M.fabricGold);
  box(-1.3, 1.3, 0.02, 0.03, -0.6, -0.52, M.fabricGold);
  box(-1.3, -1.22, 0.02, 0.03, -0.6, 1.4, M.fabricGold);
  box(1.22, 1.3, 0.02, 0.03, -0.6, 1.4, M.fabricGold);
  for (let i = 0; i < 12; i += 1) {
    const x = -1.25 + i * 0.22;
    box(x, x + 0.03, 0, 0.01, 1.4, 1.46, M.fabricGold);
    box(x, x + 0.03, 0, 0.01, -0.66, -0.6, M.fabricGold);
  }

  return b.finish(1);
}

/** Geometry for one physical object, in its own frame centred on its anchor. */
export function buildObjectMesh(id) {
  const b = makeBuilder();
  const M = MATERIALS;
  switch (id) {
    case 'foyer-pocket-watch': {
      // Open-faced pocket watch lying on the console: case, bezel, dial, bow, chain.
      b.cylinder(0, 0, 0.075, 0, 0.016, 24, M.brass);
      b.cylinder(0, 0, 0.078, 0.012, 0.02, 24, M.brassDull, false);
      b.cylinder(0, 0, 0.06, 0.016, 0.0175, 20, M.paper, false);
      for (let i = 0; i < 12; i += 1) {
        const a = (Math.PI * 2 * i) / 12;
        b.box(Math.cos(a) * 0.05 - 0.002, Math.cos(a) * 0.05 + 0.002, 0.0175, 0.019, Math.sin(a) * 0.05 - 0.002, Math.sin(a) * 0.05 + 0.002, M.walnut);
      }
      b.box(-0.002, 0.002, 0.0175, 0.02, -0.02, 0.035, M.iron);
      for (let i = 0; i < 8; i += 1) {
        const a = (Math.PI * 2 * i) / 8;
        b.cylinder(Math.cos(a) * 0.012, -0.09 + Math.sin(a) * 0.012, 0.0035, 0.008, 0.012, 6, M.brass, false);
      }
      for (let i = 0; i < 10; i += 1) {
        const t = i / 9;
        b.cylinder(0.02 + t * 0.09, -0.0 + Math.sin(t * Math.PI) * 0.0, 0.0038, 0.0, 0.004, 6, M.brass, false);
      }
      break;
    }
    case 'foyer-wax-seal': {
      // Wax pool on the rug, a sealing disc with a rim of irregular bumps and an embossed star.
      b.cylinder(0, 0, 0.09, 0, 0.004, 28, M.waxRed);
      b.cylinder(0, 0, 0.068, 0.004, 0.014, 28, M.waxRed);
      for (let i = 0; i < 14; i += 1) {
        const a = (Math.PI * 2 * i) / 14;
        const rr = 0.07 + (i % 2 === 0 ? 0.004 : 0);
        b.cylinder(Math.cos(a) * rr, Math.sin(a) * rr, 0.006, 0.012, 0.018, 6, M.waxRed, false);
      }
      for (let i = 0; i < 5; i += 1) {
        const a = Math.PI / 2 + (Math.PI * 2 * i) / 5;
        const a2 = Math.PI / 2 + (Math.PI * 2 * ((i + 2) % 5)) / 5;
        const x0 = Math.cos(a) * 0.04; const z0 = Math.sin(a) * 0.04;
        const x1 = Math.cos(a2) * 0.04; const z1 = Math.sin(a2) * 0.04;
        b.box(Math.min(x0, x1) - 0.003, Math.max(x0, x1) + 0.003, 0.014, 0.0155, Math.min(z0, z1) - 0.003, Math.max(z0, z1) + 0.003, M.recess);
      }
      break;
    }
    case 'foyer-silver-compass': {
      // Antique pocket compass: brass case, glass lid, paper dial, red-tipped needle, bail.
      b.cylinder(0, 0, 0.07, 0, 0.018, 28, M.brass);
      b.cylinder(0, 0, 0.064, 0.018, 0.02, 28, M.glass, false);
      b.cylinder(0, 0, 0.058, 0.0175, 0.0185, 26, M.paper, false);
      for (let i = 0; i < 16; i += 1) {
        const a = (Math.PI * 2 * i) / 16;
        b.box(Math.cos(a) * 0.052 - 0.001, Math.cos(a) * 0.052 + 0.001, 0.0185, 0.0195, Math.sin(a) * 0.052 - 0.001, Math.sin(a) * 0.052 + 0.001, M.recess);
      }
      b.box(-0.0025, 0.0025, 0.0185, 0.0205, -0.05, 0.05, M.iron);
      b.box(-0.0025, 0.0025, 0.0185, 0.0205, 0.0, 0.05, M.needleRed);
      for (let i = 0; i < 10; i += 1) {
        const a = Math.PI + (Math.PI * i) / 9;
        b.cylinder(Math.cos(a) * 0.012, -0.08 + Math.sin(a) * 0.012, 0.004, 0.012, 0.02, 6, M.brass, false);
      }
      break;
    }
    case 'foyer-velvet-glove': {
      // Monocle: glass lens in a metal rim, hanging from a fine chain (origin = lens centre).
      b.discX(0, 0, 0, 0.05, 28, M.glass);
      for (let i = 0; i < 28; i += 1) {
        const a = (Math.PI * 2 * i) / 28;
        b.box(-0.004, 0.004, Math.cos(a) * 0.052 - 0.004, Math.cos(a) * 0.052 + 0.004, Math.sin(a) * 0.052 - 0.004, Math.sin(a) * 0.052 + 0.004, M.brass);
      }
      b.box(-0.003, 0.003, 0.05, 0.085, -0.003, 0.003, M.brass);
      for (let i = 0; i < 9; i += 1) {
        const t = i / 8;
        b.box(-0.003, 0.003, 0.085 + t * 0.12, 0.088 + t * 0.12, -0.003 + (t * 0.0), 0.003, M.brassDull);
      }
      b.box(-0.005, 0.005, 0.02, 0.03, -0.012, 0.012, M.brassDull);
      break;
    }
    case 'foyer-oil-lantern': {
      // Miniature hanging lantern: ring, cap, four brass posts, glass panes, base, flame (origin = body centre).
      for (let i = 0; i < 8; i += 1) {
        const a = (Math.PI * 2 * i) / 8;
        b.box(Math.cos(a) * 0.02 - 0.003, Math.cos(a) * 0.02 + 0.003, 0.12 + Math.sin(a) * 0.02 - 0.003, 0.12 + Math.sin(a) * 0.02 + 0.003, -0.003, 0.003, M.brass);
      }
      b.box(-0.01, 0.01, 0.1, 0.12, -0.01, 0.01, M.brass);
      b.cylinder(0, 0, 0.042, 0.075, 0.09, 4, M.brassDull);
      for (const [x, z] of [[-0.03, -0.03], [0.03, -0.03], [-0.03, 0.03], [0.03, 0.03]]) {
        b.box(x - 0.004, x + 0.004, -0.07, 0.075, z - 0.004, z + 0.004, M.brass);
      }
      b.box(-0.03, 0.03, -0.075, -0.065, -0.03, 0.03, M.brass);
      b.box(-0.03, 0.03, 0.075, 0.085, -0.03, 0.03, M.brass);
      b.box(-0.026, 0.026, -0.065, 0.075, -0.026, 0.026, M.glass);
      b.cylinder(0, 0, 0.012, -0.05, 0.0, 8, M.flame, false);
      b.cylinder(0, 0, 0.034, -0.075, -0.07, 4, M.brassDull);
      break;
    }
    default:
      throw new Error(`No physical object mesh for ${id}`);
  }
  return b.finish(OBJECT_SCALE);
}

// ---- shaders --------------------------------------------------------------

const VERT = `
attribute vec3 aPos;
attribute vec3 aNor;
attribute vec3 aCol;
attribute vec4 aMat;
uniform mat4 uVP;
uniform vec3 uOffset;
varying vec3 vN;
varying vec3 vW;
varying vec3 vC;
varying vec4 vM;
void main() {
  vN = aNor;
  vW = aPos + uOffset;
  vC = aCol;
  vM = aMat;
  gl_Position = uVP * vec4(vW, 1.0);
}
`;

const FRAG = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec3 vN;
varying vec3 vW;
varying vec3 vC;
varying vec4 vM;
uniform vec3 uKeyPos;
uniform vec3 uKeyCol;
uniform float uKeyPower;
uniform vec3 uFillPos;
uniform vec3 uFillCol;
uniform float uFillPower;
uniform vec3 uEye;
uniform vec2 uRes;
uniform float uGlow;
void main() {
  vec3 N = normalize(vN);
  vec3 V = normalize(uEye - vW);
  float kind = vM.w;
  float shin = max(vM.z, 1.0);
  float specAmt = vM.y;
  vec3 base = vC;

  // Procedural surface patterns (not texture maps).
  if (kind > 0.5 && kind < 1.5) {          // wood: grain bands + fine noise
    float g = sin((vW.x * 4.0 + sin(vW.z * 2.3) * 0.7 + vW.y * 0.6) * 11.0) * 0.5 + 0.5;
    float n = fract(sin(dot(floor(vW * 40.0), vec3(12.9898, 78.233, 37.719))) * 43758.5453);
    base *= 0.72 + 0.34 * g + 0.06 * n;
  } else if (kind > 1.5 && kind < 2.5) {    // metal: bright highlight + environment band
    float env = 0.5 + 0.5 * reflect(-V, N).y;
    base *= 0.55 + 0.7 * env;
    specAmt *= 1.6;
  } else if (kind > 2.5 && kind < 3.5) {    // fabric: weave
    float w = 0.9 + 0.1 * sin(vW.x * 150.0) * sin(vW.z * 150.0);
    base *= w;
  } else if (kind > 3.5 && kind < 4.5) {    // stone: mottling
    float m = 0.85 + 0.15 * sin(vW.x * 13.0 + vW.y * 7.0) * sin(vW.z * 11.0 + vW.x * 3.0);
    base *= m;
  } else if (kind > 4.5) {                  // glass: strong specular and sky tint
    float env = 0.5 + 0.5 * reflect(-V, N).y;
    base = mix(base, vec3(0.9, 0.97, 1.0), 0.35 + 0.25 * env);
    specAmt *= 2.0;
  }

  vec3 toKey = uKeyPos - vW;
  float dk = length(toKey);
  vec3 Lk = toKey / max(dk, 0.0001);
  float attK = 1.0 / (1.0 + 0.25 * dk + 0.12 * dk * dk);
  float ndlK = max(dot(N, Lk), 0.0);
  vec3 Hk = normalize(Lk + V);
  float specK = pow(max(dot(N, Hk), 0.0), shin) * specAmt;
  vec3 keyTerm = uKeyCol * uKeyPower * attK * (ndlK * 2.4 + specK * 2.2);

  vec3 toFill = uFillPos - vW;
  float df = length(toFill);
  vec3 Lf = toFill / max(df, 0.0001);
  float attF = 1.0 / (1.0 + 0.2 * df + 0.1 * df * df);
  float ndlF = max(dot(N, Lf), 0.0);
  vec3 fillTerm = uFillCol * uFillPower * attF * ndlF * 2.0;

  vec3 ambient = mix(vec3(0.16, 0.16, 0.24), vec3(0.30, 0.30, 0.40), 0.5 + 0.5 * N.y);
  vec3 lit = base * (ambient + keyTerm + fillTerm);
  lit += vec3(1.0, 0.85, 0.6) * specK * 0.3;
  lit += base * vM.x;
  lit += vec3(1.0, 0.8, 0.45) * uGlow;

  float fog = clamp((length(vW - uEye) - 7.0) / 10.0, 0.0, 1.0);
  lit = mix(lit, vec3(0.08, 0.07, 0.11), fog * 0.55);

  vec2 uv = gl_FragCoord.xy / uRes;
  float vig = smoothstep(1.0, 0.4, distance(uv, vec2(0.5)));
  lit *= mix(0.72, 1.0, vig);
  gl_FragColor = vec4(clamp(lit, 0.0, 1.0), 1.0);
}
`;

// ---- environment ----------------------------------------------------------

function compile(gl, type, src) {
  const s = gl.createShader(type);
  if (!s) return null;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    gl.deleteShader(s);
    return null;
  }
  return s;
}

export function defaultObjectPlacements() {
  const out = {};
  for (const id of FOYER_PHYSICAL_OBJECTS) out[id] = FOYER_ANCHORS[FOYER_HOTSPOT_ANCHORS[id]];
  return out;
}

/**
 * Creates the foyer environment on a canvas. Returns null when WebGL is unavailable.
 * options.onStatus receives 'ready' | 'context-lost' | 'restored' | 'restore-failed'.
 */
export function createFoyerEnvironment(canvas, options = {}) {
  if (!canvas || typeof canvas.getContext !== 'function') return null;
  let gl = null;
  try {
    gl = canvas.getContext('webgl', { antialias: true, alpha: false, depth: true })
      || canvas.getContext('experimental-webgl', { antialias: true, alpha: false, depth: true });
  } catch {
    gl = null;
  }
  if (!gl) return null;

  const architecture = buildArchitecture();
  const objectMeshes = {};
  for (const id of FOYER_PHYSICAL_OBJECTS) objectMeshes[id] = buildObjectMesh(id);

  let program = null;
  let loc = null;
  let gpu = null; // { arch: buffers, objects: { id: buffers } }
  let lost = false;
  let disposed = false;
  let lightPower = 1.0;
  let placements = defaultObjectPlacements();
  let found = new Set();
  const onStatus = (s) => { try { options.onStatus?.(s); } catch { /* hooks must not break rendering */ } };

  const upload = (m) => {
    const mk = (target, data) => {
      const b = gl.createBuffer();
      gl.bindBuffer(target, b);
      gl.bufferData(target, data, gl.STATIC_DRAW);
      return b;
    };
    return {
      pos: mk(gl.ARRAY_BUFFER, m.positions),
      nor: mk(gl.ARRAY_BUFFER, m.normals),
      col: mk(gl.ARRAY_BUFFER, m.colors),
      mat: mk(gl.ARRAY_BUFFER, m.materials),
      ibo: mk(gl.ELEMENT_ARRAY_BUFFER, m.indices),
      count: m.indices.length,
    };
  };

  const buildGl = () => {
    const vs = compile(gl, gl.VERTEX_SHADER, VERT);
    const fs = compile(gl, gl.FRAGMENT_SHADER, FRAG);
    if (!vs || !fs) return false;
    const p = gl.createProgram();
    gl.attachShader(p, vs);
    gl.attachShader(p, fs);
    gl.linkProgram(p);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) return false;
    program = p;
    loc = {
      aPos: gl.getAttribLocation(p, 'aPos'),
      aNor: gl.getAttribLocation(p, 'aNor'),
      aCol: gl.getAttribLocation(p, 'aCol'),
      aMat: gl.getAttribLocation(p, 'aMat'),
      uVP: gl.getUniformLocation(p, 'uVP'),
      uOffset: gl.getUniformLocation(p, 'uOffset'),
      uKeyPos: gl.getUniformLocation(p, 'uKeyPos'),
      uKeyCol: gl.getUniformLocation(p, 'uKeyCol'),
      uKeyPower: gl.getUniformLocation(p, 'uKeyPower'),
      uFillPos: gl.getUniformLocation(p, 'uFillPos'),
      uFillCol: gl.getUniformLocation(p, 'uFillCol'),
      uFillPower: gl.getUniformLocation(p, 'uFillPower'),
      uEye: gl.getUniformLocation(p, 'uEye'),
      uRes: gl.getUniformLocation(p, 'uRes'),
      uGlow: gl.getUniformLocation(p, 'uGlow'),
    };
    gpu = { arch: upload(architecture), objects: {} };
    for (const id of FOYER_PHYSICAL_OBJECTS) gpu.objects[id] = upload(objectMeshes[id]);
    return true;
  };

  const ready = buildGl();

  const resize = () => {
    const dpr = Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
    const cssW = canvas.clientWidth || 0;
    const cssH = canvas.clientHeight || 0;
    const w = Math.max(160, Math.round((cssW || 1000) * dpr));
    const h = Math.max(80, Math.round((cssH || 500) * dpr));
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    return { w, h };
  };

  const bindAndDraw = (m, offset, glow) => {
    gl.bindBuffer(gl.ARRAY_BUFFER, m.pos);
    gl.enableVertexAttribArray(loc.aPos);
    gl.vertexAttribPointer(loc.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, m.nor);
    gl.enableVertexAttribArray(loc.aNor);
    gl.vertexAttribPointer(loc.aNor, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, m.col);
    gl.enableVertexAttribArray(loc.aCol);
    gl.vertexAttribPointer(loc.aCol, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, m.mat);
    gl.enableVertexAttribArray(loc.aMat);
    gl.vertexAttribPointer(loc.aMat, 4, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, m.ibo);
    gl.uniform3f(loc.uOffset, offset[0], offset[1], offset[2]);
    gl.uniform1f(loc.uGlow, glow);
    gl.drawElements(gl.TRIANGLES, m.count, gl.UNSIGNED_SHORT, 0);
  };

  let lastDrawCalls = 0;
  let cameraPan = 0;
  let lastView = investigationView(LANDSCAPE_ASPECT, 0);
  const draw = () => {
    if (disposed || lost || !ready || !program || !gpu) return false;
    const { w, h } = resize();
    gl.viewport(0, 0, w, h);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.CULL_FACE);
    gl.clearColor(0.03, 0.03, 0.06, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(program);
    const view = investigationView(w / h, cameraPan);
    lastView = view;
    gl.uniformMatrix4fv(loc.uVP, false, viewProjection(view));
    gl.uniform3fv(loc.uKeyPos, FOYER_KEY_LIGHT.position);
    gl.uniform3fv(loc.uKeyCol, FOYER_KEY_LIGHT.color);
    gl.uniform1f(loc.uKeyPower, FOYER_KEY_LIGHT.power * lightPower);
    gl.uniform3fv(loc.uFillPos, FOYER_FILL_LIGHT.position);
    gl.uniform3fv(loc.uFillCol, FOYER_FILL_LIGHT.color);
    gl.uniform1f(loc.uFillPower, FOYER_FILL_LIGHT.power);
    gl.uniform3fv(loc.uEye, view.eye);
    gl.uniform2f(loc.uRes, w, h);

    bindAndDraw(gpu.arch, [0, 0, 0], 0);
    let calls = 1;
    for (const id of FOYER_PHYSICAL_OBJECTS) {
      bindAndDraw(gpu.objects[id], placements[id], found.has(id) ? 0.22 : 0);
      calls += 1;
    }
    lastDrawCalls = calls;
    return true;
  };

  const onLost = (e) => {
    e.preventDefault();
    lost = true;
    onStatus('context-lost');
  };
  const onRestored = () => {
    // Old program and buffers are invalid after a context loss: rebuild everything.
    lost = false;
    program = null;
    gpu = null;
    const ok = buildGl();
    if (ok) {
      onStatus('restored');
      draw();
    } else {
      lost = true;
      onStatus('restore-failed');
    }
  };
  canvas.addEventListener('webglcontextlost', onLost, false);
  canvas.addEventListener('webglcontextrestored', onRestored, false);

  let resizeObserver = null;
  if (typeof ResizeObserver === 'function') {
    resizeObserver = new ResizeObserver(() => { if (!disposed && !lost) draw(); });
    resizeObserver.observe(canvas);
  }

  onStatus(ready ? 'ready' : 'context-lost');

  return {
    isReady: () => ready && !lost && !disposed,
    stats: () => ({
      architecture: architecture.stats,
      objects: Object.fromEntries(FOYER_PHYSICAL_OBJECTS.map((id) => [id, objectMeshes[id].stats])),
      drawCallsPerFrame: FOYER_PHYSICAL_OBJECTS.length + 1,
      lastDrawCalls,
      lost,
    }),
    setLantern(on) {
      lightPower = on ? 1.5 : 1.0;
      if (!lost) draw();
    },
    /** placements: { hotspotId: worldPoint } for physical objects. */
    setPlacements(map) {
      placements = { ...defaultObjectPlacements(), ...map };
      if (!lost) draw();
    },
    setFound(ids) {
      found = new Set(ids);
      if (!lost) draw();
    },
    /** Investigation camera pan in world units; clamped to the view's pan limit on the next frame. */
    setPan(pan) {
      cameraPan = Number.isFinite(pan) ? pan : 0;
      if (!lost) draw();
    },
    /** The view used on the last frame (eye, target, aspect, clamped pan). */
    view: () => lastView,
    render: () => draw(),
    dispose() {
      disposed = true;
      resizeObserver?.disconnect();
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
      if (gpu) {
        const all = [gpu.arch, ...Object.values(gpu.objects)];
        for (const m of all) for (const k of ['pos', 'nor', 'col', 'mat', 'ibo']) gl.deleteBuffer(m[k]);
      }
      if (program) gl.deleteProgram(program);
    },
  };
}
