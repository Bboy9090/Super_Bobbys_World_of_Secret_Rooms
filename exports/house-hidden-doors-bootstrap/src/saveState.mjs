import { DOOR_STATES } from "./doorGraph.mjs";

export const SAVE_SCHEMA_VERSION = 1;

export function serializeSave(state) {
  return JSON.stringify({
    schemaVersion: SAVE_SCHEMA_VERSION,
    savedAt: new Date().toISOString(),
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

// Keep the v1 primary slot and wire format. A backup contains only a prior,
// parse-verified save. This is a browser-level read-back check, not a disk flush.
export const BACKUP_SUFFIX = ":backup";

function classifySave(serialized, graph) {
  if (serialized == null) return { outcome: "missing" };
  try {
    const payload = JSON.parse(serialized);
    if (payload?.schemaVersion !== SAVE_SCHEMA_VERSION &&
        Number.isInteger(payload?.schemaVersion)) return { outcome: "unsupported" };
    return { outcome: "loaded", state: parseSave(serialized, graph) };
  } catch {
    return { outcome: "damaged" };
  }
}

export function writeSaveVerified(storage, key, serialized, graph) {
  if (classifySave(serialized, graph).outcome !== "loaded") {
    return { outcome: "failed", stage: "validation" };
  }
  let previous;
  try {
    previous = storage.getItem(key);
    // Do not overwrite a damaged or newer version's record without an explicit
    // repair/migration flow. Loading a backup does not authorize that write.
    if (previous !== null && classifySave(previous, graph).outcome !== "loaded") {
      return { outcome: "blocked", stage: "existing-save" };
    }
    const existingBackup = storage.getItem(key + BACKUP_SUFFIX);
    if (previous === null && existingBackup !== null) {
      // A detached backup may belong to an earlier investigation. Don't create
      // a fresh primary that could later recover that unrelated record.
      return { outcome: "blocked", stage: "detached-backup" };
    }
    if (classifySave(existingBackup, graph).outcome === "unsupported") {
      return { outcome: "blocked", stage: "backup-version" };
    }
    if (previous !== null && existingBackup !== previous) {
      storage.setItem(key + BACKUP_SUFFIX, previous);
      if (storage.getItem(key + BACKUP_SUFFIX) !== previous) {
        return { outcome: "failed", stage: "backup" };
      }
    }
  } catch {
    return { outcome: "failed", stage: "backup" };
  }
  // Avoid overwriting a primary changed during backup creation. This is not a
  // cross-tab lock; independent tabs can still race separate operations.
  try {
    if (storage.getItem(key) !== previous) return { outcome: "failed", stage: "changed" };
  } catch {
    return { outcome: "failed", stage: "read" };
  }
  try {
    storage.setItem(key, serialized);
    if (storage.getItem(key) === serialized) return { outcome: "verified" };
  } catch { /* failed/ambiguous write: inspect before attempting restoration */ }

  let previousVerified = false;
  try {
    const observed = storage.getItem(key);
    if (observed === previous) previousVerified = true;
    else if (classifySave(observed, graph).outcome === "damaged") {
      // A corrupt write can be rolled back from the known previous value.
      // Leave a DIFFERENT valid/unsupported record alone: another tab may own it.
      if (previous === null) storage.removeItem(key);
      else storage.setItem(key, previous);
      previousVerified = storage.getItem(key) === previous;
    }
  } catch { /* unknown primary state; backup remains available if created */ }
  return { outcome: "failed", stage: "live", previousVerified };
}

export function readSaveWithBackup(storage, key, graph) {
  let primary;
  try {
    primary = classifySave(storage.getItem(key), graph);
  } catch {
    return { outcome: "unavailable" };
  }
  if (primary.outcome !== "damaged") {
    return primary.outcome === "loaded" ? { ...primary, source: "live" } : primary;
  }
  try {
    const backup = classifySave(storage.getItem(key + BACKUP_SUFFIX), graph);
    if (backup.outcome === "loaded") return { ...backup, source: "backup" };
  } catch { /* only a verified backup can be presented as restored */ }
  return primary;
}
