import { PAN_LIMIT, investigationView, projectToViewBox, viewProjection } from "./investigationCamera.mjs";
// Procedural 3D foyer environment (WebGL 1, zero dependencies, offline).
//
// Wave 24 upgrade: detailed architectural forms (turned balusters, fluted
// columns, chandelier arms, raised door panels), reusable material definitions,
// and balanced warm/cool lighting. Materials are per-vertex colour with simple
// Blinn-Phong specular. This is NOT physically based shading: no PBR, no
// reflections, no shadows, no ray tracing, no volumetrics.
//
// Hotspots are SVG overlays. Their viewport positions are computed by projecting
// the 3D anchor points below through the same fixed camera used for drawing, so
// each glyph sits on the visible object it names. Picking is still the SVG
// element's own pointer/keyboard handling. No raycasting is implemented.

import { hashString, normalizeSeed } from './cluePermutation.mjs';

export const FOYER_CAMERA = Object.freeze({
  eye: [0, 0.92, 4.0],
  target: [0, 0.92, -5.0],
  fovY: 36 * Math.PI / 180,
  near: 0.1,
  far: 40,
});

export const FOYER_KEY_LIGHT = Object.freeze({ position: [0, 2.8, -2.9], color: [1.0, 0.77, 0.48], power: 1.75 });
export const FOYER_FILL_LIGHT = Object.freeze({ position: [-3.4, 3.0, 2.2], color: [0.45, 0.6, 0.95], power: 0.9 });

// Reusable material definitions. `c` = base colour, `e` = emissive strength,
// `s` = specular strength, `sh` = shininess exponent.
export const MATERIALS = Object.freeze({
  walnut: { t: 1, c: [0.29, 0.19, 0.12], e: 0, s: 0.22, sh: 24 },
  oak: { t: 1, c: [0.36, 0.25, 0.16], e: 0, s: 0.3, sh: 30 },
  floor: { t: 1, c: [0.30, 0.20, 0.12], e: 0, s: 0.35, sh: 40 },
  floorDark: { t: 1, c: [0.22, 0.14, 0.09], e: 0, s: 0.3, sh: 40 },
  brass: { c: [0.85, 0.66, 0.30], e: 0, s: 0.9, sh: 60 },
  iron: { c: [0.20, 0.20, 0.23], e: 0, s: 0.6, sh: 30 },
  stone: { t: 2, c: [0.36, 0.34, 0.37], e: 0, s: 0.05, sh: 4 },
  plaster: { t: 2, c: [0.19, 0.24, 0.22], e: 0, s: 0.05, sh: 4 },
  wainscot: { t: 1, c: [0.22, 0.16, 0.13], e: 0, s: 0.2, sh: 16 },
  fabricRed: { t: 3, c: [0.36, 0.11, 0.15], e: 0, s: 0.05, sh: 4 },
  fabricGold: { t: 3, c: [0.77, 0.60, 0.28], e: 0, s: 0.15, sh: 10 },
  glass: { c: [0.85, 0.92, 1.0], e: 0.35, s: 1.0, sh: 80 },
  candleWax: { c: [0.95, 0.9, 0.78], e: 0, s: 0.1, sh: 8 },
  flame: { c: [1.0, 0.85, 0.5], e: 1.0, s: 0, sh: 1 },
  canvas: { c: [0.10, 0.07, 0.15], e: 0, s: 0.05, sh: 4 },
  recess: { c: [0.03, 0.025, 0.05], e: 0, s: 0, sh: 1 },
});

// Anchor pool in world space (points on visible surfaces).
export const FOYER_ANCHOR_POOL = Object.freeze({
  'wall-seam-west': [-3.99, 1.25, -3.7],
  'console-top': [-3.05, 0.974, -4.27],
  'rug-center': [0.5, 0.05, 0.4],
  'baluster-stair': [2.36, 1.2, -0.42],
  'portrait-canvas': [-3.93, 2.0, -2.6],
  'coat-hook': [-2.52, 1.83, -2.6],
  'door-head': [0.0, 2.45, -4.78],
  'back-wall-plaster': [-1.5, 2.9, -4.97],
});

// Canonical foyer hotspot identifiers -> anchor name. Identifiers are unchanged.
export const FOYER_HOTSPOT_ANCHORS = Object.freeze({
  'foyer-wall-seam': 'wall-seam-west',
  'foyer-pocket-watch': 'console-top',
  'foyer-wax-seal': 'rug-center',
  'foyer-silver-compass': 'baluster-stair',
  'foyer-velvet-glove': 'portrait-canvas',
  'foyer-oil-lantern': 'coat-hook',
  'brass-key': 'back-wall-plaster',
  'foyer-door-plaque': 'door-head',
});

// ---- math -----------------------------------------------------------------

function perspective(fovY, aspect, near, far) {
  const f = 1 / Math.tan(fovY / 2);
  const nf = 1 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0,
  ]);
}

function lookAt(eye, target, up) {
  let zx = eye[0] - target[0];
  let zy = eye[1] - target[1];
  let zz = eye[2] - target[2];
  let l = Math.hypot(zx, zy, zz);
  zx /= l; zy /= l; zz /= l;
  let xx = up[1] * zz - up[2] * zy;
  let xy = up[2] * zx - up[0] * zz;
  let xz = up[0] * zy - up[1] * zx;
  l = Math.hypot(xx, xy, xz);
  xx /= l; xy /= l; xz /= l;
  const yx = zy * xz - zz * xy;
  const yy = zz * xx - zx * xz;
  const yz = zx * xy - zy * xx;
  return new Float32Array([
    xx, yx, zx, 0,
    xy, yy, zy, 0,
    xz, yz, zz, 0,
    -(xx * eye[0] + xy * eye[1] + xz * eye[2]),
    -(yx * eye[0] + yy * eye[1] + yz * eye[2]),
    -(zx * eye[0] + zy * eye[1] + zz * eye[2]),
    1,
  ]);
}

function multiply(a, b) {
  const out = new Float32Array(16);
  for (let c = 0; c < 4; c += 1) {
    for (let r = 0; r < 4; r += 1) {
      let s = 0;
      for (let k = 0; k < 4; k += 1) s += a[k * 4 + r] * b[c * 4 + k];
      out[c * 4 + r] = s;
    }
  }
  return out;
}

/**
 * Stylized key-light shadow frustum that encloses every vertex. Pure math (no GL).
 * The key light sits inside the room, so a perspective frustum from it cannot cover the
 * geometry. Instead the light's direction from the room centre is used as a directional
 * light, with an orthographic box fitted to the scene's bounding sphere. Returns a
 * column-major 4x4 light view-projection, or null for empty geometry or a degenerate light.
 */
