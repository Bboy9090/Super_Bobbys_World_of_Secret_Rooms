import test from 'node:test';
import assert from 'node:assert/strict';
import { assignDiscoveries, ANCHOR_CLASS, DISCOVERY_SURFACES, minAnchorSeparation } from '../src/discoveryPlacement.mjs';
import { FOYER_ANCHORS, FOYER_PERMUTABLE_ANCHORS, FOYER_HOTSPOT_ANCHORS } from '../src/foyerEnvironment3d.mjs';

// The foyer's permutable items, as browserApp.mjs builds them: two story hotspots and five physical discoveries.
const FOYER_ITEMS = [
  'brass-key', 'foyer-door-plaque',
  'foyer-pocket-watch', 'foyer-wax-seal', 'foyer-silver-compass', 'foyer-velvet-glove', 'foyer-oil-lantern',
];
const POOL = FOYER_PERMUTABLE_ANCHORS.map((name) => ({ name }));
const SEEDS = Array.from({ length: 500 }, (_, i) => i * 7919 + 13);

function checkComplete(result, itemIds, pool) {
  assert.equal(result.ok, true, result.reason);
  const names = Object.values(result.assignment);
  assert.equal(Object.keys(result.assignment).length, itemIds.length, 'every item placed');
  assert.equal(new Set(names).size, names.length, 'no anchor used twice');
  for (const id of itemIds) {
    const name = result.assignment[id];
    assert.ok(pool.some((a) => a.name === name), `${id} placed on a pool anchor`);
    assert.ok(DISCOVERY_SURFACES[id].includes(ANCHOR_CLASS[name]), `${id} on incompatible surface at ${name}`);
  }
}

test('every foyer permutable item has a declared surface set, and every anchor a class', () => {
  for (const id of FOYER_ITEMS) assert.ok(DISCOVERY_SURFACES[id], `unclassified ${id}`);
  for (const name of [...FOYER_PERMUTABLE_ANCHORS, 'wall-seam']) assert.ok(ANCHOR_CLASS[name], `unclassified ${name}`);
});

test('canonical home anchors are themselves compatible (the fallback layout is valid)', () => {
  for (const id of FOYER_ITEMS) {
    const home = FOYER_HOTSPOT_ANCHORS[id];
    assert.ok(home, `${id} has no home anchor`);
    if (home === 'wall-seam') continue;
    assert.ok(DISCOVERY_SURFACES[id].includes(ANCHOR_CLASS[home]), `${id} home ${home} is incompatible`);
  }
});

test('assignment is complete, duplicate-free and compatible across 500 seeds', () => {
  for (const seed of SEEDS) {
    const result = assignDiscoveries({ seed, roomId: 'foyer', anchors: POOL, itemIds: FOYER_ITEMS });
    checkComplete(result, FOYER_ITEMS, POOL);
  }
});

test('the same seed always produces the same layout', () => {
  for (const seed of SEEDS.slice(0, 50)) {
    const a = assignDiscoveries({ seed, roomId: 'foyer', anchors: POOL, itemIds: FOYER_ITEMS });
    const b = assignDiscoveries({ seed, roomId: 'foyer', anchors: POOL, itemIds: FOYER_ITEMS });
    assert.deepEqual(a, b);
  }
});

test('randomization is meaningful: many distinct layouts across seeds', () => {
  const layouts = new Set(SEEDS.map((seed) => JSON.stringify(
    assignDiscoveries({ seed, roomId: 'foyer', anchors: POOL, itemIds: FOYER_ITEMS }).assignment,
  )));
  assert.ok(layouts.size >= 40, `only ${layouts.size} distinct layouts`);
});

test('physical rules: monocle is never flat, wall seam never leaves architecture', () => {
  for (const seed of SEEDS) {
    const { assignment } = assignDiscoveries({ seed, roomId: 'foyer', anchors: POOL, itemIds: FOYER_ITEMS });
    assert.ok(!['floor', 'horizontal'].includes(ANCHOR_CLASS[assignment['foyer-velvet-glove']]), 'monocle is never flat');
    assert.equal(ANCHOR_CLASS[assignment['foyer-door-plaque']], 'architectural', 'plaque stays on architecture');
    assert.notEqual(assignment['foyer-door-plaque'], undefined);
    assert.ok(!Object.values(assignment).includes('wall-seam'), 'pinned seam is never permuted');
  }
});

test('an incomplete compatible pool is reported, never returned as a partial layout', () => {
  // Only one floor anchor exists, but two items need one: the result must fail explicitly.
  const pool = [{ name: 'rug-center' }, { name: 'console-top' }];
  const result = assignDiscoveries({ seed: 1, roomId: 'foyer', anchors: pool, itemIds: ['foyer-wax-seal', 'foyer-velvet-glove'] });
  assert.equal(result.ok, false);
  assert.match(result.reason, /no complete compatible assignment/);
  assert.equal(result.assignment, undefined);
});

test('unclassified discoveries and anchors are rejected rather than placed anywhere', () => {
  const badItem = assignDiscoveries({ seed: 2, anchors: POOL, itemIds: ['not-a-discovery'] });
  assert.equal(badItem.ok, false);
  const badAnchor = assignDiscoveries({ seed: 2, anchors: [{ name: 'mystery-shelf' }], itemIds: ['foyer-wax-seal'] });
  assert.equal(badAnchor.ok, false);
});

test('chosen anchors do not overlap in world space', () => {
  const world = Object.fromEntries(FOYER_PERMUTABLE_ANCHORS.map((n) => [n, FOYER_ANCHORS[n]]));
  assert.ok(minAnchorSeparation(world) >= 0.5, `anchors closer than 0.5 units: ${minAnchorSeparation(world)}`);
});
