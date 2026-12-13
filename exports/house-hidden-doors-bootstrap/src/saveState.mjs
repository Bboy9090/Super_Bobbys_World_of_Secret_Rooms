import { DOOR_STATES } from "./doorGraph.mjs";

export const SAVE_SCHEMA_VERSION = 1;

export function serializeSave(state) {
  return JSON.stringify({
    schemaVersion: SAVE_SCHEMA_VERSION,
    savedAt: new Date(0).toISOString(),
    state,
  });
}

export function parseSave(serialized, graph) {
  const payload = JSON.parse(serialized);

  if (payload.schemaVersion !== SAVE_SCHEMA_VERSION) {
    throw new Error("Unsupported save schema version");
  }

  const state = payload.state;
  if (!state || typeof state !== "object") {
    throw new Error("Save state is missing");
  }

  if (!graph.rooms[state.currentRoom]) {
    throw new Error("Save references an unknown room");
  }

  const expectedDoorIds = new Set(Object.keys(graph.doors));
  const savedDoorStates = state.doorStates ?? {};
  const savedDoorIds = Object.keys(savedDoorStates);
  if (savedDoorIds.some((id) => !expectedDoorIds.has(id))) {
    throw new Error("Save door graph contains an unknown door");
  }

  const validDoorStates = new Set(Object.values(DOOR_STATES));
  for (const doorId of savedDoorIds) {
    if (!validDoorStates.has(savedDoorStates[doorId])) {
      throw new Error(`Save contains an invalid door state for ${doorId}`);
    }
  }

  const doorStates = Object.fromEntries(
    Object.entries(graph.doors).map(([doorId, door]) => [
      doorId,
      savedDoorStates[doorId] ?? door.initialState,
    ]),
  );

  if (!Array.isArray(state.inventory) || !Array.isArray(state.discoveredSecrets)) {
    throw new Error("Save inventory or secret ledger is invalid");
  }

  const savedDial = state.puzzles?.workshopCoordinateDial;
  if (savedDial !== undefined) {
    const hasTarget = savedDial && savedDial.targetSequence !== undefined;
    const validTarget =
      !hasTarget ||
      (Array.isArray(savedDial.targetSequence) &&
        savedDial.targetSequence.length === 3 &&
        savedDial.targetSequence.every(
          (value) => Number.isInteger(value) && value >= 1 && value <= 6,
        ));
    if (
      !savedDial ||
      !Array.isArray(savedDial.entered) ||
      typeof savedDial.solved !== "boolean" ||
      savedDial.entered.some(
        (value) => !Number.isInteger(value) || value < 1 || value > 6,
      ) ||
      savedDial.entered.length > 3 ||
      !validTarget
    ) {
      throw new Error("Save workshop dial state is invalid");
    }
  }

  if (state.newGamePlus !== undefined && typeof state.newGamePlus !== "boolean") {
    throw new Error("Save New Game+ flag is invalid");
  }
  if (
    state.seed !== undefined &&
    (!Number.isInteger(state.seed) || state.seed < 1)
  ) {
    throw new Error("Save seed is invalid");
  }

  const puzzles = {
    ...state.puzzles,
    workshopCoordinateDial: savedDial ?? {
      entered: [],
      solved: false,
    },
  };

  return { ...state, doorStates, puzzles };
}

// Explicit persistence outcomes. Each classification comes from the operation that failed,
// never from matching error message text.
export const SAVE_OUTCOMES = Object.freeze({
  VERIFIED: "verified",
  STORAGE_DENIED: "storage_denied",
  QUOTA_EXCEEDED: "quota_exceeded",
  VERIFY_FAILED: "verify_failed",
  INTERRUPTED: "interrupted",
});

export const LOAD_OUTCOMES = Object.freeze({
  LOADED: "loaded",
  MISSING: "missing",
  STORAGE_DENIED: "storage_denied",
  MALFORMED_JSON: "malformed_json",
  UNSUPPORTED_VERSION: "unsupported_version",
  INVALID_SCHEMA: "invalid_schema",
  RESTORE_FAILED: "restore_failed",
});

// Outcomes that mean the stored text exists but is not a usable save. Only these may fall back to the backup slot.
const DAMAGED_OUTCOMES = new Set([
  LOAD_OUTCOMES.MALFORMED_JSON,
  LOAD_OUTCOMES.UNSUPPORTED_VERSION,
  LOAD_OUTCOMES.INVALID_SCHEMA,
]);

export const BACKUP_SUFFIX = ":backup";
export const STAGING_SUFFIX = ":staging";

// Classifies serialized text against the room graph. Used for the live record, the backup slot and staging.
function classifySerialized(serialized, graph) {
  let payload;
  try {
    payload = JSON.parse(serialized);
  } catch {
    return { outcome: LOAD_OUTCOMES.MALFORMED_JSON };
  }
  if (!payload || typeof payload !== "object") return { outcome: LOAD_OUTCOMES.INVALID_SCHEMA };
  if (payload.schemaVersion !== SAVE_SCHEMA_VERSION) {
    return typeof payload.schemaVersion === "number"
      ? { outcome: LOAD_OUTCOMES.UNSUPPORTED_VERSION, detail: String(payload.schemaVersion) }
      : { outcome: LOAD_OUTCOMES.INVALID_SCHEMA };
  }
  // parseSave validates structure against the room graph; failures here mean the record is invalid.
  try {
    return { outcome: LOAD_OUTCOMES.LOADED, state: parseSave(serialized, graph) };
  } catch (error) {
    return { outcome: LOAD_OUTCOMES.INVALID_SCHEMA, detail: String(error?.message ?? error) };
  }
}

