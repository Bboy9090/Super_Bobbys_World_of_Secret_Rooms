// Investigation camera: landscape is unchanged, portrait pans without stretching, and projection is exact.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BASE_CAMERA, LANDSCAPE_ASPECT, PAN_LIMIT, clampPan, investigationView, isPortraitAspect,
  projectToViewBox, viewBoxHeight, viewProjection,
} from '../src/investigationCamera.mjs';

test('landscape (2:1) is exactly the authored camera with no pan', () => {
  const v = investigationView(LANDSCAPE_ASPECT, 1.7);
  assert.equal(v.pan, 0, 'landscape ignores pan');
  assert.deepEqual(v.eye, [...BASE_CAMERA.eye]);
  assert.deepEqual(v.target, [...BASE_CAMERA.target]);
  assert.equal(v.fovY, BASE_CAMERA.fovY);
  assert.equal(viewBoxHeight(LANDSCAPE_ASPECT), 500);
});

test('portrait pan is clamped to PAN_LIMIT and moves eye and target together (no rotation)', () => {
  assert.equal(clampPan(0.75, 99), PAN_LIMIT);
  assert.equal(clampPan(0.75, -99), -PAN_LIMIT);
  assert.equal(clampPan(0.75, NaN), 0);
  const v = investigationView(0.75, 1);
  assert.equal(v.eye[0] - BASE_CAMERA.eye[0], v.target[0] - BASE_CAMERA.target[0], 'same x shift for eye and target');
  assert.equal(v.fovY, BASE_CAMERA.fovY, 'vertical field of view is unchanged, so objects keep their scale');
  assert.equal(viewBoxHeight(0.75), 1000 / 0.75);
});

test('portrait stage classification', () => {
  assert.equal(isPortraitAspect(0.75), true);
  assert.equal(isPortraitAspect(2), false);
  assert.equal(isPortraitAspect(1.5), false, 'the boundary is exclusive');
});

test('a world point at the view centre projects to the centre of the viewBox at pan 0', () => {
  const v = investigationView(0.75, 0);
  const p = projectToViewBox([0, 0.92, -1], v);
  assert.ok(p, 'point in front of the camera');
  assert.ok(Math.abs(p.x - 500) < 1e-6, `x ${p.x}`);
});