export function buildKeyShadowFrustum(positions, lightPos) {
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  for (let i = 0; i < positions.length; i += 3) {
    const x = positions[i], y = positions[i + 1], z = positions[i + 2];
    if (x < minX) minX = x; if (x > maxX) maxX = x;
    if (y < minY) minY = y; if (y > maxY) maxY = y;
    if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
  }
  if (!Number.isFinite(minX)) return null;
  const c = [(minX + maxX) / 2, (minY + maxY) / 2, (minZ + maxZ) / 2];
  const r = Math.hypot(maxX - minX, maxY - minY, maxZ - minZ) / 2;
  const dx = lightPos[0] - c[0], dy = lightPos[1] - c[1], dz = lightPos[2] - c[2];
  const dl = Math.hypot(dx, dy, dz);
  if (!(dl > 1e-6) || !(r > 0)) return null;
  const dir = [dx / dl, dy / dl, dz / dl];
  // Eye sits 2r out along the light direction, so the whole sphere is in front of the box.
  const eye = [c[0] + dir[0] * 2 * r, c[1] + dir[1] * 2 * r, c[2] + dir[2] * 2 * r];
  const view = lookAt(eye, c, Math.abs(dir[1]) > 0.99 ? [0, 0, 1] : [0, 1, 0]);
  const h = r * 1.05;
  const n = r * 0.5, f = r * 3.5;
  const proj = new Float32Array([
    1 / h, 0, 0, 0,
    0, 1 / h, 0, 0,
    0, 0, -2 / (f - n), 0,
    0, 0, -(f + n) / (f - n), 1,
  ]);
  return multiply(proj, view);
}

// The one investigation view for a stage of this aspect and pan. Landscape (2:1, pan 0) is FOYER_CAMERA exactly.
function fixedViewProjection(aspect, pan = 0) {
  return viewProjection(investigationView(aspect, pan));
}

/**
 * Projects a world point into the SVG viewBox of a stage of this aspect (1000 wide, 1000/aspect high).
 * Landscape (aspect 2, pan 0) gives the 1000x500 viewBox used before the portrait camera existed.
 * Pure math (no GL), so layout code can call it before a context exists.
 */
export function projectFoyerPoint(p, aspect = 2, pan = 0) {
  return projectToViewBox(p, investigationView(aspect, pan));
}

/** Returns { hotspotId: {x,y} } and the full pool as {x,y} list, all in viewBox units. */
// Seven authored NG+ variants. Fixed clues stay on their actual supports.
export function foyerDiscoveryVariant(seed, enabled) {
  if (!enabled) return 0;
  return hashString('foyer:' + normalizeSeed(seed)) % 7 + 1;
}
function discoveryOffset(id, variant) {
  if (!Number.isInteger(variant) || variant < 0 || variant > 7) throw new RangeError('Invalid foyer discovery variant');
  if (id === 'foyer-wax-seal' && (variant & 1)) return [-.95, 0, 0];
  if (id === 'foyer-velvet-glove' && (variant & 2)) return [0, -.24, 0];
  if (id === 'foyer-silver-compass' && (variant & 4)) return [0, .4, -.72];
  return [0, 0, 0];
}
/** World-space anchor of a hotspot for a discovery variant (the same point foyerViewBoxAnchors projects). */
export function foyerHotspotWorldAnchor(hotspotId, variant = 0) {
  const name = FOYER_HOTSPOT_ANCHORS[hotspotId];
  if (!name) return null;
  const offset = discoveryOffset(hotspotId, variant);
  return FOYER_ANCHOR_POOL[name].map((v, i) => v + offset[i]);
}
export function foyerViewBoxAnchors(variant = 0, aspect = 2, pan = 0) {
  const byName = {};
  for (const [name, p] of Object.entries(FOYER_ANCHOR_POOL)) byName[name] = projectFoyerPoint(p, aspect, pan);
  const byHotspot = {};
  for (const [hotspotId, name] of Object.entries(FOYER_HOTSPOT_ANCHORS)) {
    const offset = discoveryOffset(hotspotId, variant);
    byHotspot[hotspotId] = projectFoyerPoint(FOYER_ANCHOR_POOL[name].map((v,i)=>v+offset[i]), aspect, pan);
  }
  const pool = Object.values(byName);
  for (const [id,name] of Object.entries(FOYER_HOTSPOT_ANCHORS)) {
    for (const v of [1,2,4]) {
      const offset = discoveryOffset(id,v);
      if (offset.some(Boolean)) pool.push(projectFoyerPoint(FOYER_ANCHOR_POOL[name].map((n,i)=>n+offset[i]), aspect, pan));
    }
  }
  return { byHotspot, pool };
}

// ---- geometry -------------------------------------------------------------

