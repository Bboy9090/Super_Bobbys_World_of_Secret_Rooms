import test from 'node:test';
import assert from 'node:assert/strict';
import {buildFoyerMesh,foyerDiscoveryVariant,foyerViewBoxAnchors} from '../src/foyerEnvironment3d.mjs';
const ids=['foyer-wall-seam','foyer-pocket-watch','foyer-wax-seal','foyer-silver-compass','foyer-velvet-glove','foyer-oil-lantern'];
test('500 seeds select deterministic nonstandard authored variants; fixed clues remain pinned',()=>{
 const seen=new Set(),standard=foyerViewBoxAnchors().byHotspot;
 for(let seed=1;seed<=500;seed++){
  const v=foyerDiscoveryVariant(seed,true);seen.add(v);assert.equal(v,foyerDiscoveryVariant(seed,true));assert.equal(foyerDiscoveryVariant(seed,false),0);
  const a=foyerViewBoxAnchors(v).byHotspot;
  for(const id of [ids[0],ids[1],ids[5]])assert.deepEqual(a[id],standard[id]);
  for(const id of ids)assert.ok(a[id].x>=24&&a[id].x<=976&&a[id].y>=24&&a[id].y<=476,id);
  for(let i=0;i<ids.length;i++)for(let j=i+1;j<ids.length;j++)assert.ok(Math.hypot(a[ids[i]].x-a[ids[j]].x,a[ids[i]].y-a[ids[j]].y)>48,ids[i]+' '+ids[j]);
 }
 assert.deepEqual([...seen].sort(),[1,2,3,4,5,6,7]);
});
test('variant meshes move only authored object vertices, preserving architecture and topology',()=>{
 const b=buildFoyerMesh();const baseAnchors=foyerViewBoxAnchors().byHotspot;
 const masks={'foyer-wax-seal':1,'foyer-velvet-glove':2,'foyer-silver-compass':4};
 for(let v=1;v<=7;v++){
  const m=buildFoyerMesh(v),a=foyerViewBoxAnchors(v).byHotspot;
  assert.deepEqual(m.indices,b.indices);assert.deepEqual(m.normals,b.normals);assert.deepEqual(m.materials,b.materials);
  assert.deepEqual(m.discoveryRanges,b.discoveryRanges);
  const n=Math.max(...b.indices.subarray(0,b.environmentIndexCount))+1;
  assert.deepEqual(m.positions.subarray(0,n*3),b.positions.subarray(0,n*3));
  for(const id of ids){const r=b.discoveryRanges[id];let changed=false;for(const i of b.indices.subarray(r.start,r.start+r.count))for(let k=0;k<3;k++)if(b.positions[i*3+k]!==m.positions[i*3+k])changed=true;
   assert.equal(changed,Boolean(v&(masks[id]||0)),id);
   assert.equal(JSON.stringify(a[id])!==JSON.stringify(baseAnchors[id]),changed,id);
  }
 }
 assert.throws(()=>buildFoyerMesh(8),RangeError);
});

test('the actual seed reroll sequence reaches every authored variant',()=>{
 let seed=2026;const seen=new Set();
 for(let i=0;i<60;i++){seen.add(foyerDiscoveryVariant(seed,true));seed=(seed*1664525+1013904223)%89999+10000;}
 assert.deepEqual([...seen].sort(),[1,2,3,4,5,6,7]);
});
