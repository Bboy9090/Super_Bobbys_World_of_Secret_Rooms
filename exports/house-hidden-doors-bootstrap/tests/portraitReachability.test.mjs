// Every foyer anchor (the New Game+ pool and the authored hotspot anchors) must be reachable on the portrait
// 3:4 stage by the camera pan, within PAN_LIMIT, with the point well inside the viewBox.
import test from 'node:test';
import assert from 'node:assert/strict';
import { FOYER_ANCHOR_POOL, projectFoyerPoint } from '../src/foyerEnvironment3d.mjs';
import { PAN_LIMIT, PAN_STEP, PORTRAIT_STAGE_ASPECT } from '../src/investigationCamera.mjs';

const MARGIN = 100; // viewBox units (of 1000): keep the anchor clear of the frame edge
function inFrame(p) {
  const h = 1000 / PORTRAIT_STAGE_ASPECT;
  return p.x >= MARGIN && p.x <= 1000 - MARGIN && p.y >= MARGIN && p.y <= h - MARGIN;
}

test('every foyer anchor is reachable by pan on the portrait 3:4 stage', () => {
  const unreachable = [];
  for (const [name, world] of Object.entries(FOYER_ANCHOR_POOL)) {
    let found = null;
    for (let pan = -PAN_LIMIT; pan <= PAN_LIMIT + 1e-9; pan += PAN_STEP) {
      if (inFrame(projectFoyerPoint(world, PORTRAIT_STAGE_ASPECT, pan))) { found = pan; break; }
    }
    if (found === null) unreachable.push(name);
  }
  assert.deepEqual(unreachable, [], `anchors with no pan in ±${PAN_LIMIT} that frames them`);
});
