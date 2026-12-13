import { test } from "node:test";
import assert from "node:assert/strict";
import { ACTIONS, createNewGame, reduceGameAction } from "../src/gameReducer.mjs";
import { createHouseGraph, validateHouseGraph } from "../src/doorGraph.mjs";
import { ROOM_CONTENT } from "../src/roomContent.mjs";

const graph = createHouseGraph();

function stateIn(room, overrides = {}) {
  return { ...createNewGame(graph, {}), currentRoom: room, ...overrides };
}

test("every hotspot that declares requiresSecret is rejected while the secret is undiscovered", () => {
  let checked = 0;
  for (const [room, content] of Object.entries(ROOM_CONTENT)) {
    for (const h of content.hotspots) {
      if (!h.requiresSecret) continue;
      checked += 1;
      const state = stateIn(room);
      const action = h.kind === "item"
        ? { type: ACTIONS.PICK_UP_ITEM, itemId: h.id }
        : { type: ACTIONS.DISCOVER_SECRET, secretId: h.id };
      assert.throws(() => reduceGameAction(state, graph, action), /not accessible until/, `${room}/${h.id}`);
    }
  }
  assert.ok(checked > 0, "expected at least one gated hotspot to exist");
});

test("workshop coordinate dial secret is rejected until its puzzle is solved", () => {
  const state = stateIn("workshop", { discoveredSecrets: ["brass-coordinate-dial"] });
  const gated = ROOM_CONTENT.workshop.hotspots.find((h) => h.requiresPuzzle);
  assert.ok(gated, "fixture: a puzzle-gated hotspot must exist in the workshop");
  assert.throws(
    () => reduceGameAction(state, graph, { type: ACTIONS.DISCOVER_SECRET, secretId: gated.id }),
    /until workshopCoordinateDial is solved/,
  );
});

test("a rejected action returns no new state and leaves the input state untouched", () => {
  const state = stateIn("library");
  const snapshot = structuredClone(state);
  assert.throws(() => reduceGameAction(state, graph, { type: ACTIONS.PICK_UP_ITEM, itemId: "not-a-real-item" }));
  assert.deepEqual(state, snapshot);
});

test("unknown hotspot ids are rejected with a named error", () => {
  assert.throws(
    () => reduceGameAction(stateIn("foyer"), graph, { type: ACTIONS.DISCOVER_SECRET, secretId: "no-such-secret" }),
    /Unknown hotspot no-such-secret in foyer/,
  );
});

test("every door revealed by a hotspot exists in the house graph", () => {
  assert.doesNotThrow(() => validateHouseGraph(graph));
  let revealing = 0;
  for (const content of Object.values(ROOM_CONTENT)) {
    for (const h of content.hotspots) {
      if (!h.revealsDoor) continue;
      revealing += 1;
      assert.ok(
        Object.prototype.hasOwnProperty.call(graph.doors, h.revealsDoor),
        `door ${h.revealsDoor} missing from graph.doors`,
      );
    }
  }
  assert.ok(revealing > 0, "expected at least one hotspot that reveals a door");
});
