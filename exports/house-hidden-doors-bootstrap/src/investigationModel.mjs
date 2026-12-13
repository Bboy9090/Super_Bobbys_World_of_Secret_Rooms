// Pure investigation models: the relic roster, collection progress and route states.
// Everything here is derived from the room configuration and real reducer/app state.
// Relics are the bonus collectibles (physical objects). Story clues and the six primary
// discoveries are a separate class and never count toward the relic denominator.
import { DOOR_STATES } from "./doorGraph.mjs";

export function relicRoster(roomConfigs, roomOrder) {
  const rooms = {};
  let total = 0;
  for (const roomId of roomOrder) {
    const items = (roomConfigs[roomId]?.bonusItems ?? []).map((b) => ({ id: b.id, label: b.label, room: roomId }));
    rooms[roomId] = items;
    total += items.length;
  }
  return { rooms, total };
}

// Collection progress counts only relics that exist in the roster, so stale ids never inflate it.
export function relicProgress(roster, foundBonus) {
  const byRoom = {};
  let collected = 0;
  for (const [roomId, items] of Object.entries(roster.rooms)) {
    const found = new Set(foundBonus?.[roomId] ?? []);
    const count = items.filter((i) => found.has(i.id)).length;
    byRoom[roomId] = { collected: count, total: items.length };
    collected += count;
  }
  return { collected, total: roster.total, byRoom };
}

// Undiscovered relics are never reported as collected.
export function relicStatus(roster, foundBonus, relicId) {
  for (const [roomId, items] of Object.entries(roster.rooms)) {
    const item = items.find((i) => i.id === relicId);
    if (item) {
      const collected = (foundBonus?.[roomId] ?? []).includes(relicId);
      return { ...item, collected, status: collected ? "collected" : "not-found" };
    }
  }
  return null;
}

// Route states for the house chain. Doors are one-way, so explored rooms are behind the player and
// are shown but never offered as destinations. Gates stay with the reducer: this only describes them.
export function describeRoute({ currentRoom, doorStates, newlyRevealed = new Set() }, graph, roomOrder) {
  const curIdx = roomOrder.indexOf(currentRoom);
  return roomOrder.map((roomId, i) => {
    const room = graph.rooms[roomId];
    const base = { room: roomId, wing: room?.wing ?? "", index: i, door: null, newlyRevealed: false };
    if (roomId === currentRoom) return { ...base, state: "current", label: "You are here" };
    if (i < curIdx) return { ...base, state: "explored", label: "Explored" };
    if (i > curIdx + 1 || curIdx < 0) return { ...base, state: "beyond", label: "Beyond the next door" };
    // i === curIdx + 1: the door from the current room into the next room.
    const door = Object.values(graph.doors).find((d) => d.from === currentRoom && d.to === roomId);
    if (!door) return { ...base, state: "beyond", label: "No connecting door" };
    const doorState = doorStates?.[door.id] ?? door.initialState;
    const fresh = newlyRevealed.has(door.id);
    const common = { ...base, door: door.id, newlyRevealed: fresh };
    if (doorState === DOOR_STATES.HIDDEN) return { ...common, state: "concealed", label: "Concealed passage" };
    if (doorState === DOOR_STATES.LOCKED) return { ...common, state: "locked", label: door.requiredItem ? `Locked: needs ${door.requiredItem}` : "Locked" };
    if (doorState === DOOR_STATES.OPEN) return { ...common, state: "open", label: "Open" };
    return { ...common, state: "accessible", label: "Revealed: can be opened" };
  });
}

// Doors whose state moved from hidden or locked to revealed or open between two snapshots.
export function newlyRevealedDoors(previous, current) {
  const out = new Set();
  if (!previous) return out;
  for (const [doorId, now] of Object.entries(current)) {
    const before = previous[doorId];
    if ((before === DOOR_STATES.HIDDEN || before === DOOR_STATES.LOCKED) && (now === DOOR_STATES.REVEALED || now === DOOR_STATES.OPEN)) {
      out.add(doorId);
    }
  }
  return out;
}

// The room order must be the single chain the graph describes. Returns problems, or [] when sound.
export function verifyChain(graph, roomOrder) {
  const problems = [];
  for (let i = 0; i < roomOrder.length - 1; i += 1) {
    const from = roomOrder[i];
    const to = roomOrder[i + 1];
    if (!Object.values(graph.doors).some((d) => d.from === from && d.to === to)) problems.push(`no door ${from} -> ${to}`);
  }
  const backDoors = Object.values(graph.doors).filter((d) => roomOrder.indexOf(d.to) < roomOrder.indexOf(d.from));
  if (backDoors.length) problems.push(`unexpected back door(s): ${backDoors.map((d) => d.id).join(", ")}`);
  return problems;
}