export function buildFoyerMesh(variant = 0) {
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
      mat.push(m.e, m.s, m.sh, m.t ?? 0);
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

  // Vertical cylinder with `sides` facets, optional end caps.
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
      const n = [Math.cos(ang), 0, Math.sin(ang)];
      quad([a0[0], y0, a0[1]], [a1[0], y0, a1[1]], [a1[0], y1, a1[1]], [a0[0], y1, a0[1]], n, m);
    }
    if (caps) {
      for (let i = 0; i < sides; i += 1) {
        const a0 = pts[i];
        const a1 = pts[(i + 1) % sides];
        tri([cx, y1, cz], [a0[0], y1, a0[1]], [a1[0], y1, a1[1]], [0, 1, 0], m);
        tri([cx, y0, cz], [a1[0], y0, a1[1]], [a0[0], y0, a0[1]], [0, -1, 0], m);
      }
    }
  };

  const ROOM = { x0: -4, x1: 4, z0: -5, z1: 4.5, h: 4.2 };

  // Floor with plank seams and alternating board tone.
  box(ROOM.x0, ROOM.x1, -0.1, 0, ROOM.z0, ROOM.z1, MATERIALS.floor);
  for (let i = 0; i < 9; i += 1) {
    const z = -4.6 + i * 1.1;
    box(ROOM.x0, ROOM.x1, 0, 0.005, z, z + 0.04, MATERIALS.floorDark);
  }
  for (let i = 0; i < 8; i += 1) {
    const x = -3.5 + i;
    box(x, x + 0.03, 0, 0.004, ROOM.z0, ROOM.z1, MATERIALS.floorDark);
  }

  // Ceiling and layered walls: plaster field, wainscot cap rail, crown moulding.
  box(ROOM.x0, ROOM.x1, ROOM.h, ROOM.h + 0.15, ROOM.z0, ROOM.z1, MATERIALS.plaster);
  box(-4.15, -4.0, 0, ROOM.h, ROOM.z0, ROOM.z1, MATERIALS.plaster);
  box(4.0, 4.15, 0, ROOM.h, ROOM.z0, ROOM.z1, MATERIALS.plaster);
  box(-4.0, -1.1, 0, ROOM.h, ROOM.z0, -4.7, MATERIALS.plaster);
  box(1.1, 4.0, 0, ROOM.h, ROOM.z0, -4.7, MATERIALS.plaster);
  box(-1.1, 1.1, 3.7, ROOM.h, ROOM.z0, -4.7, MATERIALS.plaster);

  // Wainscot panels with raised inset panels on the side walls.
  box(-4.05, -4.0, 0, 1.0, ROOM.z0, ROOM.z1, MATERIALS.wainscot);
  box(4.0, 4.05, 0, 1.0, ROOM.z0, ROOM.z1, MATERIALS.wainscot);
  for (let i = 0; i < 4; i += 1) {
    const z = -3.8 + i * 1.6;
    box(-4.07, -4.05, 0.18, 0.82, z, z + 1.2, MATERIALS.wainscot);
    box(4.05, 4.07, 0.18, 0.82, z, z + 1.2, MATERIALS.wainscot);
  }
  box(-4.0, -1.1, 0, 1.0, -4.72, -4.7, MATERIALS.wainscot);
  box(1.1, 4.0, 0, 1.0, -4.72, -4.7, MATERIALS.wainscot);
  box(-4.12, -4.0, 0, 0.14, ROOM.z0, ROOM.z1, MATERIALS.brass);
  box(4.0, 4.12, 0, 0.14, ROOM.z0, ROOM.z1, MATERIALS.brass);
  box(-4.0, -1.1, 0, 0.14, -4.78, -4.7, MATERIALS.brass);
  box(1.1, 4.0, 0, 0.14, -4.78, -4.7, MATERIALS.brass);
  box(-4.16, -4.0, 3.95, 4.2, ROOM.z0, ROOM.z1, MATERIALS.stone);
  box(4.0, 4.16, 3.95, 4.2, ROOM.z0, ROOM.z1, MATERIALS.stone);
  box(-4.2, -4.0, 3.82, 3.95, ROOM.z0, ROOM.z1, MATERIALS.brass);
  box(4.0, 4.2, 3.82, 3.95, ROOM.z0, ROOM.z1, MATERIALS.brass);

  // Rear wall raised joinery, cap rails and narrow picture mouldings.
  for (const side of [-1, 1]) {
    const x0 = side < 0 ? -3.86 : 1.55;
    const x1 = side < 0 ? -1.55 : 3.86;
    box(x0, x1, 0.91, 1.04, -4.70, -4.60, MATERIALS.oak);
    box(x0, x1, 1.12, 1.17, -4.70, -4.64, MATERIALS.walnut);
    for (const y of [1.43, 3.13]) box(x0, x1, y, y + 0.045, -4.70, -4.64, MATERIALS.walnut);
    for (const x of [x0, x1 - 0.045]) box(x, x + 0.045, 1.43, 3.18, -4.70, -4.64, MATERIALS.walnut);
  }

  // Fluted columns flanking the archway, with plinth and capital.
  for (const cx of [-1.3, 1.3]) {
    box(cx - 0.2, cx + 0.2, 0, 0.2, -4.85, -4.45, MATERIALS.stone);
    cylinder(cx, -4.65, 0.16, 0.2, 3.7, 10, MATERIALS.stone);
    box(cx - 0.22, cx + 0.22, 3.7, 3.82, -4.87, -4.43, MATERIALS.stone);
    cylinder(cx, -4.65, 0.09, 3.82, 3.9, 8, MATERIALS.brass);
  }

  // Grand archway: recessed opening, voussoir stones and a brass trim band.
  box(-1.1, 1.1, 0, 3.7, -5.3, -5.0, MATERIALS.recess);
  const springY = 2.6;
  const r = 1.1;
  const archBand = (inner, outer, z, material) => {
    for (let i = 0; i < 48; i += 1) {
      const a = Math.PI * i / 48, b = Math.PI * (i + 1) / 48;
      const point = (r, a) => [r * Math.cos(a), springY + r * Math.sin(a), z];
      quad(point(inner, a), point(outer, a), point(outer, b), point(inner, b), [0, 0, 1], material);
    }
  };
  archBand(r, r + 0.27, -4.50, MATERIALS.stone);
  archBand(r + 0.02, r + 0.055, -4.48, MATERIALS.brass);
  archBand(r + 0.23, r + 0.27, -4.48, MATERIALS.brass);
  box(-1.3, -1.1, 0, springY, -4.78, -4.5, MATERIALS.stone);
  box(1.1, 1.3, 0, springY, -4.78, -4.5, MATERIALS.stone);

  // Double doors: raised frame, two moulded panels per leaf, turned brass handles.
  for (const side of [-1, 1]) {
    const x0 = side < 0 ? -1.1 : 0.01;
    const x1 = side < 0 ? -0.01 : 1.1;
    box(x0, x1, 0, 2.6, -4.9, -4.84, MATERIALS.walnut);
    for (const [py0, py1] of [[0.15, 1.2], [1.35, 2.4]]) {
      box(x0 + 0.1, x1 - 0.1, py0, py1, -4.84, -4.82, MATERIALS.walnut);
      box(x0 + 0.16, x1 - 0.16, py0 + 0.06, py1 - 0.06, -4.82, -4.8, MATERIALS.oak);
    }
    const hx = side < 0 ? x1 - 0.08 : x0 + 0.08;
    cylinder(hx, -4.76, 0.035, 0.98, 1.12, 8, MATERIALS.brass);
    box(hx - 0.01, hx + 0.01, 1.0, 1.1, -4.79, -4.72, MATERIALS.brass);
  }

  // Chandelier: visible rear-centred suspended candle crown.
  const cz = -3.0, cy = 2.70;
  cylinder(0, cz, 0.024, cy, 4.2, 12, MATERIALS.brass);
  cylinder(0, cz, 0.11, cy - 0.12, cy + 0.12, 16, MATERIALS.brass);
  for (let i = 0; i < 8; i += 1) {
    const a = Math.PI * 2 * i / 8;
    const x = Math.cos(a) * 0.52, z = cz + Math.sin(a) * 0.52;
    // Narrow horizontal arm, oriented radially rather than a filled rectangular wedge.
    const nx = -Math.sin(a) * 0.022, nz = Math.cos(a) * 0.022;
    quad([nx,cy,cz+nz],[x+nx,cy,z+nz],[x-nx,cy,z-nz],[-nx,cy,cz-nz],[0,1,0],MATERIALS.brass);
    quad([nx,cy-.035,cz+nz],[x+nx,cy-.035,z+nz],[x+nx,cy,z+nz],[nx,cy,cz+nz],[nx/.022,0,nz/.022],MATERIALS.brass);
    cylinder(x,z,0.075,cy-.035,cy+.015,12,MATERIALS.brass);
    cylinder(x,z,0.037,cy+.015,cy+.17,12,MATERIALS.candleWax);
    cylinder(x,z,0.019,cy+.17,cy+.24,8,MATERIALS.flame);
  }

  // Grand staircase: solid stringers, oak treads, turned balusters and a rail.
  const STEPS = 9;
  for (let i = 0; i < STEPS; i += 1) {
    const top = 0.2 * (i + 1);
    const zf = 1.2 - i * 0.36;
    box(2.4, 3.9, 0, top, zf - 0.36, zf, MATERIALS.oak);
    box(2.4, 3.9, top - 0.02, top + 0.02, zf - 0.36, zf + 0.02, MATERIALS.walnut);
    const bx = 2.36;
    cylinder(bx, zf - 0.18, 0.045, top, top + 0.42, 8, MATERIALS.walnut);
    cylinder(bx, zf - 0.18, 0.06, top + 0.2, top + 0.24, 8, MATERIALS.brass, false);
    box(bx - 0.04, bx + 0.04, top + 0.4, top + 0.46, zf - 0.22, zf - 0.14, MATERIALS.walnut);
  }
  // Newel post and handrail segments following the stair slope.
  cylinder(2.36, 1.2 - 0.18, 0.08, 0, 1.1, 10, MATERIALS.walnut);
  for (let i = 0; i < STEPS - 1; i += 1) {
    const top = 0.2 * (i + 1);
    const zf = 1.2 - i * 0.36;
    box(2.34, 2.42, top + 0.44, top + 0.52, zf - 0.36, zf - 0.27, MATERIALS.walnut);
  }

  // Console table with turned legs, drawer, and a brass lamp with glass shade.
  box(-3.6, -2.2, 0.78, 0.86, -4.7, -4.2, MATERIALS.walnut);
  box(-3.6, -2.2, 0.66, 0.74, -4.66, -4.24, MATERIALS.walnut);
  box(-3.2, -2.6, 0.58, 0.66, -4.64, -4.26, MATERIALS.brass);
  for (const x of [-3.5, -2.3]) cylinder(x, -4.45, 0.05, 0, 0.78, 8, MATERIALS.walnut);
  cylinder(-2.9, -4.45, 0.04, 0.86, 1.0, 10, MATERIALS.brass);
  cylinder(-2.9, -4.45, 0.12, 1.0, 1.02, 12, MATERIALS.brass);
  cylinder(-2.9, -4.45, 0.13, 1.02, 1.3, 12, MATERIALS.glass, false);

  // Grandfather clock: rear-left case, face and pendulum on the visible front.
  const clockX = -1.87, clockZ = -3.95;
  box(clockX-.34,clockX+.34,0,.13,clockZ-.20,clockZ+.20,MATERIALS.walnut);
  box(clockX-.26,clockX+.26,.13,2.18,clockZ-.15,clockZ+.15,MATERIALS.walnut);
  box(clockX-.32,clockX+.32,2.13,2.23,clockZ-.19,clockZ+.19,MATERIALS.oak);
  for (const x of [clockX-.24,clockX+.24]) box(x-.035,x+.035,.17,2.13,clockZ+.15,clockZ+.20,MATERIALS.oak);
  const faceZ=clockZ+.205, faceY=1.86;
  const disk=(x,y,r,z,m)=>{for(let i=0;i<40;i++){const a=2*Math.PI*i/40,b=2*Math.PI*(i+1)/40;tri([x,y,z],[x+r*Math.cos(a),y+r*Math.sin(a),z],[x+r*Math.cos(b),y+r*Math.sin(b),z],[0,0,1],m);}};
  disk(clockX,faceY,.213,faceZ,MATERIALS.brass);
  disk(clockX,faceY,.177,faceZ+.004,MATERIALS.candleWax);
  for(let i=0;i<12;i++){const a=2*Math.PI*i/12;const x=clockX+.151*Math.cos(a),y=faceY+.151*Math.sin(a);box(x-.009,x+.009,y-.011,y+.011,faceZ+.005,faceZ+.010,MATERIALS.iron);}
  box(clockX-.009,clockX+.009,faceY,faceY+.117,faceZ+.012,faceZ+.017,MATERIALS.iron);
  box(clockX-.089,clockX,faceY-.009,faceY+.009,faceZ+.013,faceZ+.018,MATERIALS.iron);
  box(clockX-.18,clockX+.18,.27,1.56,clockZ+.151,clockZ+.156,MATERIALS.recess);
  box(clockX-.012,clockX+.012,.56,1.48,clockZ+.17,clockZ+.19,MATERIALS.brass);
  disk(clockX,.59,.105,clockZ+.20,MATERIALS.brass);

  // Coat rack: iron base, fluted post, curved-look hooks.
  cylinder(-2.7, -2.75, 0.2, 0, 0.05, 12, MATERIALS.iron);
  cylinder(-2.7, -2.75, 0.03, 0.05, 2.0, 8, MATERIALS.walnut);
  for (let i = 0; i < 3; i += 1) {
    const a = -Math.PI / 3 + i * (Math.PI / 3);
    cylinder(-2.7 + Math.cos(a) * 0.14, -2.75 + Math.sin(a) * 0.14, 0.02, 1.84, 1.9, 6, MATERIALS.brass, false);
  }
  for (let i = 0; i < 3; i += 1) box(-2.6, -2.45, 1.8, 1.86, -2.62 + i * 0.05, -2.58 + i * 0.05, MATERIALS.brass);

  // Framed portrait: gilded frame with inner moulding and dark canvas.
  box(-4.0, -3.94, 1.5, 2.6, -3.2, -2.0, MATERIALS.brass);
  box(-3.94, -3.93, 1.56, 2.54, -3.14, -2.06, MATERIALS.walnut);
  box(-3.93, -3.92, 1.62, 2.48, -3.1, -2.1, MATERIALS.canvas);

  // Rug: red field, gold border, and fringe along the short ends.
  box(-1.3, 1.3, 0, 0.02, -0.6, 1.4, MATERIALS.fabricRed);
  box(-1.3, 1.3, 0.02, 0.03, 1.32, 1.4, MATERIALS.fabricGold);
  box(-1.3, 1.3, 0.02, 0.03, -0.6, -0.52, MATERIALS.fabricGold);
  box(-1.3, -1.22, 0.02, 0.03, -0.6, 1.4, MATERIALS.fabricGold);
  box(1.22, 1.3, 0.02, 0.03, -0.6, 1.4, MATERIALS.fabricGold);
  for (let i = 0; i < 12; i += 1) {
    const x = -1.25 + i * 0.22;
    box(x, x + 0.03, 0, 0.01, 1.4, 1.46, MATERIALS.fabricGold);
    box(x, x + 0.03, 0, 0.01, -0.66, -0.6, MATERIALS.fabricGold);
  }

  // Woven geometric rug motifs, low-profile geometry on the existing rug surface.
  const motif = (x,z,rx,rz,m,y=.032) => quad([x-rx,y,z],[x,y,z-rz],[x+rx,y,z],[x,y,z+rz],[0,1,0],m);
  for (const z of [-.24,.4,1.04]) {
    motif(0,z,.48,.25,MATERIALS.fabricGold);
    motif(0,z,.40,.20,MATERIALS.fabricRed,.033);
    motif(0,z,.19,.10,MATERIALS.fabricGold,.034);
    for (const x of [-.78,.78]) {
      motif(x,z,.13,.16,MATERIALS.fabricGold);
      motif(x,z,.08,.105,MATERIALS.fabricRed,.033);
    }
  }
  // A small stack of books at the far end of the console, clear of watch anchor.
  box(-2.63,-2.27,.86,.92,-4.63,-4.35,MATERIALS.fabricRed);
  box(-2.61,-2.29,.92,.962,-4.61,-4.37,MATERIALS.candleWax);
  box(-2.65,-2.25,.962,.985,-4.64,-4.34,MATERIALS.walnut);
  box(-2.59,-2.31,.985,1.045,-4.59,-4.39,MATERIALS.iron);

  // Canonical standard-layout discovery models. Keep separate index ranges so
  // the renderer can select a surface-compatible authored variant.
  const environmentIndexCount = idx.length;
  const discoveryRanges = {};
  const silver = { c:[.66,.70,.73],e:0,s:.85,sh:56 };
  const ivory = { c:[.88,.79,.59],e:0,s:.15,sh:12 };
  const dark = { c:[.075,.064,.055],e:0,s:.1,sh:8 };
  const crimson = { c:[.63,.055,.075],e:0,s:.25,sh:24 };
  const lens = { c:[.25,.39,.43],e:.05,s:.95,sh:70 };
  const model = (id,fn) => {
    const start=idx.length, startPosition=pos.length;
    fn();
    const offset=discoveryOffset(id,variant);
    for(let i=startPosition;i<pos.length;i++) pos[i]+=offset[(i-startPosition)%3];
    discoveryRanges[id]={start,count:idx.length-start};
  };
  // Disk/ring in a vertical XY plane, with actual thickness and side faces.
  const round = (x,y,z,outer,inner,depth,m,axis='z') => {
    const point=(r,a,d)=>axis==='x'?[z+d,y+r*Math.sin(a),x+r*Math.cos(a)]:[x+r*Math.cos(a),y+r*Math.sin(a),z+d];
    const front=axis==='x'?[1,0,0]:[0,0,1];
    for(let i=0;i<32;i++){
      const a=2*Math.PI*i/32,b=2*Math.PI*(i+1)/32, mid=(a+b)/2;
      const n=axis==='x'?[0,Math.sin(mid),Math.cos(mid)]:[Math.cos(mid),Math.sin(mid),0];
      quad(point(inner,a,depth),point(outer,a,depth),point(outer,b,depth),point(inner,b,depth),front,m);
      quad(point(outer,a,0),point(outer,b,0),point(outer,b,depth),point(outer,a,depth),n,m);
      if(inner>0)quad(point(inner,b,0),point(inner,a,0),point(inner,a,depth),point(inner,b,depth),n.map(v=>-v),m);
    }
  };
  model('foyer-wall-seam',()=>{
    // A real discontinuity in the west wall finish, not a floating clue plaque.
    const x=-3.975,z=-3.7;
    const pts=[[1.10,z-.009],[1.17,z+.006],[1.24,z-.004],[1.31,z+.01],[1.42,z-.003]];
    for(let i=1;i<pts.length;i++){const [a,b]=pts[i-1],[c,d]=pts[i];quad([x,a,b-.021],[x,a,b+.021],[x,c,d+.021],[x,c,d-.021],[1,0,0],dark);}
  });
  model('foyer-pocket-watch',()=>{
    const x=-3.05,y=.974,z=-4.32;
    round(x,y,z,.112,0,.042,silver);
    round(x,y,z+.043,.086,0,.003,ivory);
    round(x,y,z+.046,.106,.089,.006,MATERIALS.brass);
    for(let i=0;i<12;i++){const a=i*Math.PI/6,xx=x+.07*Math.cos(a),yy=y+.07*Math.sin(a);box(xx-.004,xx+.004,yy-.006,yy+.006,z+.05,z+.054,dark);}
    box(x-.004,x+.004,y,y+.057,z+.055,z+.062,dark);
    box(x-.042,x,y-.004,y+.004,z+.055,z+.062,dark);
    box(x-.026,x+.026,y+.105,y+.141,z+.006,z+.039,MATERIALS.brass);
    // Support reaches the existing console top.
    box(x-.085,x+.085,.86,.88,z-.014,z+.047,dark);
  });
  model('foyer-wax-seal',()=>{
    const x=.5,z=.4;
    cylinder(x,z,.11,.035,.067,24,crimson);
    cylinder(x,z,.072,.067,.079,24,MATERIALS.fabricGold);
    cylinder(x,z,.058,.079,.084,24,crimson);
    // Impressed emblem on the seal.
    box(x-.009,x+.009,.084,.088,z-.04,z+.04,MATERIALS.fabricGold);
    box(x-.035,x+.035,.084,.088,z-.008,z+.008,MATERIALS.fabricGold);
  });
  model('foyer-silver-compass',()=>{
    const x=2.27,y=1.2,z=-.32;
    // Brass mounting clip on the stair railing.
    box(2.27,2.4,y-.035,y+.035,z-.09,z-.055,MATERIALS.brass);
    round(x,y,z,.105,0,.034,silver);
    round(x,y,z+.035,.081,0,.003,ivory);
    round(x,y,z+.039,.103,.084,.006,silver);
    tri([x,y+.066,z+.047],[x-.02,y,z+.047],[x+.02,y,z+.047],[0,0,1],crimson);
    tri([x,y-.066,z+.047],[x+.02,y,z+.047],[x-.02,y,z+.047],[0,0,1],dark);
  });
  model('foyer-velvet-glove',()=>{
    // Lens mounted against the portrait canvas, on the room-facing side.
    round(-2.6,2,-3.895,.145,.108,.023,silver,'x');
    round(-2.6,2,-3.87,.105,0,.006,lens,'x');
    box(-3.87,-3.84,2.033,2.105,-2.64,-2.615,silver);
    box(-3.87,-3.85,1.76,1.87,-2.59,-2.574,MATERIALS.brass);
  });
  model('foyer-oil-lantern',()=>{
    const x=-2.52,y=1.83,z=-2.56;
    cylinder(x,z,.073,y-.112,y-.085,12,MATERIALS.brass);
    cylinder(x,z,.047,y-.085,y+.063,12,MATERIALS.glass);
    cylinder(x,z,.068,y+.064,y+.088,12,MATERIALS.brass);
    for(const dx of [-.051,.051])for(const dz of [-.037,.037])box(x+dx-.009,x+dx+.009,y-.09,y+.073,z+dz-.009,z+dz+.009,MATERIALS.iron);
    cylinder(x,z,.024,y+.088,y+.12,10,MATERIALS.brass);
    round(x,y+.126,z,.043,.03,.012,MATERIALS.brass);
  });

  return {
    environmentIndexCount,
    discoveryRanges,
    positions: new Float32Array(pos),
    normals: new Float32Array(nor),
    colors: new Float32Array(col),
    materials: new Float32Array(mat),
    indices: new Uint16Array(idx),
    stats: {
      boxes,
      cylinders,
      vertices: pos.length / 3,
      triangles: idx.length / 3,
    },
  };
}

