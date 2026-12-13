export const DEFAULT_DIAL_SEQUENCE = Object.freeze([3, 1, 4]);

export const CHALLENGE_MODIFIERS = Object.freeze({
  standard: Object.freeze({
    id: "standard",
    label: "Standard (90s)",
    seconds: 90,
    hints: 3,
    freezes: 2,
    scoreMultiplier: 1.0,
    mirrorMist: false,
    missPenalty: 3,
  }),
  blitz_45s: Object.freeze({
    id: "blitz_45s",
    label: "Blitz 45s (1.5x)",
    seconds: 45,
    hints: 2,
    freezes: 1,
    scoreMultiplier: 1.5,
    mirrorMist: false,
    missPenalty: 4,
  }),
  no_hints: Object.freeze({
    id: "no_hints",
    label: "No Magnifier (1.35x)",
    seconds: 75,
    hints: 0,
    freezes: 1,
    scoreMultiplier: 1.35,
    mirrorMist: false,
    missPenalty: 3,
  }),
  mirror_mist: Object.freeze({
    id: "mirror_mist",
    label: "Mirror Mist (1.4x)",
    seconds: 75,
    hints: 2,
    freezes: 1,
    scoreMultiplier: 1.4,
    mirrorMist: true,
    missPenalty: 3,
  }),
});

export function getChallengeModifier(id) {
  return CHALLENGE_MODIFIERS[id] ?? CHALLENGE_MODIFIERS.standard;
}

export function normalizeSeed(seed) {
  const n = Number(seed);
  if (!Number.isFinite(n)) return 1337;
  return (Math.abs(Math.trunc(n)) >>> 0) || 1337;
}

export function hashString(input) {
  let h = 2166136261 >>> 0;
  const str = String(input);
  for (let i = 0; i < str.length; i += 1) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h >>> 0;
}

export function mulberry32(seed) {
  let a = normalizeSeed(seed);
  return function next() {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function generateDialPermutation(seed, newGamePlus = true) {
  if (!newGamePlus) return [...DEFAULT_DIAL_SEQUENCE];
  const rand = mulberry32(normalizeSeed(seed) ^ 0x9e3779b9);
  const digits = [1, 2, 3, 4, 5, 6];
  for (let i = digits.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [digits[i], digits[j]] = [digits[j], digits[i]];
  }
  const picked = digits.slice(0, 3);
  if (
    picked[0] === DEFAULT_DIAL_SEQUENCE[0] &&
    picked[1] === DEFAULT_DIAL_SEQUENCE[1] &&
    picked[2] === DEFAULT_DIAL_SEQUENCE[2]
  ) {
    return [digits[3], digits[4], digits[5]];
  }
  return picked;
}

export const ROOM_ANCHOR_POOLS = Object.freeze({
  foyer: Object.freeze([
    { x: 132, y: 174 },
    { x: 158, y: 356 },
    { x: 248, y: 268 },
    { x: 312, y: 416 },
    { x: 438, y: 162 },
    { x: 545, y: 382 },
    { x: 648, y: 248 },
    { x: 782, y: 176 },
    { x: 868, y: 392 },
    { x: 365, y: 274 },
    { x: 720, y: 352 },
  ]),
  library: Object.freeze([
    { x: 118, y: 148 },
    { x: 175, y: 262 },
    { x: 248, y: 406 },
    { x: 318, y: 146 },
    { x: 472, y: 256 },
    { x: 528, y: 422 },
    { x: 654, y: 312 },
    { x: 766, y: 158 },
    { x: 842, y: 266 },
    { x: 882, y: 404 },
    { x: 396, y: 368 },
  ]),
  "basement-landing": Object.freeze([
    { x: 148, y: 388 },
    { x: 186, y: 224 },
    { x: 265, y: 148 },
    { x: 356, y: 318 },
    { x: 432, y: 416 },
    { x: 525, y: 122 },
    { x: 618, y: 256 },
    { x: 642, y: 416 },
    { x: 752, y: 294 },
    { x: 874, y: 174 },
    { x: 848, y: 392 },
  ]),
  workshop: Object.freeze([
    { x: 126, y: 158 },
    { x: 158, y: 396 },
    { x: 258, y: 278 },
    { x: 356, y: 168 },
    { x: 432, y: 382 },
    { x: 525, y: 185 },
    { x: 608, y: 318 },
    { x: 696, y: 412 },
    { x: 766, y: 148 },
    { x: 846, y: 258 },
    { x: 882, y: 404 },
  ]),
  "hidden-wing": Object.freeze([
    { x: 148, y: 234 },
    { x: 184, y: 378 },
    { x: 304, y: 168 },
    { x: 325, y: 404 },
    { x: 492, y: 245 },
    { x: 512, y: 418 },
    { x: 645, y: 332 },
    { x: 742, y: 168 },
    { x: 842, y: 292 },
    { x: 866, y: 412 },
  ]),
  attic: Object.freeze([
    { x: 148, y: 278 },
    { x: 224, y: 392 },
    { x: 318, y: 196 },
    { x: 382, y: 328 },
    { x: 515, y: 158 },
    { x: 524, y: 408 },
    { x: 642, y: 268 },
    { x: 748, y: 396 },
    { x: 822, y: 186 },
    { x: 878, y: 312 },
  ]),
});

export function permuteRoomLayout(roomId, baseStoryPositions, baseBonusItems, seed, enabled, poolOverride = null) {
  if (!enabled) {
    return {
      storyPositions: { ...baseStoryPositions },
      bonusItems: baseBonusItems.map((item) => ({ ...item })),
    };
  }

  const pool = poolOverride || ROOM_ANCHOR_POOLS[roomId];
  const storyKeys = Object.keys(baseStoryPositions);
  if (!pool || pool.length < storyKeys.length + baseBonusItems.length) {
    return {
      storyPositions: { ...baseStoryPositions },
      bonusItems: baseBonusItems.map((item) => ({ ...item })),
    };
  }

  const rand = mulberry32(hashString(`${roomId}:${normalizeSeed(seed)}`));
  const anchors = pool.map((pt) => ({ ...pt }));
  for (let i = anchors.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rand() * (i + 1));
    [anchors[i], anchors[j]] = [anchors[j], anchors[i]];
  }

  let cursor = 0;
  const storyPositions = {};
  for (const key of storyKeys) {
    const base = baseStoryPositions[key];
    const pt = anchors[cursor];
    cursor += 1;
    storyPositions[key] = { ...base, x: pt.x, y: pt.y };
  }

  const bonusItems = baseBonusItems.map((item) => {
    const pt = anchors[cursor];
    cursor += 1;
    return { ...item, x: pt.x, y: pt.y };
  });

  return { storyPositions, bonusItems };
}
