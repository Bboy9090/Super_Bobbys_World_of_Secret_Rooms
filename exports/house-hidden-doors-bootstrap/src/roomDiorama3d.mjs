// Zero-dependency offline WebGL 3D relic diorama renderer for Bobby's House of Hidden Doors.

export const ROOM_GLB_ASSETS = Object.freeze({
  foyer: './assets/models/foyer_grandfather_clock.glb',
  library: './assets/models/library_secret_bookshelf_latch.glb',
  'basement-landing': './assets/models/workshop_brass_combination_dial.glb',
  workshop: './assets/models/workshop_brass_combination_dial.glb',
  'hidden-wing': './assets/models/library_secret_bookshelf_latch.glb',
  attic: './assets/models/attic_heirloom_lantern_chest.glb',
});

export function parseGlbMesh(arrayBuffer) {
  const bytes =
    arrayBuffer instanceof ArrayBuffer
      ? new Uint8Array(arrayBuffer)
      : ArrayBuffer.isView(arrayBuffer)
        ? new Uint8Array(arrayBuffer.buffer, arrayBuffer.byteOffset, arrayBuffer.byteLength)
        : null;
  if (!bytes || bytes.byteLength < 28) {
    throw new Error('Invalid GLB buffer: too small');
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const magic = view.getUint32(0, true);
  if (magic !== 0x46546c67) {
    throw new Error(`Invalid GLB magic: 0x${magic.toString(16)}`);
  }
  const version = view.getUint32(4, true);
  if (version !== 2) {
    throw new Error(`Unsupported GLB version: ${version}`);
  }
  const totalLength = view.getUint32(8, true);
  if (totalLength > bytes.byteLength || totalLength < 28) {
    throw new Error('Invalid GLB length header');
  }

  let offset = 12;
  let gltf = null;
  let binBytes = null;
  while (offset + 8 <= totalLength) {
    const chunkLen = view.getUint32(offset, true);
    const chunkType = view.getUint32(offset + 4, true);
    offset += 8;
    if (offset + chunkLen > totalLength) {
      throw new Error('Truncated GLB chunk');
    }
    const chunkSlice = bytes.subarray(offset, offset + chunkLen);
    if (chunkType === 0x4e4f534a) {
      gltf = JSON.parse(new TextDecoder().decode(chunkSlice));
    } else if (chunkType === 0x004e4942) {
      binBytes = chunkSlice;
    }
    offset += chunkLen;
  }

  if (!gltf || !binBytes || !Array.isArray(gltf.meshes) || gltf.meshes.length === 0) {
    throw new Error('GLB missing JSON/BIN chunks or meshes');
  }

  const readAccessor = (accIndex) => {
    const acc = gltf.accessors?.[accIndex];
    if (!acc) throw new Error(`Missing GLB accessor ${accIndex}`);
    const bv = gltf.bufferViews?.[acc.bufferView];
    if (!bv) throw new Error(`Missing GLB bufferView ${acc.bufferView}`);
    const compCount = acc.type === 'VEC3' ? 3 : acc.type === 'VEC2' ? 2 : 1;
    const compSize = acc.componentType === 5126 || acc.componentType === 5125 ? 4 : acc.componentType === 5123 ? 2 : 1;
    const baseOffset = (bv.byteOffset || 0) + (acc.byteOffset || 0);
    const stride = bv.byteStride || compCount * compSize;
    if (baseOffset + acc.count * stride > binBytes.byteLength) {
      throw new Error('GLB accessor out of BIN buffer bounds');
    }
    const binView = new DataView(binBytes.buffer, binBytes.byteOffset, binBytes.byteLength);
    const out = acc.componentType === 5126 ? new Float32Array(acc.count * compCount) : new Uint16Array(acc.count * compCount);
    for (let i = 0; i < acc.count; i += 1) {
      const elemOffset = baseOffset + i * stride;
      for (let c = 0; c < compCount; c += 1) {
        if (acc.componentType === 5126) {
          const val = binView.getFloat32(elemOffset + c * 4, true);
          if (!Number.isFinite(val)) throw new Error('Non-finite float in GLB accessor');
          out[i * compCount + c] = val;
        } else if (acc.componentType === 5123) {
          out[i * compCount + c] = binView.getUint16(elemOffset + c * 2, true);
        } else if (acc.componentType === 5125) {
          const v32 = binView.getUint32(elemOffset + c * 4, true);
          if (v32 > 65535) throw new Error('Uint32 GLB index exceeds WebGL UNSIGNED_SHORT limit');
          out[i * compCount + c] = v32;
        } else if (acc.componentType === 5121) {
          out[i * compCount + c] = binView.getUint8(elemOffset + c);
        } else {
          throw new Error(`Unsupported GLB componentType: ${acc.componentType}`);
        }
      }
    }
    return out;
  };

  const posParts = [];
  const normParts = [];
  const idxParts = [];
  let vertBase = 0;
  let baseColorFactor = [1, 1, 1, 1];

  for (const prim of gltf.meshes[0].primitives || []) {
    if (prim.attributes?.POSITION === undefined || prim.indices === undefined) {
      throw new Error('GLB primitive missing POSITION or indices');
    }
    const pos = readAccessor(prim.attributes.POSITION);
    const vertCount = pos.length / 3;
    const norm = prim.attributes.NORMAL !== undefined ? readAccessor(prim.attributes.NORMAL) : new Float32Array(pos.length);
    const idx = readAccessor(prim.indices);
    if (prim.material !== undefined && gltf.materials?.[prim.material]?.pbrMetallicRoughness?.baseColorFactor) {
      baseColorFactor = [...gltf.materials[prim.material].pbrMetallicRoughness.baseColorFactor];
    }
    posParts.push(pos);
    normParts.push(norm);
    for (let i = 0; i < idx.length; i += 1) {
      idxParts.push(vertBase + idx[i]);
    }
    vertBase += vertCount;
  }

  const positions = new Float32Array(vertBase * 3);
  const normals = new Float32Array(vertBase * 3);
  let cursor = 0;
  for (let i = 0; i < posParts.length; i += 1) {
    positions.set(posParts[i], cursor);
    normals.set(normParts[i], cursor);
    cursor += posParts[i].length;
  }
  const min = [Infinity, Infinity, Infinity];
  const max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < vertBase; i += 1) {
    for (let k = 0; k < 3; k += 1) {
      const v = positions[i * 3 + k];
      if (v < min[k]) min[k] = v;
      if (v > max[k]) max[k] = v;
    }
  }
  return {
    positions,
    normals,
    indices: new Uint16Array(idxParts),
    baseColorFactor,
    bounds: { min, max },
  };
}

