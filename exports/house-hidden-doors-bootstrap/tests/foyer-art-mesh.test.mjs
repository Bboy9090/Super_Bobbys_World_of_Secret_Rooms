import test from 'node:test';
import assert from 'node:assert/strict';
import {buildFoyerMesh,FOYER_ANCHOR_POOL,foyerViewBoxAnchors,projectFoyerPoint} from '../src/foyerEnvironment3d.mjs';
test('material channels and indices match the actual mesh',()=>{
 const m=buildFoyerMesh(); const n=m.positions.length/3;
 assert.equal(m.normals.length,n*3);assert.equal(m.colors.length,n*3);assert.equal(m.materials.length,n*4);
 assert.equal(m.stats.triangles,m.indices.length/3);assert.ok(n<65536);
 assert.ok([...m.positions,...m.normals,...m.materials].every(Number.isFinite));
 assert.ok(m.indices.every(i=>i<n));
 const kinds=new Set();for(let i=3;i<m.materials.length;i+=4)kinds.add(m.materials[i]);assert.deepEqual([...kinds].sort(),[0,1,2,3]);
});
test('canonical clue anchors project into the landscape scene',()=>{
 for(const [name,p] of Object.entries(FOYER_ANCHOR_POOL)){
  const q=projectFoyerPoint(p);assert.ok(q.x>=0&&q.x<=1000&&q.y>=0&&q.y<=500,name);
 }
 assert.ok(Object.keys(foyerViewBoxAnchors().byHotspot).length===8);
});
