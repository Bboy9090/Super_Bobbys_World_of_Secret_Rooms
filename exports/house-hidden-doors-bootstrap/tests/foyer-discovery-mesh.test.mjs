import test from 'node:test';
import assert from 'node:assert/strict';
import {buildFoyerMesh,FOYER_HOTSPOT_ANCHORS} from '../src/foyerEnvironment3d.mjs';
test('six physical discovery ranges are nonempty, contiguous and separate from the architectural draw',()=>{
 const m=buildFoyerMesh(); const ids=Object.keys(FOYER_HOTSPOT_ANCHORS).filter(k=>k.startsWith('foyer-')&&k!=='foyer-door-plaque');
 assert.deepEqual(Object.keys(m.discoveryRanges).sort(),ids.sort());
 let end=m.environmentIndexCount;assert.ok(end>0);
 for(const {start,count} of Object.values(m.discoveryRanges)){assert.equal(start,end);assert.ok(count>=6&&count%3===0);end+=count;}
 assert.equal(end,m.indices.length);assert.ok(m.stats.vertices<65536);
});
