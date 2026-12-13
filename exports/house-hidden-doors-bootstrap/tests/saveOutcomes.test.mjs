import { test } from "node:test";
import assert from "node:assert/strict";
import { createHouseGraph } from "../src/doorGraph.mjs";
import { createNewGame } from "../src/gameReducer.mjs";
import {
  serializeSave, writeSaveVerified, readSaveClassified, readSaveWithBackup,
  SAVE_OUTCOMES, LOAD_OUTCOMES, SAVE_SCHEMA_VERSION, BACKUP_SUFFIX,
} from "../src/saveState.mjs";

const KEY = "hhd:save:test";

function memoryStorage({ failSetOn = null, quota = false, denyRead = false, denyWrite = false, corruptReadback = false, corruptOnce = false, corruptBackup = false, corruptFirst = 0 } = {}) {
  const data = new Map();
  let corrupted = false;
  let liveWrites = 0;
  return {
    data,
    getItem(k) { if (denyRead) { const e = new Error("denied"); e.name = "SecurityError"; throw e; } return data.has(k) ? data.get(k) : null; },
    setItem(k, v) {
      if (denyWrite) { const e = new Error("denied"); e.name = "SecurityError"; throw e; }
      if (quota && k === KEY) { const e = new Error("full"); e.name = "QuotaExceededError"; throw e; }
      if (failSetOn && k === failSetOn) throw new Error("boom");
      if (k === KEY) liveWrites += 1;
      const corrupt = ((corruptReadback || (corruptOnce && !corrupted) || (corruptFirst && liveWrites <= corruptFirst)) && k === KEY) || (corruptBackup && k === KEY + ":backup");
      if (corrupt) corrupted = true;
      data.set(k, corrupt ? v + "x" : v);
    },
    removeItem(k) { data.delete(k); },
  };
}

test("verified write stores the record and leaves no staging key", () => {
  const graph = createHouseGraph();
  const st = memoryStorage();
  const serialized = serializeSave(createNewGame(graph));
  assert.equal(writeSaveVerified(st, KEY, serialized, graph).outcome, SAVE_OUTCOMES.VERIFIED);
  assert.equal(st.data.get(KEY), serialized);
  assert.equal(st.data.has(`${KEY}:staging`), false);
});

test("quota and access failures are classified separately", () => {
  const graph = createHouseGraph();
  const serialized = serializeSave(createNewGame(graph));
  assert.equal(writeSaveVerified(memoryStorage({ quota: true }), KEY, serialized, graph).outcome, SAVE_OUTCOMES.QUOTA_EXCEEDED);
  assert.equal(writeSaveVerified(memoryStorage({ denyWrite: true }), KEY, serialized, graph).outcome, SAVE_OUTCOMES.STORAGE_DENIED);
});

test("a failed write never destroys the earlier valid save", () => {
  const graph = createHouseGraph();
  const older = serializeSave(createNewGame(graph));
  const newer = serializeSave({ ...createNewGame(graph), score: 999 });
  const quotaStore = memoryStorage({ quota: true });
  quotaStore.data.set(KEY, older);
  writeSaveVerified(quotaStore, KEY, newer, graph);
  assert.equal(quotaStore.data.get(KEY), older, "quota failure must keep the older save");

  const corrupt = memoryStorage({ corruptOnce: true });
  corrupt.data.set(KEY, older);
  const result = writeSaveVerified(corrupt, KEY, newer, graph);
  assert.equal(result.outcome, SAVE_OUTCOMES.VERIFY_FAILED);
  assert.equal(result.previousRestored, true);
  assert.equal(corrupt.data.get(KEY), older, "a write that cannot be verified must restore the older save");
  assert.equal(corrupt.data.has(`${KEY}:staging`), false);

  // The first two live writes are corrupted (the new record and the restore of the previous one); the backup copy is clean.
  const independent = memoryStorage({ corruptFirst: 2 });
  independent.data.set(KEY, older);
  const independentResult = writeSaveVerified(independent, KEY, newer, graph);
  assert.equal(independentResult.outcome, SAVE_OUTCOMES.VERIFY_FAILED);
  assert.equal(independentResult.previousRestored, true, "the backup slot must restore the previous record");
  assert.equal(independent.data.get(KEY), older);

  // Backup slot unwritable: the save stops before the live record is touched, so the previous record is intact.
  const bothBroken = memoryStorage({ corruptBackup: true });
  bothBroken.data.set(KEY, older);
  const bothResult = writeSaveVerified(bothBroken, KEY, newer, graph);
  assert.equal(bothResult.stage, "backup");
  assert.equal(bothBroken.data.get(KEY), older, "no live write may happen when the backup cannot be verified");
  assert.equal(bothResult.previousRestored, true);

  // Live write and both restore attempts corrupted, backup clean: the failure to restore must be reported.
  const unrestorable = memoryStorage({ corruptFirst: 3 });
  unrestorable.data.set(KEY, older);
  const unrestorableResult = writeSaveVerified(unrestorable, KEY, newer, graph);
  assert.equal(unrestorableResult.stage, "live");
  assert.equal(unrestorableResult.previousRestored, false, "an unverifiable restore must be reported, not assumed");
});

