// Reads a GLB's JSON chunk and reports structure, world-space bounds (from accessor min/max, node
// transforms ignored: our props are authored in world coordinates) and SHA-256 digest.
// Usage: node scripts/inspect-glb.mjs <file.glb> [more.glb ...]
import fs from 'node:fs';
import crypto from 'node:crypto';

for (const file of process.argv.slice(2)) {
  const b = fs.readFileSync(file);
  const jl = b.readUInt32LE(12);
  const j = JSON.parse(b.slice(20, 20 + jl).toString());
  const mn = [Infinity, Infinity, Infinity];
  const mx = [-Infinity, -Infinity, -Infinity];
  let tris = 0;
  let verts = 0;
  for (const m of j.meshes) {
    for (const p of m.primitives) {
      const a = j.accessors[p.attributes.POSITION];
      verts += a.count;
      if (p.indices !== undefined) tris += j.accessors[p.indices].count / 3;
      for (let i = 0; i < 3; i += 1) {
        mn[i] = Math.min(mn[i], a.min[i]);
        mx[i] = Math.max(mx[i], a.max[i]);
      }
    }
  }
  const modes = [...new Set(j.materials.map((m) => m.alphaMode || 'OPAQUE'))];
  const sided = [...new Set(j.materials.map((m) => (m.doubleSided ? 'double' : 'single')))];
  console.log(JSON.stringify({
    file,
    sha256: crypto.createHash('sha256').update(b).digest('hex'),
    bytes: b.length,
    meshes: j.meshes.map((m) => m.name || '(unnamed)'),
    materials: j.materials.length,
    textures: (j.textures || []).length,
    alphaModes: modes,
    sides: sided,
    vertices: verts,
    triangles: tris,
    bounds: { min: mn.map((v) => +v.toFixed(3)), max: mx.map((v) => +v.toFixed(3)) },
  }, null, 1));
}