// ---- shaders --------------------------------------------------------------

const VERT = `
attribute vec3 aPos;
attribute vec3 aNor;
attribute vec3 aCol;
attribute vec4 aMat;
uniform mat4 uVP;
varying vec3 vN;
varying vec3 vW;
varying vec3 vC;
varying vec4 vM;
void main() {
  vN = aNor;
  vW = aPos;
  vC = aCol;
  vM = aMat;
  gl_Position = uVP * vec4(aPos, 1.0);
}
`;

// Shadow pass: depth from the key light, packed into RGBA8 so it works on WebGL1.
const VERT_SHADOW = `
attribute vec3 aPos;
uniform mat4 uLightVP;
void main() {
  gl_Position = uLightVP * vec4(aPos, 1.0);
}
`;

const FRAG_SHADOW = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
vec4 packDepth(float d) {
  vec4 e = fract(vec4(1.0, 255.0, 65025.0, 16581375.0) * d);
  return e - e.yzww * vec4(1.0 / 255.0, 1.0 / 255.0, 1.0 / 255.0, 0.0);
}
void main() {
  gl_FragColor = packDepth(gl_FragCoord.z);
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
uniform mat4 uLightVP;
uniform sampler2D uShadowMap;
uniform float uShadowOn;
uniform float uShadowTexel;
float unpackDepth(vec4 c) {
  return dot(c, vec4(1.0, 1.0 / 255.0, 1.0 / 65025.0, 1.0 / 16581375.0));
}
// 3x3 percentage-closer filter over the key-light depth map. 1 = lit, 0 = shadowed.
float shadowFactor() {
  if (uShadowOn < 0.5) return 1.0;
  vec4 lc = uLightVP * vec4(vW, 1.0);
  if (lc.w <= 0.0) return 1.0;
  vec3 sc = lc.xyz / lc.w * 0.5 + 0.5;
  if (sc.x <= 0.0 || sc.x >= 1.0 || sc.y <= 0.0 || sc.y >= 1.0 || sc.z >= 1.0) return 1.0;
  float lit = 0.0;
  for (int i = -1; i <= 1; i += 1) {
    for (int j = -1; j <= 1; j += 1) {
      vec2 uv = sc.xy + vec2(float(i), float(j)) * uShadowTexel;
      float d = unpackDepth(texture2D(uShadowMap, uv));
      lit += (sc.z - 0.0015 > d) ? 0.0 : 1.0;
    }
  }
  return lit / 9.0;
}
void main() {
  vec3 N = normalize(vN);
  vec3 V = normalize(uEye - vW);
  float shin = max(vM.z, 1.0);

  vec3 toKey = uKeyPos - vW;
  float dk = length(toKey);
  vec3 Lk = toKey / max(dk, 0.0001);
  float attK = 1.0 / (1.0 + 0.32 * dk + 0.18 * dk * dk);
  float ndlK = max(dot(N, Lk), 0.0);
  vec3 Hk = normalize(Lk + V);
  float specK = pow(max(dot(N, Hk), 0.0), shin) * vM.y;
  vec3 keyTerm = uKeyCol * uKeyPower * attK * (ndlK * 2.4 + specK * 2.0) * mix(0.3, 1.0, shadowFactor());

  vec3 toFill = uFillPos - vW;
  float df = length(toFill);
  vec3 Lf = toFill / max(df, 0.0001);
  float attF = 1.0 / (1.0 + 0.25 * df + 0.12 * df * df);
  float ndlF = max(dot(N, Lf), 0.0);
  vec3 fillTerm = uFillCol * uFillPower * attF * ndlF * 2.0;

  vec3 ambient = mix(vec3(0.13, 0.15, 0.17), vec3(0.23, 0.24, 0.25), 0.5 + 0.5 * N.y);
  float grain = 1.0;
  if (vM.w > 0.5 && vM.w < 1.5) {
    float crossGrain = abs(N.y) > 0.5 ? vW.x : (abs(N.x) > 0.5 ? vW.z : vW.x);
    float alongGrain = abs(N.y) > 0.5 ? vW.z : vW.y;
    grain = 0.96 + 0.035 * sin(crossGrain * 92.0 + sin(alongGrain * 4.0) * 1.8 + sin(crossGrain * 12.0)) + 0.022 * sin(crossGrain * 31.0 + alongGrain * 2.0);
  } else if (vM.w > 1.5 && vM.w < 2.5) {
    grain = 0.98 + 0.018 * sin(vW.x * 44.0 + vW.y * 61.0 + sin(vW.z * 31.0)) + 0.012 * sin(vW.y * 103.0);
  } else if (vM.w > 2.5) {
    grain = 0.94 + 0.06 * sin(vW.x * 128.0) * sin(vW.z * 128.0);
  }
  vec3 lit = vC * grain * (ambient + keyTerm + fillTerm) + vC * vM.x;
  lit += vec3(1.0, 0.85, 0.6) * vM.x * 0.25;

  float fog = clamp((length(vW - uEye) - 6.0) / 9.0, 0.0, 1.0);
  lit = mix(lit, vec3(0.05, 0.04, 0.08), fog * 0.7);

  vec2 uv = gl_FragCoord.xy / uRes;
  float vig = 1.0 - smoothstep(0.35, 0.95, distance(uv, vec2(0.5)));
  lit *= mix(0.55, 1.0, vig);
  gl_FragColor = vec4(pow(clamp(lit, 0.0, 1.0), vec3(0.72)), 1.0);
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

/**
 * Creates the foyer environment on a canvas. Returns null when WebGL is
 * unavailable. `onStatus(status)` receives 'ready' | 'context-lost' | 'restored'.
 * Drawing is on demand (no animation loop): the camera is fixed so the hotspot
 * projection stays exact, and motion preferences need no special handling.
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

  let mesh = buildFoyerMesh();
  let variant = 0;
  let program = null;
  let loc = null;
  let buffers = null;
  let lost = false;
  let disposed = false;
  let lightPower = 1.0;
  let physicalObjects = true;
  let shadow = null;      // { prog, aPos, uLightVP, fbo, tex, depthRb, size }
  let shadowVP = null;    // light view-projection, or null when shadows are off
  let stillSize = null;   // set only while renderStill() is drawing
  const onStatus = (s) => { try { options.onStatus?.(s); } catch { /* hooks must not break rendering */ } };

  const init = () => {
    const vs = compile(gl, gl.VERTEX_SHADER, VERT);
    const fs = compile(gl, gl.FRAGMENT_SHADER, FRAG);
    if (!vs || !fs) return false;
    program = gl.createProgram();
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) return false;
    loc = {
      aPos: gl.getAttribLocation(program, 'aPos'),
      aNor: gl.getAttribLocation(program, 'aNor'),
      aCol: gl.getAttribLocation(program, 'aCol'),
      aMat: gl.getAttribLocation(program, 'aMat'),
      uVP: gl.getUniformLocation(program, 'uVP'),
      uKeyPos: gl.getUniformLocation(program, 'uKeyPos'),
      uKeyCol: gl.getUniformLocation(program, 'uKeyCol'),
      uKeyPower: gl.getUniformLocation(program, 'uKeyPower'),
      uFillPos: gl.getUniformLocation(program, 'uFillPos'),
      uFillCol: gl.getUniformLocation(program, 'uFillCol'),
      uFillPower: gl.getUniformLocation(program, 'uFillPower'),
      uEye: gl.getUniformLocation(program, 'uEye'),
      uRes: gl.getUniformLocation(program, 'uRes'),
      uLightVP: gl.getUniformLocation(program, 'uLightVP'),
      uShadowMap: gl.getUniformLocation(program, 'uShadowMap'),
      uShadowOn: gl.getUniformLocation(program, 'uShadowOn'),
      uShadowTexel: gl.getUniformLocation(program, 'uShadowTexel'),
    };
    const mk = (target, data) => {
      const b = gl.createBuffer();
      gl.bindBuffer(target, b);
      gl.bufferData(target, data, gl.STATIC_DRAW);
      return b;
    };
    buffers = {
      pos: mk(gl.ARRAY_BUFFER, mesh.positions),
      nor: mk(gl.ARRAY_BUFFER, mesh.normals),
      col: mk(gl.ARRAY_BUFFER, mesh.colors),
      mat: mk(gl.ARRAY_BUFFER, mesh.materials),
      ibo: mk(gl.ELEMENT_ARRAY_BUFFER, mesh.indices),
    };
    // Shadows are optional: if the shadow target cannot be built, the scene still renders unshadowed.
    shadow = options.shadows === false ? null : makeShadow();
    shadowVP = shadow ? buildKeyShadowFrustum(mesh.positions, FOYER_KEY_LIGHT.position) : null;
    return true;
  };

  const SHADOW_SIZE = 2048;
  const makeShadow = () => {
    const vs = compile(gl, gl.VERTEX_SHADER, VERT_SHADOW);
    const fs = compile(gl, gl.FRAGMENT_SHADER, FRAG_SHADOW);
    if (!vs || !fs) return null;
    const prog = gl.createProgram();
    gl.attachShader(prog, vs);
    gl.attachShader(prog, fs);
    gl.linkProgram(prog);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { gl.deleteProgram(prog); return null; }
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, SHADOW_SIZE, SHADOW_SIZE, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    const depthRb = gl.createRenderbuffer();
    gl.bindRenderbuffer(gl.RENDERBUFFER, depthRb);
    gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, SHADOW_SIZE, SHADOW_SIZE);
    const fbo = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depthRb);
    const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindRenderbuffer(gl.RENDERBUFFER, null);
    if (!complete) {
      gl.deleteFramebuffer(fbo);
      gl.deleteTexture(tex);
      gl.deleteRenderbuffer(depthRb);
      gl.deleteProgram(prog);
      return null;
    }
    return {
      prog,
      aPos: gl.getAttribLocation(prog, 'aPos'),
      uLightVP: gl.getUniformLocation(prog, 'uLightVP'),
      fbo,
      tex,
      depthRb,
      size: SHADOW_SIZE,
    };
  };

  const ready = init();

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

  // Horizontal camera truck (portrait pan). Zero for landscape. Set by the page through setPan().
  let cameraPan = 0;
  const IDENTITY = new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
  const draw = () => {
    if (disposed || lost || !ready || !program) return false;
    const { w, h } = stillSize ?? resize();
    const count = physicalObjects ? mesh.indices.length : mesh.environmentIndexCount;

    // Pass 1: depth from the key light into the shadow target.
    if (shadow && shadowVP) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, shadow.fbo);
      gl.viewport(0, 0, shadow.size, shadow.size);
      gl.clearColor(1, 1, 1, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.useProgram(shadow.prog);
      gl.bindBuffer(gl.ARRAY_BUFFER, buffers.pos);
      gl.enableVertexAttribArray(shadow.aPos);
      gl.vertexAttribPointer(shadow.aPos, 3, gl.FLOAT, false, 0, 0);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffers.ibo);
      gl.uniformMatrix4fv(shadow.uLightVP, false, shadowVP);
      // Only props cast shadows. The room shell is a receiver: the key light sits inside the
      // room, so the back wall must not block the light for everything in front of it.
      const propStart = mesh.environmentIndexCount;
      const propCount = physicalObjects ? mesh.indices.length - propStart : 0;
      if (propCount > 0) gl.drawElements(gl.TRIANGLES, propCount, gl.UNSIGNED_SHORT, propStart * 2);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    }

    // Pass 2: the lit foyer, sampling the shadow map on texture unit 1.
    gl.viewport(0, 0, w, h);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.disable(gl.CULL_FACE);
    gl.clearColor(0.03, 0.03, 0.06, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.useProgram(program);

    const view = investigationView(w / h, cameraPan);
    const vp = viewProjection(view);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffers.pos);
    gl.enableVertexAttribArray(loc.aPos);
    gl.vertexAttribPointer(loc.aPos, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffers.nor);
    gl.enableVertexAttribArray(loc.aNor);
    gl.vertexAttribPointer(loc.aNor, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffers.col);
    gl.enableVertexAttribArray(loc.aCol);
    gl.vertexAttribPointer(loc.aCol, 3, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ARRAY_BUFFER, buffers.mat);
    gl.enableVertexAttribArray(loc.aMat);
    gl.vertexAttribPointer(loc.aMat, 4, gl.FLOAT, false, 0, 0);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buffers.ibo);

    gl.uniformMatrix4fv(loc.uVP, false, vp);
    gl.uniform3fv(loc.uKeyPos, FOYER_KEY_LIGHT.position);
    gl.uniform3fv(loc.uKeyCol, FOYER_KEY_LIGHT.color);
    gl.uniform1f(loc.uKeyPower, FOYER_KEY_LIGHT.power * lightPower);
    gl.uniform3fv(loc.uFillPos, FOYER_FILL_LIGHT.position);
    gl.uniform3fv(loc.uFillCol, FOYER_FILL_LIGHT.color);
    gl.uniform1f(loc.uFillPower, FOYER_FILL_LIGHT.power);
    gl.uniform3fv(loc.uEye, view.eye);
    gl.uniform2f(loc.uRes, w, h);
    const shadowOn = Boolean(shadow && shadowVP);
    gl.uniformMatrix4fv(loc.uLightVP, false, shadowOn ? shadowVP : IDENTITY);
    gl.uniform1f(loc.uShadowOn, shadowOn ? 1 : 0);
    if (shadowOn) {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, shadow.tex);
      gl.uniform1i(loc.uShadowMap, 1);
      gl.uniform1f(loc.uShadowTexel, 1 / shadow.size);
      gl.activeTexture(gl.TEXTURE0);
    }
    // One indexed draw call for the whole foyer.
    gl.drawElements(gl.TRIANGLES, count, gl.UNSIGNED_SHORT, 0);
    return true;
  };

  /**
   * Renders one still at an exact pixel size (e.g. 7680x4320 for 8K) and returns a PNG data URL.
   * Refuses sizes beyond this GPU's reported limits, and reports ok only when the output
   * has non-blank pixels, so a silent failure cannot look like success.
   */
  const renderStill = (width, height) => {
    const W = Math.floor(Number(width)), H = Math.floor(Number(height));
    if (!(W > 0 && H > 0)) return { ok: false, reason: 'invalid-size' };
    if (disposed || lost || !ready || !program) return { ok: false, reason: 'not-ready' };
    const dims = gl.getParameter(gl.MAX_VIEWPORT_DIMS);
    const rb = gl.getParameter(gl.MAX_RENDERBUFFER_SIZE);
    const limits = { maxViewport: [dims[0], dims[1]], maxRenderbuffer: rb };
    if (W > dims[0] || H > dims[1] || W > rb || H > rb) {
      return { ok: false, reason: 'exceeds-gpu-limit', limits };
    }
    const prev = { w: canvas.width, h: canvas.height };
    canvas.width = W;
    canvas.height = H;
    stillSize = { w: W, h: H };
    let dataUrl = null;
    let blank = true;
    try {
      draw();
      // Sample a grid of pixels; a real frame has many distinct values.
      const px = new Uint8Array(4);
      const seen = new Set();
      for (let gy = 1; gy <= 8; gy += 1) {
        for (let gx = 1; gx <= 8; gx += 1) {
          gl.readPixels(Math.floor(W * gx / 9), Math.floor(H * gy / 9), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
          seen.add(px[0] * 65536 + px[1] * 256 + px[2]);
        }
      }
      blank = seen.size < 4;
      dataUrl = canvas.toDataURL('image/png');
    } finally {
      stillSize = null;
      canvas.width = prev.w;
      canvas.height = prev.h;
      draw();
    }
    const glError = gl.getError();
    if (glError !== gl.NO_ERROR) return { ok: false, reason: 'gl-error', glError, limits };
    if (blank) return { ok: false, reason: 'blank-output', limits };
    return { ok: true, width: W, height: H, dataUrl, limits, shadows: Boolean(shadow && shadowVP) };
  };

  const onLost = (e) => {
    e.preventDefault();
    lost = true;
    onStatus('context-lost');
  };
  const onRestored = () => {
    lost = false;
    program = null;
    buffers = null;
    const ok = init();
    onStatus(ok ? 'restored' : 'context-lost');
    draw();
  };
  canvas.addEventListener('webglcontextlost', onLost, false);
  canvas.addEventListener('webglcontextrestored', onRestored, false);

  // Redraw when the CSS size changes (viewport resize, mobile rotation).
  let resizeObserver = null;
  if (typeof ResizeObserver === 'function') {
    resizeObserver = new ResizeObserver(() => { if (!disposed && !lost) draw(); });
    resizeObserver.observe(canvas);
  }

  if (ready) onStatus('ready');
  else onStatus('context-lost');

  return {
    isReady: () => ready && !lost && !disposed,
    stats: () => ({ ...mesh.stats, drawCalls: shadow && shadowVP ? 2 : 1, lost, shadows: Boolean(shadow && shadowVP) }),
    renderStill,
    setPhysicalObjects(on) { physicalObjects = Boolean(on); },
    setDiscoveryVariant(next) {
      if (next === variant) return;
      const updated = buildFoyerMesh(next);
      mesh = updated;
      variant = next;
      if (shadow) shadowVP = buildKeyShadowFrustum(mesh.positions, FOYER_KEY_LIGHT.position);
      if (!disposed && !lost && buffers) {
        gl.bindBuffer(gl.ARRAY_BUFFER, buffers.pos);
        gl.bufferData(gl.ARRAY_BUFFER, mesh.positions, gl.STATIC_DRAW);
      }
    },
    setPan(pan) {
      const next = Math.min(PAN_LIMIT, Math.max(-PAN_LIMIT, Number(pan) || 0));
      if (next === cameraPan) return;
      cameraPan = next;
      if (!disposed && !lost && ready && program) draw();
    },
    setLantern(on) {
      lightPower = on ? 1.35 : 1.0;
      if (!lost) draw();
    },
    render: () => draw(),
    dispose() {
      disposed = true;
      resizeObserver?.disconnect();
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
      if (buffers) for (const b of Object.values(buffers)) gl.deleteBuffer(b);
      if (program) gl.deleteProgram(program);
      if (shadow) {
        gl.deleteFramebuffer(shadow.fbo);
        gl.deleteTexture(shadow.tex);
        gl.deleteRenderbuffer(shadow.depthRb);
        gl.deleteProgram(shadow.prog);
        shadow = null;
      }
    },
  };
}