test("load classifies each failure mode explicitly", () => {
  const graph = createHouseGraph();
  assert.equal(readSaveClassified(memoryStorage(), KEY, graph).outcome, LOAD_OUTCOMES.MISSING);

  const denied = readSaveClassified(memoryStorage({ denyRead: true }), KEY, graph);
  assert.equal(denied.outcome, LOAD_OUTCOMES.STORAGE_DENIED);

  const malformed = memoryStorage(); malformed.data.set(KEY, "{not json");
  assert.equal(readSaveClassified(malformed, KEY, graph).outcome, LOAD_OUTCOMES.MALFORMED_JSON);

  const future = memoryStorage(); future.data.set(KEY, JSON.stringify({ schemaVersion: SAVE_SCHEMA_VERSION + 1, state: {} }));
  assert.equal(readSaveClassified(future, KEY, graph).outcome, LOAD_OUTCOMES.UNSUPPORTED_VERSION);

  const noVersion = memoryStorage(); noVersion.data.set(KEY, JSON.stringify({ state: {} }));
  assert.equal(readSaveClassified(noVersion, KEY, graph).outcome, LOAD_OUTCOMES.INVALID_SCHEMA);

  const badRoom = memoryStorage();
  badRoom.data.set(KEY, JSON.stringify({ schemaVersion: SAVE_SCHEMA_VERSION, state: { ...createNewGame(graph), currentRoom: "nowhere" } }));
  assert.equal(readSaveClassified(badRoom, KEY, graph).outcome, LOAD_OUTCOMES.INVALID_SCHEMA);
});

test("a valid record loads and the outcome carries the restored state", () => {
  const graph = createHouseGraph();
  const st = memoryStorage();
  const game = createNewGame(graph);
  st.data.set(KEY, serializeSave(game));
  const result = readSaveClassified(st, KEY, graph);
  assert.equal(result.outcome, LOAD_OUTCOMES.LOADED);
  assert.equal(result.state.currentRoom, game.currentRoom);
});

test("an interrupted write is classified as interrupted, not as storage denial", () => {
  const graph = createHouseGraph();
  const st = memoryStorage();
  const serialized = serializeSave(createNewGame(graph));
  st.setItem = (k, v) => { if (k === KEY) { const e = new Error("aborted"); e.name = "AbortError"; throw e; } st.data.set(k, v); };
  assert.equal(writeSaveVerified(st, KEY, serialized, graph).outcome, SAVE_OUTCOMES.INTERRUPTED);
  assert.equal(st.data.has(`${KEY}:staging`), false);
});

test("a damaged live record is never copied over the last good backup", () => {
  const graph = createHouseGraph();
  const good = serializeSave(createNewGame(graph));
  const newer = serializeSave({ ...createNewGame(graph), score: 999 });
  const st = memoryStorage();
  st.data.set(KEY, good);
  st.data.set(KEY + BACKUP_SUFFIX, good);
  st.data.set(KEY, "{damaged");
  const result = writeSaveVerified(st, KEY, newer, graph);
  assert.equal(result.outcome, SAVE_OUTCOMES.VERIFIED);
  assert.equal(st.data.get(KEY + BACKUP_SUFFIX), good, "the backup must keep the last valid record");
});

test("a verified previous record is copied into the backup slot before the live write", () => {
  const graph = createHouseGraph();
  const older = serializeSave(createNewGame(graph));
  const newer = serializeSave({ ...createNewGame(graph), score: 5 });
  const st = memoryStorage();
  st.data.set(KEY, older);
  assert.equal(writeSaveVerified(st, KEY, newer, graph).outcome, SAVE_OUTCOMES.VERIFIED);
  assert.equal(st.data.get(KEY + BACKUP_SUFFIX), older);
  assert.equal(st.data.get(KEY), newer);
});

test("recovery loads the backup only when the live record is damaged", () => {
  const graph = createHouseGraph();
  const good = serializeSave(createNewGame(graph));

  const damagedWithBackup = memoryStorage();
  damagedWithBackup.data.set(KEY, "{damaged");
  damagedWithBackup.data.set(KEY + BACKUP_SUFFIX, good);
  const recovered = readSaveWithBackup(damagedWithBackup, KEY, graph);
  assert.equal(recovered.outcome, LOAD_OUTCOMES.LOADED);
  assert.equal(recovered.source, "backup");
  assert.equal(recovered.primaryOutcome, LOAD_OUTCOMES.MALFORMED_JSON);
  assert.equal(damagedWithBackup.data.get(KEY), "{damaged", "recovery must not rewrite the live record");

  const damagedNoBackup = memoryStorage();
  damagedNoBackup.data.set(KEY, "{damaged");
  assert.equal(readSaveWithBackup(damagedNoBackup, KEY, graph).outcome, LOAD_OUTCOMES.MALFORMED_JSON);

  const damagedBackup = memoryStorage();
  damagedBackup.data.set(KEY, "{damaged");
  damagedBackup.data.set(KEY + BACKUP_SUFFIX, "{also damaged");
  assert.equal(readSaveWithBackup(damagedBackup, KEY, graph).outcome, LOAD_OUTCOMES.MALFORMED_JSON);

  const missingWithBackup = memoryStorage();
  missingWithBackup.data.set(KEY + BACKUP_SUFFIX, good);
  assert.equal(readSaveWithBackup(missingWithBackup, KEY, graph).outcome, LOAD_OUTCOMES.MISSING, "a missing live record must not fall back");

  const deniedStore = memoryStorage({ denyRead: true });
  assert.equal(readSaveWithBackup(deniedStore, KEY, graph).outcome, LOAD_OUTCOMES.STORAGE_DENIED);
});

test("a damaged previous record is never reinstated as a restore", () => {
  const graph = createHouseGraph();
  const newer = serializeSave({ ...createNewGame(graph), score: 7 });
  const st = memoryStorage({ corruptFirst: 1 });
  st.data.set(KEY, "{damaged");
  const result = writeSaveVerified(st, KEY, newer, graph);
  assert.equal(result.outcome, SAVE_OUTCOMES.VERIFY_FAILED);
  assert.equal(result.previousRestored, false, "no verified record exists to restore");
  assert.notEqual(st.data.get(KEY), "{damaged");
});