function createFallbackBoxMesh() {
  const p = [
    -0.4, -0.4, 0.4, 0.4, -0.4, 0.4, 0.4, 0.4, 0.4, -0.4, 0.4, 0.4,
    0.4, -0.4, -0.4, -0.4, -0.4, -0.4, -0.4, 0.4, -0.4, 0.4, 0.4, -0.4,
    -0.4, 0.4, 0.4, 0.4, 0.4, 0.4, 0.4, 0.4, -0.4, -0.4, 0.4, -0.4,
    -0.4, -0.4, -0.4, 0.4, -0.4, -0.4, 0.4, -0.4, 0.4, -0.4, -0.4, 0.4,
    0.4, -0.4, 0.4, 0.4, -0.4, -0.4, 0.4, 0.4, -0.4, 0.4, 0.4, 0.4,
    -0.4, -0.4, -0.4, -0.4, -0.4, 0.4, -0.4, 0.4, 0.4, -0.4, 0.4, -0.4,
  ];
  const n = [
    0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1,
    0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1,
    0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0,
    0, -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0,
    1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0,
    -1, 0, 0, -1, 0, 0, -1, 0, 0, -1, 0, 0,
  ];
  const idx = [];
  for (let f = 0; f < 6; f += 1) {
    const o = f * 4;
    idx.push(o, o + 1, o + 2, o, o + 2, o + 3);
  }
  return {
    positions: new Float32Array(p),
    normals: new Float32Array(n),
    indices: new Uint16Array(idx),
    baseColorFactor: [0.85, 0.65, 0.35, 1],
  };
}

function perspectiveMat4(fovRad, aspect, near, far) {
  const f = 1 / Math.tan(fovRad / 2);
  const nf = 1 / (near - far);
  return new Float32Array([
    f / aspect, 0, 0, 0,
    0, f, 0, 0,
    0, 0, (far + near) * nf, -1,
    0, 0, 2 * far * near * nf, 0,
  ]);
}

