import test from 'node:test';import assert from 'node:assert/strict';import {readFileSync} from 'node:fs';import {createHash} from 'node:crypto';
import {RELIC_GLB_ASSETS,parseGlbMesh} from '../src/roomDiorama3d.mjs';
import {buildFoyerMesh} from '../src/foyerEnvironment3d.mjs';
test('five distinct inspection GLBs preserve exact source triangle counts and material ranges',()=>{
 const source=buildFoyerMesh(),digests=new Set();
 for(const [id,url] of Object.entries(RELIC_GLB_ASSETS)){
  const bytes=readFileSync(new URL('../'+url,import.meta.url)),m=parseGlbMesh(bytes);digests.add(createHash('sha256').update(bytes).digest('hex'));
  assert.equal(m.indices.length,source.discoveryRanges[id].count);assert.ok(m.groups.length>1);
  let end=0;for(const g of m.groups){assert.equal(g.start,end);assert.ok(g.count>0);end+=g.count;assert.equal(g.color.length,3);}
  assert.equal(end,m.indices.length);assert.ok(m.indices.every(i=>i<m.positions.length/3));
  assert.ok(Math.abs(Math.max(...m.bounds.max.map((v,k)=>v-m.bounds.min[k]))-.95)<.00001);
 }
 assert.equal(digests.size,5);
});
