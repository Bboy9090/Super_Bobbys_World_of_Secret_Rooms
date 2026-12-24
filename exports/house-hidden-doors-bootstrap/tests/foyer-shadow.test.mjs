import test from "node:test";
import assert from "node:assert/strict";
import { buildFoyerMesh, buildKeyShadowFrustum, FOYER_KEY_LIGHT } from "../src/foyerEnvironment3d.mjs";

// Project a world point through a column-major 4x4 and return clip-space x, y, z, w.
function clip(vp, p) {
  const [x, y, z] = p;
  return [0, 1, 2, 3].map((r) => vp[r] * x + vp[4 + r] * y + vp[8 + r] * z + vp[12 + r]);
}
function inside(vp, p) {
  const [x, y, z, w] = clip(vp, p);
  if (w <= 0) return false;
  return Math.abs(x / w) <= 1 && Math.abs(y / w) <= 1 && z / w >= -1 && z / w <= 1;
}

const mesh = buildFoyerMesh(0);
const vp = buildKeyShadowFrustum(mesh.positions, FOYER_KEY_LIGHT.position);

test("key-light shadow frustum exists for the foyer", () => {
  assert.ok(vp instanceof Float32Array, "frustum is a 4x4 matrix");
  assert.equal(vp.length, 16);
});

test("every foyer vertex falls inside the shadow frustum (nothing clipped)", () => {
  const p = mesh.positions;
  let outside = 0;
  for (let i = 0; i < p.length; i += 3) {
    if (!inside(vp, [p[i], p[i + 1], p[i + 2]])) outside += 1;
  }
  assert.equal(outside, 0, `${outside} vertices outside the shadow frustum`);
});

test("negative: a degenerate light (at the scene centre) yields no frustum", () => {
  const p = mesh.positions;
  const c = [0, 1, 2].map((k) => {
    let lo = Infinity, hi = -Infinity;
    for (let i = k; i < p.length; i += 3) { lo = Math.min(lo, p[i]); hi = Math.max(hi, p[i]); }
    return (lo + hi) / 2;
  });
  assert.equal(buildKeyShadowFrustum(mesh.positions, c), null);
});

test("negative: a frustum shrunk to half its size clips real geometry", () => {
  const shrunk = Float32Array.from(vp, (v, i) => (i % 4 === 3 ? v : v * 2));
  let outside = 0;
  const p = mesh.positions;
  for (let i = 0; i < p.length; i += 3) {
    if (!inside(shrunk, [p[i], p[i + 1], p[i + 2]])) outside += 1;
  }
  assert.ok(outside > 0, "a clipped frustum must reject some vertices");
});

test("empty geometry yields no frustum instead of a bogus matrix", () => {
  assert.equal(buildKeyShadowFrustum(new Float32Array(0), FOYER_KEY_LIGHT.position), null);
});

test("the shadow pass has casters: prop indices exist after the room shell", () => {
  const props = mesh.indices.length - mesh.environmentIndexCount;
  assert.ok(props > 0, `expected prop triangles after the shell, got ${props} indices`);
  assert.equal(mesh.indices.length % 3, 0, "index count is whole triangles");
});

test("negative: the shell alone is not treated as a caster set", () => {
  const shellOnly = mesh.environmentIndexCount;
  assert.ok(mesh.indices.length > shellOnly, "shell-only geometry would leave no casters");
});
