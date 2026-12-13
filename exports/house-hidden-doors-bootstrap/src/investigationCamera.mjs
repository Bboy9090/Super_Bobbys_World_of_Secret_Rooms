// Investigation camera: one definition of the foyer view, shared by the procedural WebGL renderer,
// the Three.js GLB renderer, the SVG hotspot projection and the inverse hotspot-to-anchor mapping.
//
// Landscape (stage aspect 2:1) keeps the authored cinematic framing exactly: BASE_CAMERA, no pan.
// Portrait (stage aspect 3:4) keeps the same vertical field of view and the same distance, so objects
// keep their landscape scale. The camera is trucked sideways (eye and target move together, the view
// direction does not change), which is a pure translation: there is no rotation, keystone, or stretch.
// The investigator reaches the rest of the room with pan. PAN_LIMIT is the widest pan that keeps every
// discovery and every New Game+ anchor in frame at readable size (see tests/investigationCamera.test.mjs).

export const BASE_CAMERA = Object.freeze({
  eye: Object.freeze([0, 0.92, 4.0]),
  target: Object.freeze([0, 0.92, -5.0]),
  fovY: 36 * Math.PI / 180,
  near: 0.1,
  far: 40,
});

export const LANDSCAPE_ASPECT = 2;
export const PORTRAIT_STAGE_ASPECT = 0.75;
// Stages narrower than this aspect use the portrait camera.
export const PORTRAIT_BELOW_ASPECT = 1.5;
export const PAN_LIMIT = 2.75;
export const PAN_STEP = 0.05;
// Opening pan for a new room on a portrait stage: frames the pocket watch, compass and lantern at fit view.
// The wax seal and the monocle need the user to pan (PAN_LIMIT, tests/investigationCamera.test.mjs).
export const PORTRAIT_OPENING_PAN = -1.3;
export const VIEWBOX_WIDTH = 1000;

export function isPortraitAspect(aspect) {
  return Number.isFinite(aspect) && aspect < PORTRAIT_BELOW_ASPECT;
}

/** Clamped pan in world units. Landscape has no pan. */
export function clampPan(aspect, pan) {
  if (!isPortraitAspect(aspect)) return 0;
  const p = Number.isFinite(pan) ? pan : 0;
  return Math.min(PAN_LIMIT, Math.max(-PAN_LIMIT, p));
}

/** The view used by every renderer and projection for a stage of this aspect (width / height). */
export function investigationView(aspect = LANDSCAPE_ASPECT, pan = 0) {
  const p = clampPan(aspect, pan);
  return {
    aspect,
    pan: p,
    eye: [BASE_CAMERA.eye[0] + p, BASE_CAMERA.eye[1], BASE_CAMERA.eye[2]],
    target: [BASE_CAMERA.target[0] + p, BASE_CAMERA.target[1], BASE_CAMERA.target[2]],
    fovY: BASE_CAMERA.fovY,
    near: BASE_CAMERA.near,
    far: BASE_CAMERA.far,
  };
}

/** Height of the SVG viewBox for a stage of this aspect; the width is always 1000. */
export function viewBoxHeight(aspect = LANDSCAPE_ASPECT) {
  return VIEWBOX_WIDTH / aspect;
}

// ---- matrices (column-major, as WebGL expects) -----------------------------------------------

export function perspective(fovY, aspect, near, far) {
  const f = 1 / Math.tan(fovY / 2);
  const nf = 1 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0,
  ]);
}

export function lookAt(eye, target, up) {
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

export function multiply(a, b) {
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

export function viewProjection(view) {
  return multiply(
    perspective(view.fovY, view.aspect, view.near, view.far),
    lookAt(view.eye, view.target, [0, 1, 0]),
  );
}

/** Projects a world point into the SVG viewBox of this view (pure math, no GL). */
export function projectToViewBox(p, view) {
  const m = viewProjection(view);
  const [x, y, z] = p;
  const cx = m[0] * x + m[4] * y + m[8] * z + m[12];
  const cy = m[1] * x + m[5] * y + m[9] * z + m[13];
  const cw = m[3] * x + m[7] * y + m[11] * z + m[15];
  return {
    x: (((cx / cw) + 1) / 2) * VIEWBOX_WIDTH,
    y: ((1 - (cy / cw)) / 2) * viewBoxHeight(view.aspect),
  };
}

/** World units per CSS pixel across a stage of this aspect and width, at the view's focal distance. */
export function cameraPanPerPixel(aspect, widthPx) {
  const distance = BASE_CAMERA.eye[2] - BASE_CAMERA.target[2];
  return (2 * Math.tan(BASE_CAMERA.fovY / 2) * aspect * distance) / Math.max(1, widthPx);
}
