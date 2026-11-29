import test from "node:test";
import assert from "node:assert/strict";
import { createHouseGraph } from "../src/doorGraph.mjs";
import { ACTIONS, createNewGame, reduceGameAction } from "../src/gameReducer.mjs";
import { parseSave, serializeSave } from "../src/saveState.mjs";
import {
  CHALLENGE_MODIFIERS,
  DEFAULT_DIAL_SEQUENCE,
  ROOM_ANCHOR_POOLS,
  generateDialPermutation,
  getChallengeModifier,
  permuteRoomLayout,
} from "../src/cluePermutation.mjs";

test("New Game+ generates deterministic dial permutations distinct from standard 3-1-4", () => {
  const a = generateDialPermutation(2026, true);
  const b = generateDialPermutation(2026, true);
  assert.deepEqual(a, b);
  assert.equal(a.length, 3);
  assert.equal(new Set(a).size, 3);
  assert.notDeepEqual(a, [...DEFAULT_DIAL_SEQUENCE]);
  for (const digit of a) {
    assert.ok(Number.isInteger(digit) && digit >= 1 && digit <= 6);
  }
  assert.deepEqual(generateDialPermutation(2026, false), [...DEFAULT_DIAL_SEQUENCE]);
});

test("New Game+ workshop dial solves with permuted sequence and round-trips through saveState", () => {
  const graph = createHouseGraph();
  let state = createNewGame(graph, { newGamePlus: true, seed: 4242 });
  assert.equal(state.newGamePlus, true);
  assert.equal(state.seed, 4242);
  const target = state.puzzles.workshopCoordinateDial.targetSequence;
  assert.equal(target.length, 3);
  assert.notDeepEqual(target, [...DEFAULT_DIAL_SEQUENCE]);

  // Place player in workshop with dial discovered to test solving
  state = {
    ...state,
    currentRoom: "workshop",
    discoveredSecrets: ["impossible-wing-blueprint", "brass-coordinate-dial"],
  };

  // Wrong first digit resets
  const wrongDigit = [1, 2, 3, 4, 5, 6].find((d) => d !== target[0]);
  state = reduceGameAction(state, graph, { type: ACTIONS.TURN_WORKSHOP_DIAL, value: wrongDigit });
  assert.deepEqual(state.puzzles.workshopCoordinateDial.entered, []);
  assert.equal(state.puzzles.workshopCoordinateDial.solved, false);
  assert.deepEqual(state.puzzles.workshopCoordinateDial.targetSequence, target);

  // Enter 2 correct digits, save, reload, and finish 3rd digit
  state = reduceGameAction(state, graph, { type: ACTIONS.TURN_WORKSHOP_DIAL, value: target[0] });
  state = reduceGameAction(state, graph, { type: ACTIONS.TURN_WORKSHOP_DIAL, value: target[1] });
  const saved = serializeSave(state);
  let restored = parseSave(saved, graph);
  assert.equal(restored.newGamePlus, true);
  assert.equal(restored.seed, 4242);
  assert.deepEqual(restored.puzzles.workshopCoordinateDial.targetSequence, target);
  assert.deepEqual(restored.puzzles.workshopCoordinateDial.entered, [target[0], target[1]]);

  restored = reduceGameAction(restored, graph, { type: ACTIONS.TURN_WORKSHOP_DIAL, value: target[2] });
  assert.equal(restored.puzzles.workshopCoordinateDial.solved, true);
});

test("permuteRoomLayout deterministically shuffles all 6 rooms without overlap or out-of-bounds coords", () => {
  const rooms = ["foyer", "library", "basement-landing", "workshop", "hidden-wing", "attic"];
  for (const roomId of rooms) {
    assert.ok(ROOM_ANCHOR_POOLS[roomId].length >= 10, `${roomId} must have >=10 safe anchors`);
    const baseStory = {
      storyA: { x: 100, y: 100, icon: "key", scale: 1 },
      storyB: { x: 200, y: 200, icon: "map", scale: 1 },
    };
    const baseBonus = Array.from({ length: 5 }, (_, i) => ({
      id: `bonus-${i}`,
      label: `Bonus ${i}`,
      x: 150 + i * 50,
      y: 300,
      icon: "watch",
    }));

    const r1 = permuteRoomLayout(roomId, baseStory, baseBonus, 777, true);
    const r2 = permuteRoomLayout(roomId, baseStory, baseBonus, 777, true);
    assert.deepEqual(r1, r2);

    const pts = [
      ...Object.values(r1.storyPositions).map((p) => `${p.x},${p.y}`),
      ...r1.bonusItems.map((b) => `${b.x},${b.y}`),
    ];
    assert.equal(new Set(pts).size, pts.length, `${roomId} permuted coordinates must be unique`);
    for (const p of [...Object.values(r1.storyPositions), ...r1.bonusItems]) {
      assert.ok(p.x >= 80 && p.x <= 920 && p.y >= 90 && p.y <= 460, `${roomId} coord out of bounds`);
    }
  }
});

test("Challenge modifiers expose valid Blitz 45s, No Magnifier, and Mirror Mist presets", () => {
  assert.equal(Object.keys(CHALLENGE_MODIFIERS).length, 4);
  assert.equal(getChallengeModifier("blitz_45s").seconds, 45);
  assert.equal(getChallengeModifier("no_hints").hints, 0);
  assert.equal(getChallengeModifier("mirror_mist").mirrorMist, true);
  assert.equal(getChallengeModifier("unknown_id").id, "standard");
});
