// Runtime loader for the Blender-authored foyer architecture (assets/models/foyer_architecture.glb).
//
// Renderer: Three.js r160 (vendored, MIT) with GLTFLoader. It renders the GLB architecture and the
// five physical-object meshes in one depth-tested scene. Physical objects are built by
// foyerEnvironment3d.mjs (buildObjectMesh) and converted to BufferGeometry here.
//
// Honesty rules: this module reports 'loaded' only after the asset passes identity checks. Any
// load, parse, identity or WebGL failure is reported as 'failed:<reason>' so the caller can switch
// to the procedural fallback and label it as such.
import * as THREE from 'three';
import { GLTFLoader } from '../vendor/three/examples/jsm/loaders/GLTFLoader.js';
import { FOYER_PROPS, FOYER_DISCOVERY_MODELS } from './foyerProps.mjs';
import { investigationView } from './investigationCamera.mjs';
import {
  FOYER_CAMERA,
  FOYER_KEY_LIGHT,
  FOYER_FILL_LIGHT,
  FOYER_PHYSICAL_OBJECTS,
  buildObjectMesh,
  defaultObjectPlacements,
} from './foyerEnvironment3d.mjs';

export const FOYER_GLB_URL = './assets/models/foyer_architecture.glb';
// Asset identity, from scripts/blender/build_foyer_architecture.py output (11 material meshes, 7 PNG textures).
export const FOYER_GLB_EXPECTED = Object.freeze({
  meshes: 11,
  textures: 7,
  bounds: { min: [-4.2, -0.1, -5.3], max: [4.2, 4.35, 4.5] },
  boundsTolerance: 0.06,
});

// Furnishing configuration lives in foyerProps.mjs (no three import, so the visibility tests can use it).
export { FOYER_PROPS } from './foyerProps.mjs';

// SHA-256 of the architecture binary (sha256sum). Identity is decided by these bytes; the mesh,
// texture and bounds checks are secondary and cannot establish identity on their own.
export const FOYER_GLB_DIGESTS = Object.freeze({
  architecture: 'a69173f29935120581e7aa3b3b4d50406392c3cb3ce95d06959139b2ebb91b01',
});

async function sha256Hex(buffer) {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle) throw new Error('identity: crypto.subtle unavailable, so the asset digest cannot be verified');
  const digest = await subtle.digest('SHA-256', buffer);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

const srgbToLinear = (c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4));

function failedStub(reason) {
  return {
    rendererMode: 'three-glb',
    failure: reason,
    isReady: () => false,
    stats: () => ({ rendererMode: 'three-glb', loaded: false, failure: reason }),
    setLantern() {},
    setPlacements() {},
    setFound() {},
    setPan() {},
    view() { return null; },
    render() { return false; },
    dispose() {},
  };
}

