// Surface-aware New Game+ placement for foyer discoveries.
//
// Each permutable anchor declares one physical surface class. Each discovery declares the
// surface classes it can physically occupy. New Game+ randomizes positions only among
// compatible anchors, so a wall-hung monocle never lands on the rug and a floor lantern
// never hangs in mid-air. Canonical discovery ids and puzzle semantics are unchanged.
//
// Assignment is deterministic for a seed and either returns a complete, duplicate-free
// assignment or an explicit failure. It never returns a partial layout.

import { hashString, mulberry32 } from "./cluePermutation.mjs";

/** Physical surface class of every foyer anchor. wall-seam is architecture and pinned. */
export const ANCHOR_CLASS = Object.freeze({
  "console-top": "horizontal",
  // West wall beside the grandfather clock (see foyerEnvironment3d.mjs): a vertical wall fixture.
  "portrait-ledge": "vertical",
  "baluster-stair": "ledge",
  "rug-center": "floor",
  "rug-corner": "floor",
  "coat-hook-lantern": "hanging",
  "back-wall-plaster": "vertical",
  "door-head": "architectural",
  "wall-seam": "architectural",
});

/**
 * Anchors a discovery may not use even though its surface class matches: the anchor is physically
 * covered by a fixture in the room. The console lamp covers the back of console-top, so the seal and compass
 * would be hidden there (verified in NG+ renders).
 */
export const DISCOVERY_BLOCKED_ANCHORS = Object.freeze({
  "foyer-wax-seal": Object.freeze(["console-top"]),
  "foyer-silver-compass": Object.freeze(["console-top"]),
});

/** Surface classes each discovery may physically occupy (canonical ids). */
export const DISCOVERY_SURFACES = Object.freeze({
  "foyer-pocket-watch": Object.freeze(["horizontal", "ledge", "hanging"]),
  "foyer-wax-seal": Object.freeze(["horizontal", "ledge", "floor"]),
  "foyer-silver-compass": Object.freeze(["horizontal", "ledge", "floor"]),
  // A monocle is an upright lens on a chain: it hangs or leans on a wall. On a decorative ledge it
  // must stand upright on its stand (owner direction: "appropriately positioned monocle"). Never flat on the floor.
  "foyer-velvet-glove": Object.freeze(["vertical", "hanging", "ledge"]),
  // A lantern stands on a console or ledge, or hangs from its bail. Floor anchors are excluded:
  // rug-corner is too close to the camera, so a standing lantern there is cut off at the 2:1 frame.
  // Re-enable "floor" when a floor anchor is framed for it.
  "foyer-oil-lantern": Object.freeze(["horizontal", "ledge", "hanging"]),
  // A key hangs on a hook or lies on plaster.
  "brass-key": Object.freeze(["vertical", "hanging"]),
  // The door plaque is architecture on the door head.
  "foyer-door-plaque": Object.freeze(["architectural"]),
});

/**
 * Assign each item a distinct compatible anchor.
 *
 * @param {object} args
 * @param {number|string} args.seed
 * @param {string} args.roomId        part of the seed so rooms randomize independently
 * @param {{name: string}[]} args.anchors   candidate anchors (permutable pool)
 * @param {string[]} args.itemIds     canonical ids to place
 * @returns {{ok: true, assignment: Record<string, string>} | {ok: false, reason: string}}
 */
export function assignDiscoveries({ seed, roomId = "foyer", anchors, itemIds }) {
  const surfacesOf = (id) => DISCOVERY_SURFACES[id];
  for (const id of itemIds) {
    if (!surfacesOf(id)) return { ok: false, reason: `unclassified discovery: ${id}` };
  }
  for (const a of anchors) {
    if (!ANCHOR_CLASS[a.name]) return { ok: false, reason: `unclassified anchor: ${a.name}` };
  }

  const rand = mulberry32(hashString(`${roomId}:discoveries:${Number(seed) >>> 0}`));
  // Candidate lists are shuffled with the seeded stream, then searched most-constrained first.
  const candidates = itemIds.map((id) => {
    const blocked = DISCOVERY_BLOCKED_ANCHORS[id] || [];
    const options = anchors
      .filter((a) => surfacesOf(id).includes(ANCHOR_CLASS[a.name]) && !blocked.includes(a.name))
      .map((a) => a.name);
    for (let i = options.length - 1; i > 0; i -= 1) {
      const j = Math.floor(rand() * (i + 1));
      [options[i], options[j]] = [options[j], options[i]];
    }
    return { id, options };
  });
  candidates.sort((x, y) => x.options.length - y.options.length || (x.id < y.id ? -1 : 1));

  const assignment = {};
  const used = new Set();
  const place = (k) => {
    if (k === candidates.length) return true;
    const { id, options } = candidates[k];
    for (const name of options) {
      if (used.has(name)) continue;
      used.add(name);
      assignment[id] = name;
      if (place(k + 1)) return true;
      used.delete(name);
      delete assignment[id];
    }
    return false;
  };

  if (!place(0)) {
    return { ok: false, reason: `no complete compatible assignment for: ${itemIds.join(", ")}` };
  }
  return { ok: true, assignment: { ...assignment } };
}

/** Pairwise minimum distance between anchors in world space (for overlap checks). */
export function minAnchorSeparation(worldAnchors) {
  const names = Object.keys(worldAnchors);
  let min = Infinity;
  for (let i = 0; i < names.length; i += 1) {
    for (let j = i + 1; j < names.length; j += 1) {
      const a = worldAnchors[names[i]];
      const b = worldAnchors[names[j]];
      min = Math.min(min, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]));
    }
  }
  return min;
}
