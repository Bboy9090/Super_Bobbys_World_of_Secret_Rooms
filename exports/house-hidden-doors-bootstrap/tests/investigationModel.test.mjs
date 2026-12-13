import { test } from "node:test";
import assert from "node:assert/strict";
import { createHouseGraph, DOOR_STATES } from "../src/doorGraph.mjs";
import {
  relicRoster, relicProgress, relicStatus, describeRoute, newlyRevealedDoors, verifyChain,
} from "../src/investigationModel.mjs";

const ORDER = ["foyer", "library", "basement-landing", "workshop", "hidden-wing", "attic"];
const CONFIG = Object.fromEntries(ORDER.map((r) => [r, {
  bonusItems: [1, 2, 3, 4, 5].map((n) => ({ id: `${r}-relic-${n}`, label: `${r} relic ${n}` })),
}]));

test("relic denominator is the bonus roster across all rooms, not the primary discoveries", () => {
  const roster = relicRoster(CONFIG, ORDER);
  assert.equal(roster.total, 30);
  assert.equal(roster.rooms.foyer.length, 5);
});

test("progress counts only real roster relics and never inflates past the total", () => {
  const roster = relicRoster(CONFIG, ORDER);
  const progress = relicProgress(roster, { foyer: ["foyer-relic-1", "not-a-relic"], library: ["library-relic-2"] });
  assert.equal(progress.collected, 2);
  assert.equal(progress.total, 30);
  assert.deepEqual(progress.byRoom.foyer, { collected: 1, total: 5 });
});

test("undiscovered relics are never reported as collected", () => {
  const roster = relicRoster(CONFIG, ORDER);
  assert.equal(relicStatus(roster, {}, "foyer-relic-3").status, "not-found");
  assert.equal(relicStatus(roster, {}, "foyer-relic-3").collected, false);
  assert.equal(relicStatus(roster, { foyer: ["foyer-relic-3"] }, "foyer-relic-3").status, "collected");
  assert.equal(relicStatus(roster, {}, "no-such-relic"), null);
});

test("the room chain is the one the graph describes, with no back door", () => {
  assert.deepEqual(verifyChain(createHouseGraph(), ORDER), []);
});

test("route marks explored rooms behind the player and only the adjacent door as a destination", () => {
  const graph = createHouseGraph();
  const route = describeRoute({ currentRoom: "library", doorStates: { "foyer-library": "revealed", "library-basement": "hidden" } }, graph, ORDER);
  const byRoom = Object.fromEntries(route.map((s) => [s.room, s]));
  assert.equal(byRoom.foyer.state, "explored");
  assert.equal(byRoom.library.state, "current");
  assert.equal(byRoom["basement-landing"].state, "concealed");
  assert.equal(byRoom.workshop.state, "beyond");
  assert.equal(byRoom.attic.state, "beyond");
});

test("route reports locked doors with their required item and open doors as enterable", () => {
  const graph = createHouseGraph();
  const locked = describeRoute({ currentRoom: "basement-landing", doorStates: { "basement-workshop": DOOR_STATES.LOCKED } }, graph, ORDER);
  assert.equal(locked.find((s) => s.room === "workshop").state, "locked");
  assert.match(locked.find((s) => s.room === "workshop").label, /workshop-key/);
  const open = describeRoute({ currentRoom: "basement-landing", doorStates: { "basement-workshop": DOOR_STATES.OPEN } }, graph, ORDER);
  assert.equal(open.find((s) => s.room === "workshop").state, "open");
});

test("newly revealed doors are detected only on a transition from hidden or locked", () => {
  const prev = { a: DOOR_STATES.HIDDEN, b: DOOR_STATES.LOCKED, c: DOOR_STATES.REVEALED };
  const now = { a: DOOR_STATES.REVEALED, b: DOOR_STATES.OPEN, c: DOOR_STATES.OPEN };
  assert.deepEqual([...newlyRevealedDoors(prev, now)].sort(), ["a", "b"]);
  assert.equal(newlyRevealedDoors(null, now).size, 0);
});