export function createFoyerGlbEnvironment(canvas, options = {}) {
  const url = options.url || FOYER_GLB_URL;
  const emit = (s) => { try { options.onStatus?.(s); } catch { /* listeners must not break rendering */ } };

  let renderer = null;
  try {
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: false, powerPreference: 'default' });
  } catch (err) {
    const reason = `webgl-unavailable (${err && err.message ? err.message : 'no context'})`;
    emit(`failed:${reason}`);
    return failedStub(reason);
  }
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setClearColor(0x08060f, 1);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(FOYER_CAMERA.fovY * 180 / Math.PI, 2, FOYER_CAMERA.near, FOYER_CAMERA.far);
  camera.position.set(...FOYER_CAMERA.eye);
  camera.lookAt(...FOYER_CAMERA.target);

  // Lighting approximates the runtime's warm key and cool fill. Intensities are for Three's physical
  // units (decay 2), tuned for readability rather than to reproduce the rejected procedural shader.
  const hemi = new THREE.HemisphereLight(0x4a4a66, 0x1a1210, 0.9);
  const key = new THREE.PointLight(new THREE.Color(...FOYER_KEY_LIGHT.color), 0, 0, 2);
  key.position.set(...FOYER_KEY_LIGHT.position);
  const fill = new THREE.PointLight(new THREE.Color(...FOYER_FILL_LIGHT.color), 0, 0, 2);
  fill.position.set(...FOYER_FILL_LIGHT.position);
  scene.add(hemi, key, fill);
  const KEY_INTENSITY = 46 * FOYER_KEY_LIGHT.power;
  const FILL_INTENSITY = 14 * FOYER_FILL_LIGHT.power;
  key.intensity = KEY_INTENSITY;
  fill.intensity = FILL_INTENSITY;

  let archRoot = null;
  const objectGroups = {};
  let discoveryRoots = {};
  let placements = defaultObjectPlacements();
  let found = new Set();
  let lanternOn = false;
  let loaded = false;
  let lost = false;
  let disposed = false;
  let failure = null;
  const info = { meshes: 0, primitives: 0, triangles: 0, textures: [], bounds: null, bytes: 0, props: {}, clock: null, discoveries: {} };

  const applyLight = () => { key.intensity = KEY_INTENSITY * (lanternOn ? 1.5 : 1); };

  const checkIdentity = (gltfScene) => {
    const meshes = [];
    const textures = new Set();
    gltfScene.traverse((o) => {
      if (!o.isMesh) return;
      meshes.push(o);
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) if (m && m.map) textures.add(m.map);
    });
    info.meshes = meshes.length;
    info.primitives = meshes.length;
    info.triangles = meshes.reduce((n, m) => n + (m.geometry.index ? m.geometry.index.count : m.geometry.attributes.position.count) / 3, 0);
    info.textures = [...textures].map((t) => ({ width: t.image?.width || 0, height: t.image?.height || 0, colorSpace: t.colorSpace }));
    const box = new THREE.Box3().setFromObject(gltfScene);
    info.bounds = { min: box.min.toArray().map((v) => +v.toFixed(3)), max: box.max.toArray().map((v) => +v.toFixed(3)) };
    if (meshes.length !== FOYER_GLB_EXPECTED.meshes) return `identity: expected ${FOYER_GLB_EXPECTED.meshes} meshes, got ${meshes.length}`;
    if (info.textures.length !== FOYER_GLB_EXPECTED.textures) return `identity: expected ${FOYER_GLB_EXPECTED.textures} textures, got ${info.textures.length}`;
    if (info.textures.some((t) => !t.width || !t.height)) return 'identity: texture image not decoded';
    const tol = FOYER_GLB_EXPECTED.boundsTolerance;
    for (let i = 0; i < 3; i += 1) {
      if (Math.abs(box.min.getComponent(i) - FOYER_GLB_EXPECTED.bounds.min[i]) > tol) return `identity: min bound axis ${i} ${box.min.getComponent(i).toFixed(3)}`;
      if (Math.abs(box.max.getComponent(i) - FOYER_GLB_EXPECTED.bounds.max[i]) > tol) return `identity: max bound axis ${i} ${box.max.getComponent(i).toFixed(3)}`;
    }
    return null;
  };

  const buildObjects = () => {
    for (const id of FOYER_PHYSICAL_OBJECTS) {
      const group = new THREE.Group();
      const model = discoveryRoots[id];
      if (model) {
        // Blender model with its canonical id (digest and bounds already verified).
        group.add(model);
      } else {
        // Procedural fallback for an object without a model (used only if the model set is absent).
        const m = buildObjectMesh(id);
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.BufferAttribute(m.positions, 3));
        geo.setAttribute('normal', new THREE.BufferAttribute(m.normals, 3));
        // Builder colours are display values; Three expects linear vertex colours.
        const lin = new Float32Array(m.colors.length);
        for (let i = 0; i < m.colors.length; i += 1) lin[i] = srgbToLinear(m.colors[i]);
        geo.setAttribute('color', new THREE.BufferAttribute(lin, 3));
        geo.setIndex(new THREE.BufferAttribute(m.indices, 1));
        const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.15 });
        group.add(new THREE.Mesh(geo, mat));
      }
      scene.add(group);
      objectGroups[id] = group;
    }
    for (const [id, p] of Object.entries(placements)) objectGroups[id]?.position.set(...p);
  };

  let cameraPan = 0;
  let lastView = investigationView(2, 0);
  const resize = () => {
    const dpr = Math.min(2, (typeof window !== 'undefined' && window.devicePixelRatio) || 1);
    const cssW = canvas.clientWidth || 1000;
    const cssH = canvas.clientHeight || 500;
    renderer.setPixelRatio(dpr);
    renderer.setSize(cssW, cssH, false);
    const aspect = cssW / cssH;
    // The shared investigation view: landscape is the authored camera; portrait keeps the same field and
    // distance and trucks sideways by the pan. The same view drives the procedural renderer and the SVG hotspots.
    const view = investigationView(aspect, cameraPan);
    lastView = view;
    camera.aspect = aspect;
    camera.fov = view.fovY * 180 / Math.PI;
    camera.position.set(...view.eye);
    camera.lookAt(...view.target);
    camera.updateProjectionMatrix();
  };

  const checkBox = (root, expected, label) => {
    const box = new THREE.Box3().setFromObject(root);
    const tol = expected.boundsTolerance;
    for (let i = 0; i < 3; i += 1) {
      if (Math.abs(box.min.getComponent(i) - expected.bounds.min[i]) > tol) return `identity: ${label} min bound axis ${i} ${box.min.getComponent(i).toFixed(3)}`;
      if (Math.abs(box.max.getComponent(i) - expected.bounds.max[i]) > tol) return `identity: ${label} max bound axis ${i} ${box.max.getComponent(i).toFixed(3)}`;
    }
    return null;
  };

  const checkProp = (gltfScene, spec) => {
    let meshCount = 0;
    const textures = new Set();
    gltfScene.traverse((o) => {
      if (!o.isMesh) return;
      meshCount += 1;
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) if (m && m.map) textures.add(m.map);
    });
    if (meshCount !== spec.meshes) return `identity: ${spec.id} expected ${spec.meshes} meshes, got ${meshCount}`;
    if (textures.size !== spec.textures) return `identity: ${spec.id} expected ${spec.textures} textures, got ${textures.size}`;
    const reason = checkBox(gltfScene, { bounds: spec.bounds, boundsTolerance: spec.boundsTolerance ?? 0.06 }, spec.id);
    if (reason) return reason;
    info.props[spec.id] = { meshes: meshCount, textures: textures.size, offset: [...spec.offset] };
    return null;
  };

  // Fetch the exact bytes, verify their digest, then parse them. Failures are labelled 'load:' (fetch,
  // parse) or 'identity:' (digest), so callers and tests can tell them apart.
  const fetchVerified = async (assetUrl, digest) => {
    let res;
    try { res = await fetch(assetUrl); } catch (err) { throw new Error(`load: ${err && err.message ? err.message : 'fetch failed'}`); }
    if (!res.ok) throw new Error(`load: HTTP ${res.status} for ${assetUrl}`);
    const buffer = await res.arrayBuffer();
    info.bytes = buffer.byteLength;
    const hex = await sha256Hex(buffer);
    if (hex !== digest) throw new Error(`identity: digest mismatch (got ${hex.slice(0, 12)}…, expected ${digest.slice(0, 12)}…)`);
    return buffer;
  };
  const parseGlb = (buffer) => new Promise((resolve, reject) => {
    new GLTFLoader().parse(buffer, '', resolve, (err) => reject(new Error(`load: parse ${err && err.message ? err.message : String(err)}`)));
  });
  const fail = (reason) => {
    if (disposed) return;
    failure = reason;
    emit(`failed:${reason}`);
  };

  (async () => {
    try {
      const archGltf = await parseGlb(await fetchVerified(url, FOYER_GLB_DIGESTS.architecture));
      if (disposed) return;
      const archReason = checkIdentity(archGltf.scene);
      if (archReason) return fail(archReason);
      const propRoots = [];
      for (const spec of FOYER_PROPS) {
        const gltf = await parseGlb(await fetchVerified(spec.url, spec.digest));
        if (disposed) return;
        const reason = checkProp(gltf.scene, spec);
        if (reason) return fail(reason);
        gltf.scene.position.set(...spec.offset);
        propRoots.push(gltf.scene);
      }
      discoveryRoots = {};
      for (const spec of FOYER_DISCOVERY_MODELS) {
        const gltf = await parseGlb(await fetchVerified(spec.url, spec.digest));
        if (disposed) return;
        const reason = checkProp(gltf.scene, spec);
        if (reason) return fail(reason);
        discoveryRoots[spec.id] = gltf.scene;
        let discMeshes = 0;
        gltf.scene.traverse((o) => { if (o.isMesh) discMeshes += 1; });
        info.discoveries[spec.id] = { digest: spec.digest, meshes: discMeshes };
      }
      if (disposed) return;
      info.clock = info.props.clock || null;
      archRoot = archGltf.scene;
      scene.add(archRoot, ...propRoots);
      buildObjects();
      loaded = true;
      emit('loaded');
    } catch (err) {
      const msg = err && err.message ? err.message : String(err);
      fail(/^(load|identity):/.test(msg) ? msg : `load: ${msg}`);
    }
  })();

  const onLost = (e) => {
    e.preventDefault();
    lost = true;
    emit('context-lost');
  };
  const onRestored = () => {
    lost = false;
    renderer.resetState();
    // Three.js keeps GPU handles on the old context; dispose them so the next frame re-uploads
    // geometry, textures and programs to the restored context.
    scene.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      const mats = Array.isArray(o.material) ? o.material : [o.material];
      for (const m of mats) {
        if (!m) continue;
        if (m.map && m.map.isTexture) m.map.dispose();
        m.dispose();
      }
    });
    emit('restored');
  };
  canvas.addEventListener('webglcontextlost', onLost);
  canvas.addEventListener('webglcontextrestored', onRestored);

  // Found objects glow: the highlight is added to each material's own emissive, for models and fallbacks alike.
  const applyFound = () => {
    for (const id of FOYER_PHYSICAL_OBJECTS) {
      const g = objectGroups[id];
      if (!g) continue;
      const on = found.has(id);
      g.traverse((o) => {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const mat of mats) {
          if (!mat || !mat.emissive) continue;
          if (!mat.userData.baseEmissive) mat.userData.baseEmissive = mat.emissive.clone();
          const b = mat.userData.baseEmissive;
          // Found: a restrained warm lift (static, so reduced motion is unaffected). The dial must stay readable.
          mat.emissive.setRGB(b.r + (on ? 0.16 : 0), b.g + (on ? 0.12 : 0), b.b + (on ? 0.04 : 0));
        }
      });
    }
  };

  return {
    rendererMode: 'three-glb',
    isReady: () => loaded && !lost && !disposed && !failure,
    stats: () => ({
      rendererMode: 'three-glb',
      loaded,
      failure,
      url,
      ...info,
      lost,
      foundIds: [...found],
      drawCallsLastFrame: renderer.info.render.calls,
      trianglesLastFrame: renderer.info.render.triangles,
    }),
    setLantern(on) {
      lanternOn = !!on;
      applyLight();
      if (!lost) this.render();
    },
    setPlacements(map) {
      placements = { ...placements, ...map };
      for (const [id, p] of Object.entries(map)) objectGroups[id]?.position.set(...p);
    },
    setFound(ids) {
      found = new Set(ids);
      applyFound();
    },
    /** Investigation camera pan in world units; clamped to the view's pan limit on the next frame. */
    setPan(pan) {
      cameraPan = Number.isFinite(pan) ? pan : 0;
      if (loaded && !lost && !disposed && !failure) this.render();
    },
    /** The view used on the last frame (eye, target, aspect, clamped pan). */
    view() { return lastView; },
    render() {
      if (!loaded || lost || disposed || failure) return false;
      resize();
      applyLight();
      renderer.render(scene, camera);
      return true;
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      canvas.removeEventListener('webglcontextlost', onLost);
      canvas.removeEventListener('webglcontextrestored', onRestored);
      scene.traverse((o) => {
        if (o.geometry) o.geometry.dispose();
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          if (!m) continue;
          for (const k of Object.keys(m)) if (m[k] && m[k].isTexture) m[k].dispose();
          m.dispose();
        }
      });
      renderer.dispose();
      renderer.forceContextLoss?.();
    },
  };
}
