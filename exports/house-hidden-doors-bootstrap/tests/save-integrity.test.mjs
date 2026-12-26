import test from "node:test";
import assert from "node:assert/strict";
import { createHouseGraph } from "../src/doorGraph.mjs";
import { createNewGame } from "../src/gameReducer.mjs";
import { serializeSave, parseSave, writeSaveVerified, readSaveWithBackup, BACKUP_SUFFIX } from "../src/saveState.mjs";

const graph = createHouseGraph();
const key = "fixture";
const backup = key + BACKUP_SUFFIX;
const first = serializeSave(createNewGame(graph));
const second = serializeSave({ ...createNewGame(graph), currentRoom: "library" });

function fixture(entries = []) {
  const records = new Map(entries);
  return { records, getItem: k => records.get(k) ?? null, setItem: (k, v) => records.set(k, v), removeItem: k => records.delete(k) };
}

test("first save verifies; second preserves previous v1 bytes and current timestamp", () => {
  const s = fixture();
  assert.equal(writeSaveVerified(s, key, first, graph).outcome, "verified");
  assert.equal(s.getItem(backup), null);
  assert.equal(writeSaveVerified(s, key, second, graph).outcome, "verified");
  assert.equal(s.getItem(backup), first);
  assert.deepEqual(readSaveWithBackup(s, key, graph), { outcome: "loaded", source: "live", state: parseSave(second, graph) });
});

test("a silently ignored live write is a failure, not a saved status", () => {
  const s = fixture([[key, first]]);
  const original = s.setItem;
  s.setItem = (k,v) => { if (k !== key) original(k,v); };
  assert.deepEqual(writeSaveVerified(s, key, second, graph), { outcome: "failed", stage: "live", previousVerified: true });
  assert.equal(s.getItem(key), first);
  assert.equal(s.getItem(backup), first);
});

test("corrupt live write rolls back exact previous bytes, including when write throws", () => {
  for (const throws of [false,true]) {
    const s = fixture([[key, first]]); const original = s.setItem;
    let once = true;
    s.setItem = (k,v) => {
      if (k === key && once) { once = false; original(k,"{"); if (throws) throw Error("interrupted write"); }
      else original(k,v);
    };
    assert.equal(writeSaveVerified(s, key, second, graph).previousVerified, true);
    assert.equal(s.getItem(key), first); assert.equal(s.getItem(backup), first);
  }
});

test("first corrupted write removes the unverified record", () => {
  const s = fixture();
  s.setItem = (k,v) => s.records.set(k,"{");
  assert.equal(writeSaveVerified(s,key,first,graph).previousVerified,true);
  assert.equal(s.getItem(key),null);
});

test("backup quota or ignored backup write leaves the live record untouched", () => {
  for (const throws of [false,true]) {
    const s = fixture([[key,first]]); const original = s.setItem;
    s.setItem=(k,v)=>{ if(k===backup){if(throws)throw new DOMException("full","QuotaExceededError");return;}original(k,v);};
    assert.equal(writeSaveVerified(s,key,second,graph).stage,"backup");
    assert.equal(s.getItem(key),first);
  }
});

test("damaged primary recovers only from a parse-verified backup without mutation", () => {
  const s=fixture([[key,"{"],[backup,first]]);
  assert.deepEqual(readSaveWithBackup(s,key,graph),{outcome:"loaded",source:"backup",state:parseSave(first,graph)});
  assert.equal(writeSaveVerified(s,key,second,graph).outcome,"blocked");
  assert.equal(s.getItem(key),"{");assert.equal(s.getItem(backup),first);
  s.setItem(backup,"{");
  assert.equal(readSaveWithBackup(s,key,graph).outcome,"damaged");
});

test("unsupported versions, missing and denied primary never fall back", () => {
  const future=JSON.stringify({...JSON.parse(first),schemaVersion:2});
  const s=fixture([[key,future],[backup,first]]);
  assert.equal(readSaveWithBackup(s,key,graph).outcome,"unsupported");
  assert.equal(writeSaveVerified(s,key,second,graph).outcome,"blocked");
  assert.equal(s.getItem(key),future);assert.equal(s.getItem(backup),first);
  s.removeItem(key);assert.equal(readSaveWithBackup(s,key,graph).outcome,"missing");
  s.getItem=()=>{throw new DOMException("denied","SecurityError");};
  assert.equal(readSaveWithBackup(s,key,graph).outcome,"unavailable");
  assert.equal(writeSaveVerified(s,key,second,graph).outcome,"failed");
});

test("different valid read-back is never blindly overwritten", () => {
  const s=fixture([[key,first]]);const other=serializeSave({...createNewGame(graph),currentRoom:"attic"});const original=s.setItem;
  s.setItem=(k,v)=>original(k,k===key?other:v);
  assert.equal(writeSaveVerified(s,key,second,graph).outcome,"failed");
  assert.equal(s.getItem(key),other);
  assert.equal(s.getItem(backup),first);
});


test("detached backup and unsupported backup are not accidentally repurposed", () => {
  const s=fixture([[backup,first]]);
  assert.equal(writeSaveVerified(s,key,second,graph).stage,"detached-backup");
  assert.equal(s.getItem(key),null);assert.equal(s.getItem(backup),first);
  const future=JSON.stringify({...JSON.parse(first),schemaVersion:2});
  s.setItem(key,first);s.setItem(backup,future);
  assert.equal(writeSaveVerified(s,key,second,graph).stage,"backup-version");
  assert.equal(s.getItem(key),first);assert.equal(s.getItem(backup),future);
});