function modelTurnMat4(yaw, tz = -2.4, ty = -0.15) {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return new Float32Array([
    c, 0, -s, 0,
    0, 1, 0, 0,
    s, 0, c, 0,
    0, ty, tz, 1,
  ]);
}

const VERT_SRC = `
attribute vec3 aPos;
attribute vec3 aNormal;
uniform mat4 uProj;
uniform mat4 uModel;
varying vec3 vNormal;
void main() {
  vNormal = mat3(uModel[0].xyz, uModel[1].xyz, uModel[2].xyz) * aNormal;
  gl_Position = uProj * (uModel * vec4(aPos, 1.0));
}
`;

const FRAG_SRC = `
#ifdef GL_FRAGMENT_PRECISION_HIGH
precision highp float;
#else
precision mediump float;
#endif
varying vec3 vNormal;
uniform vec3 uBaseColor;
uniform float uLanternBoost;
void main() {
  vec3 N = normalize(vNormal);
  vec3 L = normalize(vec3(0.55, 0.85, 0.65));
  float ndl = max(dot(N, L), 0.0);
  float hemi = 0.5 + 0.5 * N.y;
  vec3 ambient = mix(vec3(0.14, 0.16, 0.28), vec3(0.38, 0.42, 0.58), hemi);
  vec3 key = vec3(1.08, 0.94, 0.72) * ndl * (0.78 + uLanternBoost * 0.32);
  gl_FragColor = vec4(uBaseColor * (ambient + key), 1.0);
}
`;

export function describeGlbAssetState(state) {
  if (state && state.status === 'loaded') return 'Sculpted GLB loaded';
  if (state && state.status === 'context-lost') return 'Renderer context lost — relic preview paused';
  if (state && state.status === 'failed') {
    return `Sculpted GLB failed to load (${state.reason || 'unknown error'}) — showing fallback box`;
  }
  return 'Sculpted GLB loading…';
}

