import { DOOR_STATES } from "./doorGraph.mjs";
import {
  DEFAULT_DIAL_SEQUENCE,
  generateDialPermutation,
  normalizeSeed,
} from "./cluePermutation.mjs";

export function createInitialState(graph, options = {}) {
  const newGamePlus = Boolean(options?.newGamePlus);
  const seed = newGamePlus ? normalizeSeed(options?.seed ?? 1337) : undefined;
  const targetSequence = newGamePlus
    ? (Array.isArray(options?.dialSequence) && options.dialSequence.length === 3
        ? [...options.dialSequence]
        : generateDialPermutation(seed, true))
    : undefined;

  const base = {
    currentRoom: "foyer",
    inventory: [],
    discoveredSecrets: [],
    puzzles: {
      workshopCoordinateDial: targetSequence
        ? { entered: [], solved: false, targetSequence }
        : { entered: [], solved: false },
    },
    doorStates: Object.fromEntries(
      Object.values(graph.doors).map((door) => [door.id, door.initialState]),
    ),
  };

  if (newGamePlus) {
    base.newGamePlus = true;
    base.seed = seed;
  }
  return base;
}

export function addItem(state, itemId) {
  if (state.inventory.includes(itemId)) return state;
  return { ...state, inventory: [...state.inventory, itemId] };
}

export function revealDoor(state, doorId) {
  if (!(doorId in state.doorStates)) throw new Error("Unknown door");
  if (state.doorStates[doorId] !== DOOR_STATES.HIDDEN) return state;
  return {
    ...state,
    doorStates: { ...state.doorStates, [doorId]: DOOR_STATES.LOCKED },
  };
}

export function openDoor(state, graph, doorId) {
  const door = graph.doors[doorId];
  if (!door) throw new Error("Unknown door");

  const current = state.doorStates[doorId];
  if (current === DOOR_STATES.HIDDEN) {
    throw new Error("Door has not been revealed");
  }

  if (door.requiredItem && !state.inventory.includes(door.requiredItem)) {
    throw new Error(`Missing required item: ${door.requiredItem}`);
  }

  return {
    ...state,
    doorStates: { ...state.doorStates, [doorId]: DOOR_STATES.OPEN },
  };
}

export function traverseDoor(state, graph, doorId) {
  const door = graph.doors[doorId];
  if (!door) throw new Error("Unknown door");
  if (state.doorStates[doorId] !== DOOR_STATES.OPEN) {
    throw new Error("Door is not open");
  }
  if (state.currentRoom !== door.from) {
    throw new Error("Player is not at this door");
  }
  return { ...state, currentRoom: door.to };
}


export const WORKSHOP_DIAL_SOLUTION = DEFAULT_DIAL_SEQUENCE;

export function turnWorkshopDial(state, value) {
  if (!Number.isInteger(value) || value < 1 || value > 6) {
    throw new Error("Dial position must be an integer from 1 through 6");
  }

  const current = state.puzzles?.workshopCoordinateDial ?? {
    entered: [],
    solved: false,
  };
  if (current.solved) return state;

  const targetSequence =
    Array.isArray(current.targetSequence) && current.targetSequence.length === 3
      ? current.targetSequence
      : WORKSHOP_DIAL_SOLUTION;
  const preserveTarget = Array.isArray(current.targetSequence)
    ? { targetSequence: [...current.targetSequence] }
    : {};

  const expectedIndex = current.entered.length;
  const expected = targetSequence[expectedIndex];

  if (value !== expected) {
    return {
      ...state,
      puzzles: {
        ...state.puzzles,
        workshopCoordinateDial: {
          entered: [],
          solved: false,
          ...preserveTarget,
        },
      },
    };
  }

  const entered = [...current.entered, value];
  const solved = entered.length === targetSequence.length;
  return {
    ...state,
    puzzles: {
      ...state.puzzles,
      workshopCoordinateDial: {
        entered,
        solved,
        ...preserveTarget,
      },
    },
  };
}