export function isVerifiedSave(serialized, graph) {
  return typeof serialized === "string" && classifySerialized(serialized, graph).outcome === LOAD_OUTCOMES.LOADED;
}

// Verified write with an independent backup slot. Order of operations:
//   1. if the current live record is itself a valid save, copy it to the backup slot and verify the copy;
//      a damaged live record is never copied, so it cannot overwrite the last good backup;
//   2. stage the new record and verify it;
//   3. write the live record and verify it;
//   4. on a failed live write, restore the live record from the previous valid save, then from the backup slot,
//      verifying each. A previous record that was already damaged is never reinstated.
// The last valid record survives a failed live write unless the backup slot is also unwritable or the restore
// writes fail as well. Browser storage is still not a durability guarantee.
export function writeSaveVerified(storage, key, serialized, graph) {
  const stagingKey = key + STAGING_SUFFIX;
  const backupKey = key + BACKUP_SUFFIX;
  const cleanup = () => { try { storage.removeItem(stagingKey); } catch { /* best effort */ } };
  const reads = (k, v) => storage.getItem(k) === v;
  const restore = (previous, previousVerified) => {
    if (previous === null) {
      try { storage.removeItem(key); return storage.getItem(key) === null; } catch { return false; }
    }
    const candidates = [];
    if (previousVerified) candidates.push(previous);
    try {
      const backup = storage.getItem(backupKey);
      if (isVerifiedSave(backup, graph)) candidates.push(backup);
    } catch { /* no backup to use */ }
    for (const value of candidates) {
      try {
        storage.setItem(key, value);
        if (storage.getItem(key) === value) return true;
      } catch { /* try the next source */ }
    }
    return false;
  };
  try {
    const previous = storage.getItem(key);
    const previousVerified = isVerifiedSave(previous, graph);
    if (previousVerified) {
      storage.setItem(backupKey, previous);
      if (!reads(backupKey, previous)) { cleanup(); return { outcome: SAVE_OUTCOMES.VERIFY_FAILED, previousRestored: true, stage: "backup" }; }
    }
    storage.setItem(stagingKey, serialized);
    if (!reads(stagingKey, serialized)) { cleanup(); return { outcome: SAVE_OUTCOMES.VERIFY_FAILED, previousRestored: true, stage: "staging" }; }
    storage.setItem(key, serialized);
    if (!reads(key, serialized)) {
      const previousRestored = restore(previous, previousVerified);
      cleanup();
      return { outcome: SAVE_OUTCOMES.VERIFY_FAILED, previousRestored, stage: "live" };
    }
    cleanup();
    return { outcome: SAVE_OUTCOMES.VERIFIED };
  } catch (error) {
    cleanup();
    const quota = error?.name === "QuotaExceededError" || error?.code === 22 || error?.code === 1014;
    const interrupted = error?.name === "AbortError";
    const outcome = quota ? SAVE_OUTCOMES.QUOTA_EXCEEDED : interrupted ? SAVE_OUTCOMES.INTERRUPTED : SAVE_OUTCOMES.STORAGE_DENIED;
    return { outcome, detail: String(error?.name ?? error) };
  }
}

// Reads and classifies a record without touching the current investigation or the stored records.
export function readSaveClassified(storage, key, graph) {
  let serialized;
  try {
    serialized = storage.getItem(key);
  } catch (error) {
    return { outcome: LOAD_OUTCOMES.STORAGE_DENIED, detail: String(error?.name ?? error) };
  }
  if (serialized === null || serialized === undefined) return { outcome: LOAD_OUTCOMES.MISSING };
  return classifySerialized(serialized, graph);
}

// Load with recovery. A damaged live record falls back to the backup slot only when the backup is itself a valid save.
// A missing or unreadable live record never triggers the fallback. The live record is left untouched in every case.
export function readSaveWithBackup(storage, key, graph) {
  const primary = readSaveClassified(storage, key, graph);
  if (!DAMAGED_OUTCOMES.has(primary.outcome)) {
    return primary.outcome === LOAD_OUTCOMES.LOADED ? { ...primary, source: "live" } : primary;
  }
  let backup;
  try {
    backup = storage.getItem(key + BACKUP_SUFFIX);
  } catch {
    return primary;
  }
  if (backup === null || backup === undefined) return primary;
  const recovered = classifySerialized(backup, graph);
  if (recovered.outcome !== LOAD_OUTCOMES.LOADED) return primary;
  return { outcome: LOAD_OUTCOMES.LOADED, state: recovered.state, source: "backup", primaryOutcome: primary.outcome };
}