export function createRoomDiorama3D(canvas, options = {}) {
  if (!canvas || typeof canvas.getContext !== 'function') return null;
  let gl = null;
  try {
    gl = canvas.getContext('webgl', { antialias: true, alpha: false, depth: true })
      || canvas.getContext('experimental-webgl', { antialias: true, alpha: false, depth: true });
  } catch {
    gl = null;
  }
  if (!gl) return null;

  const compile = (type, src) => {
    const s = gl.createShader(type);
    if (!s) return null;
    gl.shaderSource(s, src);
    gl.compileShader(s);
    if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
      gl.deleteShader(s);
      return null;
    }
    return s;
  };
  // The program is rebuilt after a context restore, so keep it reconstructible.
  let program = null;
  let loc = null;
  const buildProgram = () => {
    const vs = compile(gl.VERTEX_SHADER, VERT_SRC);
    const fs = compile(gl.FRAGMENT_SHADER, FRAG_SRC);
    if (!vs || !fs) return false;
    const p = gl.createProgram();
    if (!p) return false;
    gl.attachShader(p, vs);
    gl.attachShader(p, fs);
    gl.linkProgram(p);
    gl.deleteShader(vs);
    gl.deleteShader(fs);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) {
      gl.deleteProgram(p);
      return false;
    }
    program = p;
    loc = {
      aPos: gl.getAttribLocation(p, 'aPos'),
      aNormal: gl.getAttribLocation(p, 'aNormal'),
      uProj: gl.getUniformLocation(p, 'uProj'),
      uModel: gl.getUniformLocation(p, 'uModel'),
      uBaseColor: gl.getUniformLocation(p, 'uBaseColor'),
      uLanternBoost: gl.getUniformLocation(p, 'uLanternBoost'),
    };
    return true;
  };
  if (!buildProgram()) return null;

  const upload = (mesh) => {
    const vboPos = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vboPos);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.positions, gl.STATIC_DRAW);

    const vboNorm = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vboNorm);
    gl.bufferData(gl.ARRAY_BUFFER, mesh.normals, gl.STATIC_DRAW);

    const ibo = gl.createBuffer();
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, mesh.indices, gl.STATIC_DRAW);

    return {
      vboPos,
      vboNorm,
      ibo,
      count: mesh.indices.length,
      color: mesh.baseColorFactor ? mesh.baseColorFactor.slice(0, 3) : [0.85, 0.65, 0.35],
    };
  };

  const cpuMeshes = { fallback: createFallbackBoxMesh() };
  let gpuMeshes = {};
  const rebuildGpu = () => {
    gpuMeshes = {};
    for (const [key, mesh] of Object.entries(cpuMeshes)) gpuMeshes[key] = upload(mesh);
  };
  rebuildGpu();
  const assetStates = {};
  let disposed = false;
  const notify = () => {
    try { options.onAssetState?.(); } catch { /* caller UI errors must not break rendering */ }
  };

  // A lost WebGL context invalidates every GPU resource here; restore rebuilds them.
  let rendererLost = false;
  if (typeof canvas.addEventListener === 'function') {
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      rendererLost = true;
      notify();
    }, false);
    canvas.addEventListener('webglcontextrestored', () => {
      // Rebuild the program and re-upload every asset that was loaded before the loss.
      if (buildProgram()) {
        rebuildGpu();
        rendererLost = false;
      }
      notify();
    }, false);
  }

  if (typeof window !== 'undefined' && typeof fetch === 'function') {
    const uniqueUrls = [...new Set(Object.values(ROOM_GLB_ASSETS))];
    for (const url of uniqueUrls) {
      assetStates[url] = { status: 'loading' };
      const fail = (reason) => { assetStates[url] = { status: 'failed', reason }; notify(); };
      fetch(url)
        .then((res) => {
          if (!res.ok) { fail(`HTTP ${res.status}`); return null; }
          return res.arrayBuffer();
        })
        .then((buf) => {
          if (buf === null || disposed || gl.isContextLost()) return;
          try {
            const parsed = parseGlbMesh(buf);
            cpuMeshes[url] = parsed;
            gpuMeshes[url] = upload(parsed);
            assetStates[url] = { status: 'loaded' };
            notify();
          } catch (err) {
            fail(`parse error: ${err && err.message ? err.message : err}`);
          }
        })
        .catch((err) => fail(`network: ${err && err.message ? err.message : err}`));
    }
  }

  const getAssetState = (roomId) => {
    if (rendererLost) return { status: 'context-lost' };
    const url = ROOM_GLB_ASSETS[roomId] || ROOM_GLB_ASSETS.foyer;
    return assetStates[url] || { status: 'loading' };
  };

  function render(roomId = 'foyer', timeSec = 0, lanternOn = false) {
    if (disposed || gl.isContextLost()) return false;
    const w = Math.max(160, canvas.width || 320);
    const h = Math.max(90, canvas.height || 140);
    gl.viewport(0, 0, w, h);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.CULL_FACE);
    gl.clearColor(0.06, 0.09, 0.17, 1.0);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);

    gl.useProgram(program);
    const assetUrl = ROOM_GLB_ASSETS[roomId] || ROOM_GLB_ASSETS.foyer;
    const mesh = gpuMeshes[assetUrl] || gpuMeshes.fallback;

    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.vboPos);
    gl.enableVertexAttribArray(loc.aPos);
    gl.vertexAttribPointer(loc.aPos, 3, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ARRAY_BUFFER, mesh.vboNorm);
    gl.enableVertexAttribArray(loc.aNormal);
    gl.vertexAttribPointer(loc.aNormal, 3, gl.FLOAT, false, 0, 0);

    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, mesh.ibo);
    gl.uniformMatrix4fv(loc.uProj, false, perspectiveMat4(0.72, w / h, 0.2, 25));
    gl.uniformMatrix4fv(loc.uModel, false, modelTurnMat4(timeSec * 0.75));
    gl.uniform3fv(loc.uBaseColor, mesh.color);
    gl.uniform1f(loc.uLanternBoost, lanternOn ? 1.0 : 0.0);
    gl.drawElements(gl.TRIANGLES, mesh.count, gl.UNSIGNED_SHORT, 0);
    return true;
  }

  function dispose() {
    disposed = true;
    for (const m of Object.values(gpuMeshes)) {
      gl.deleteBuffer(m.vboPos);
      gl.deleteBuffer(m.vboNorm);
      gl.deleteBuffer(m.ibo);
    }
    gl.deleteProgram(program);
  }

  return { isWebGL: true, render, dispose, getAssetState, getRendererState: () => (rendererLost || gl.isContextLost() ? 'context-lost' : 'ready') };
}
