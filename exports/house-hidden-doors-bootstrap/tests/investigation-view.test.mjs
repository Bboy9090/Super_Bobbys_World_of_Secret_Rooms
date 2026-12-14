import test from 'node:test';import assert from 'node:assert/strict';
import {viewGeometry,zoomAt,panBy} from '../src/investigationView.mjs';
test('fit and portrait fill preserve 2:1 projection without stretching',()=>{
 const fit=viewGeometry(370,500,1);assert.equal(fit.w/fit.h,2);assert.equal(fit.y,157.5);
 const fill=viewGeometry(370,500,1000/370);assert.equal(fill.h,500);assert.equal(fill.x,-315);
});
test('zoom at a visible point preserves its source coordinate until a boundary clamps',()=>{
 const g=viewGeometry(400,300,2),p=[120,160];const n=zoomAt(400,300,g,3,...p);
 assert.ok(Math.abs((p[0]-g.x)/g.w-(p[0]-n.x)/n.w)<1e-9);
 assert.ok(Math.abs((p[1]-g.y)/g.h-(p[1]-n.y)/n.h)<1e-9);
});
test('pan clamps both edges, handles fit and rejects invalid viewport',()=>{
 const g=viewGeometry(400,300,3);const a=panBy(400,300,g,9999,9999),b=panBy(400,300,g,-9999,-9999);
 assert.equal(a.x,0);assert.equal(a.y,0);assert.equal(b.x,-800);assert.equal(b.y,-300);
 assert.equal(viewGeometry(400,300,99).zoom,4);assert.throws(()=>viewGeometry(0,300,1),RangeError);
});
