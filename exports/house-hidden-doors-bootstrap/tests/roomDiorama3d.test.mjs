import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ROOM_GLB_ASSETS, createRoomDiorama3D, parseGlbMesh, describeGlbAssetState } from '../src/roomDiorama3d.mjs';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const BASE_DIR = path.resolve(__dirname, '..');

test('all sculpted room GLB relic assets parse cleanly with valid triangles, unit normals & bounds', () => {
  const uniqueRelPaths = [...new Set(Object.values(ROOM_GLB_ASSETS))];
  assert.equal(uniqueRelPaths.length, 4);

  for (const rel of uniqueRelPaths) {
    const raw = fs.readFileSync(path.resolve(BASE_DIR, rel));
    const mesh = parseGlbMesh(raw);
    const vertCount = mesh.positions.length / 3;
    assert.ok(vertCount > 24, `${rel} should have sculpted vertex detail`);
    assert.equal(mesh.normals.length, mesh.positions.length);
    assert.ok(mesh.indices.length > 0 && mesh.indices.length % 3 === 0);
    assert.equal(mesh.baseColorFactor.length, 4);
    for (let i = 0; i < mesh.indices.length; i += 1) {
      assert.ok(mesh.indices[i] < vertCount, `${rel} index out of vertex bounds`);
    }
    for (let i = 0; i < vertCount; i += 1) {
      const len = Math.hypot(mesh.normals[i * 3], mesh.normals[i * 3 + 1], mesh.normals[i * 3 + 2]);
      assert.ok(Math.abs(len - 1) < 1e-3, `${rel} normal at ${i} not unit length: ${len}`);
    }
    assert.ok(mesh.bounds.max[0] > mesh.bounds.min[0]);
    assert.ok(mesh.bounds.max[1] > mesh.bounds.min[1]);
    assert.ok(mesh.bounds.max[2] > mesh.bounds.min[2]);
  }
});

test('negative controls: parseGlbMesh rejects corrupted magic bytes, wrong version, and truncated chunks', () => {
  const sample = fs.readFileSync(path.resolve(BASE_DIR, ROOM_GLB_ASSETS.foyer));

  const badMagic = new Uint8Array(sample);
  badMagic[0] = 0x58;
  assert.throws(() => parseGlbMesh(badMagic), /Invalid GLB magic/);

  const badVersion = new Uint8Array(sample);
  new DataView(badVersion.buffer).setUint32(4, 1, true);
  assert.throws(() => parseGlbMesh(badVersion), /Unsupported GLB version/);

  assert.throws(() => parseGlbMesh(sample.subarray(0, 64)), /Truncated GLB chunk|Invalid GLB length/);
});

test('createRoomDiorama3D degrades safely without WebGL and renders cleanly with WebGL', () => {
  assert.equal(createRoomDiorama3D(null), null);
  assert.equal(createRoomDiorama3D({ getContext: () => null }), null);

  let draws = 0;
  const fakeGl = {
    VERTEX_SHADER: 1,
    FRAGMENT_SHADER: 2,
    COMPILE_STATUS: 3,
    LINK_STATUS: 4,
    ARRAY_BUFFER: 5,
    ELEMENT_ARRAY_BUFFER: 6,
    STATIC_DRAW: 7,
    DEPTH_TEST: 8,
    CULL_FACE: 9,
    COLOR_BUFFER_BIT: 16384,
    DEPTH_BUFFER_BIT: 256,
    FLOAT: 5126,
    UNSIGNED_SHORT: 5123,
    TRIANGLES: 4,
    createShader: () => ({}),
    shaderSource: () => {},
    compileShader: () => {},
    getShaderParameter: () => true,
    deleteShader: () => {},
    createProgram: () => ({}),
    attachShader: () => {},
    linkProgram: () => {},
    getProgramParameter: () => true,
    deleteProgram: () => {},
    getAttribLocation: (_p, n) => (n === 'aPos' ? 0 : 1),
    getUniformLocation: (_p, n) => ({ n }),
    createBuffer: () => ({}),
    bindBuffer: () => {},
    bufferData: () => {},
    deleteBuffer: () => {},
    enableVertexAttribArray: () => {},
    vertexAttribPointer: () => {},
    viewport: () => {},
    enable: () => {},
    clearColor: () => {},
    clear: () => {},
    useProgram: () => {},
    uniformMatrix4fv: () => {},
    uniform3fv: () => {},
    uniform1f: () => {},
    drawElements: () => { draws += 1; },
    isContextLost: () => false,
  };

  const diorama = createRoomDiorama3D({
    width: 320,
    height: 140,
    getContext: (kind) => (kind === 'webgl' ? fakeGl : null),
  });
  assert.ok(diorama && diorama.isWebGL);
  assert.equal(diorama.render('foyer', 1.2, true), true);
  assert.equal(draws, 1);
  diorama.dispose();
});

test('caption reports a loaded sculpted GLB only when the asset actually loaded', () => {
  assert.equal(describeGlbAssetState({ status: 'loaded' }), 'Sculpted GLB loaded');
});

test('caption reports fallback and reason when a GLB fails (negative case: never claims loaded)', () => {
  const text = describeGlbAssetState({ status: 'failed', reason: 'HTTP 404' });
  assert.match(text, /failed to load/);
  assert.match(text, /HTTP 404/);
  assert.match(text, /fallback box/);
  assert.doesNotMatch(text, /Sculpted GLB loaded/);
});

test('caption stays in loading state until an outcome is recorded (no implied success)', () => {
  assert.equal(describeGlbAssetState(undefined), 'Sculpted GLB loading…');
  assert.equal(describeGlbAssetState({ status: 'loading' }), 'Sculpted GLB loading…');
  assert.doesNotMatch(describeGlbAssetState({ status: 'loading' }), /loaded/);
});

test('GLB parser rejects non-GLB bytes instead of returning a mesh (negative case)', () => {
  assert.throws(() => parseGlbMesh(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]).buffer));
});
