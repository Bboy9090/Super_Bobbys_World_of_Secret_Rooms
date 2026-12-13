// Investigation save and load regression: real Save/Load buttons, real localStorage, injected storage faults.
// Faults are injected by wrapping Storage.prototype in an init script, so the page's own staged write,
// read-back verification and rollback code runs unchanged. Browser storage is not a durability guarantee;
// this suite checks the application's responses to the failures it can observe.
// Usage: HHD_URL=http://127.0.0.1:PORT/index.html HHD_OUT=<dir> node e2e/persistence-regression.e2e.cjs
const { chromium } = require("playwright");
const os = require("os");

const BASE_URL = process.env.HHD_URL || "http://127.0.0.1:8765/index.html";
const URL = BASE_URL.replace(/\?.*$/, "") + "?foyer=glb";
const OUT = process.env.HHD_OUT || os.tmpdir();
const KEY = "bobbys-house-hidden-doors:save:v1";
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
};

// Fault layer. Mode is set per test via window.__hhdFault.mode; it defaults to a transparent pass-through.
const FAULT_INIT = () => {
  const realGet = Storage.prototype.getItem;
  const realSet = Storage.prototype.setItem;
  const realRemove = Storage.prototype.removeItem;
  const LIVE = "bobbys-house-hidden-doors:save:v1";
  const BACKUP = LIVE + ":backup";
  const fault = (name) => { const e = new Error(name); e.name = name; return e; };
  window.__hhdFault = { mode: null, liveWrites: 0, liveCorruptedOnce: false };
  Storage.prototype.getItem = function (k) {
    if (window.__hhdFault.mode === "deny-read" && k === LIVE) throw fault("SecurityError");
    return realGet.call(this, k);
  };
  Storage.prototype.setItem = function (k, v) {
    const f = window.__hhdFault;
    const live = k === LIVE;
    const stage = k === LIVE + ":staging";
    if (f.mode === "deny-write" && (live || stage)) throw fault("SecurityError");
    if (f.mode === "quota" && (live || stage)) throw fault("QuotaExceededError");
    if (f.mode === "stage-corrupt" && stage) return realSet.call(this, k, v + "x");
    if (f.mode === "backup-corrupt" && k === BACKUP) return realSet.call(this, k, v + "x");
    if (f.mode === "live-corrupt" && live && !f.liveCorruptedOnce) { f.liveCorruptedOnce = true; return realSet.call(this, k, v + "x"); }
    if (f.mode === "rollback-corrupt" && live) { f.liveWrites += 1; return realSet.call(this, k, v + "x"); }
    if (f.mode === "interrupt" && live) throw fault("AbortError");
    return realSet.call(this, k, v);
  };
  Storage.prototype.removeItem = function (k) { return realRemove.call(this, k); };
};

async function openPage(context) {
  const page = await context.newPage();
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(URL, { waitUntil: "load" });
  await page.waitForFunction(() => document.querySelector("#hud-score") !== null);
  await page.waitForTimeout(200);
  return page;
}
const status = (page) => page.textContent("#status");
const setFault = (page, mode) => page.evaluate((m) => { window.__hhdFault.mode = m; window.__hhdFault.liveWrites = 0; window.__hhdFault.liveCorruptedOnce = false; }, mode);
const stored = (page, key = KEY) => page.evaluate((k) => localStorage.getItem(k), key);
const storedKeys = (page) => page.evaluate(() => Object.keys(localStorage));
const putRaw = (page, value, key = KEY) => page.evaluate(([k, v]) => localStorage.setItem(k, v), [key, value]);
const enterLibrary = async (page) => {
  // If the library door is not present, the investigation is already elsewhere: record that in the checks, do not block.
  if ((await page.locator('[data-door="foyer-library"] button').count()) === 0) return;
  await page.locator('[data-door="foyer-library"] button').click();
  await page.waitForTimeout(120);
  await page.locator('[data-door="foyer-library"] button').click();
  await page.waitForTimeout(200);
};
const roomTitle = (page) => page.textContent('[data-testid="room-title"]');
const errors = [];

(async () => {
  const browser = await chromium.launch(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : {});
  const newContext = async () => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
    await ctx.addInitScript(FAULT_INIT);
    return ctx;
  };

  // 1. Successful verified save, then successful restoration after a reload.
  {
    const ctx = await newContext();
    const page = await openPage(ctx);
    await enterLibrary(page);
    check("progress: the player is in the library before saving", (await roomTitle(page)).includes("Library"), await roomTitle(page));
    await page.click("#save");
    check("successful save reports verified persistence", /saved and verified/i.test(await status(page)), await status(page));
    const record = await stored(page);
    check("successful save writes a schema-versioned record", record !== null && JSON.parse(record).schemaVersion === 1);
    check("successful save leaves no staging key behind", !(await storedKeys(page)).some((k) => k.endsWith(":staging")));
    await page.reload({ waitUntil: "load" });
    await page.waitForFunction(() => document.querySelector("#hud-score") !== null);
    await page.click("#load");
    await page.waitForTimeout(150);
    check("successful restoration returns the player to the saved room", /restored/i.test(await status(page)) && (await roomTitle(page)).includes("Library"), `${await status(page)} | ${await roomTitle(page)}`);
    await ctx.close();
  }

  // 2. Missing, malformed, invalid schema, unsupported version: each is classified and the live game is kept.
  {
    const ctx = await newContext();
    const page = await openPage(ctx);
    await page.click("#load");
    check("missing record is reported as missing", /No saved investigation/.test(await status(page)), await status(page));

    await putRaw(page, "{not json");
    await page.click("#load");
    check("malformed JSON is reported as damaged and not loaded", /damaged/.test(await status(page)) && (await roomTitle(page)).includes("Foyer"), await status(page));

    await putRaw(page, JSON.stringify({ schemaVersion: 1, state: { currentRoom: "nowhere" } }));
    await page.click("#load");
    check("invalid schema is reported as failed validation", /failed validation/.test(await status(page)), await status(page));

    await putRaw(page, JSON.stringify({ schemaVersion: 99, state: {} }));
    await page.click("#load");
    check("unsupported version is reported as unsupported", /unsupported save version/.test(await status(page)), await status(page));
    check("failed loads never change the current investigation", (await roomTitle(page)).includes("Foyer"), await roomTitle(page));
    await ctx.close();
  }

  // 3. Storage denial on read and on write; quota exhaustion; interrupted write.
  {
    const ctx = await newContext();
    const page = await openPage(ctx);
    await setFault(page, "deny-read");
    await page.click("#load");
    check("storage denial on read is reported as blocked", /storage is blocked/.test(await status(page)), await status(page));

    await setFault(page, "deny-write");
    await page.click("#save");
    check("storage denial on write is reported as blocked, progress continues", /storage is blocked/.test(await status(page)) && (await roomTitle(page)).includes("Foyer"), await status(page));

    await setFault(page, "quota");
    await page.click("#save");
    check("quota exhaustion is reported as full storage", /storage is full/.test(await status(page)), await status(page));
    await ctx.close();
  }

  // 4. Previous valid record survives failed writes. A rollback failure can leave the live record damaged;
  //    the guarantee in that case is recovery of the last verified record from the independent backup slot.
  {
    const ctx = await newContext();
    const page = await openPage(ctx);
    await page.click("#save");
    const previous = await stored(page);
    check("baseline valid save exists before the failure tests", previous !== null);
    await enterLibrary(page);

    await setFault(page, "stage-corrupt");
    await page.click("#save");
    check("staging verification failure is reported", /did not keep the record/.test(await status(page)), await status(page));
    check("staging verification failure keeps the previous valid record", (await stored(page)) === previous);
    check("staging verification failure cleans up its staging key", !(await storedKeys(page)).some((k) => k.endsWith(":staging")));

    await setFault(page, "live-corrupt");
    await page.click("#save");
    check("live-record verification failure is reported", /did not keep the record/.test(await status(page)), await status(page));
    check("live-record verification failure restores the previous record", (await stored(page)) === previous);

    await setFault(page, "rollback-corrupt");
    await page.click("#save");
    check("rollback verification failure is reported as unverified, not as a clean failure", /could not be re-verified/.test(await status(page)), await status(page));
    check("rollback failure leaves the live record changed (observed fault effect)", (await stored(page)) !== previous);
    check("independent backup slot holds the previous verified record", (await stored(page, KEY + ":backup")) === previous);

    await page.click("#load");
    await page.waitForTimeout(150);
    check("load recovers the previous verified record from the backup slot", /backup slot/.test(await status(page)) && (await roomTitle(page)).includes("Foyer"), `${await status(page)} | ${await roomTitle(page)}`);

    await enterLibrary(page);
    await setFault(page, "interrupt");
    await page.click("#save");
    check("interrupted write is reported as interrupted", /interrupted/.test(await status(page)), await status(page));
    await setFault(page, null);
    await page.reload({ waitUntil: "load" });
    await page.waitForFunction(() => document.querySelector("#hud-score") !== null);
    check("an interrupted write leaves the backup slot intact", (await stored(page, KEY + ":backup")) === previous);
    await enterLibrary(page);
    await page.click("#load");
    await page.waitForTimeout(150);
    check("after an interrupted write the application still recovers the previous record", /backup slot/.test(await status(page)) && (await roomTitle(page)).includes("Foyer"), `${await status(page)} | ${await roomTitle(page)}`);
    await ctx.close();
  }

  // 4b. Backup slot cannot be verified: the save stops before the live record is touched.
  {
    const ctx = await newContext();
    const page = await openPage(ctx);
    await page.click("#save");
    const previous = await stored(page);
    await enterLibrary(page);
    await setFault(page, "backup-corrupt");
    await page.click("#save");
    check("backup verification failure is reported and the previous save kept", /did not keep the record/.test(await status(page)), await status(page));
    check("backup verification failure leaves the live record untouched", (await stored(page)) === previous);
    check("backup verification failure cleans up its staging key", !(await storedKeys(page)).some((k) => k.endsWith(":staging")));
    await setFault(page, null);
    await ctx.close();
  }

  // 4c. Damaged live record with a verified backup: the application recovers, leaves the damage in place, and the next save repairs it.
  {
    const ctx = await newContext();
    const page = await openPage(ctx);
    await page.click("#save");
    const foyerRecord = await stored(page);
    await enterLibrary(page);
    await page.click("#save");
    check("backup holds the record that was live before the latest save", (await stored(page, KEY + ":backup")) === foyerRecord);
    await putRaw(page, "{damaged");
    await page.reload({ waitUntil: "load" });
    await page.waitForFunction(() => document.querySelector("#hud-score") !== null);
    await page.click("#load");
    await page.waitForTimeout(150);
    check("damaged live record is recovered from the backup slot", /backup slot/.test(await status(page)) && (await roomTitle(page)).includes("Foyer"), `${await status(page)} | ${await roomTitle(page)}`);
    check("recovery does not rewrite the damaged live record", (await stored(page)) === "{damaged");
    await enterLibrary(page);
    await page.click("#save");
    check("the next verified save repairs the live record", /saved and verified/.test(await status(page)) && JSON.parse(await stored(page)).schemaVersion === 1);
    check("a damaged previous record never replaces the backup", (await stored(page, KEY + ":backup")) === foyerRecord);
    await ctx.close();
  }

  // 5. Interrupted operation leaves a stale staging key; load ignores it and the next save clears it.
  {
    const ctx = await newContext();
    const page = await openPage(ctx);
    await page.click("#save");
    const good = await stored(page);
    await putRaw(page, "partial-garbage", KEY + ":staging");
    await page.click("#load");
    check("a stale staging record does not affect loading", /restored/.test(await status(page)), await status(page));
    await page.click("#save");
    check("the next verified save clears a stale staging record", (await stored(page)) === good && !(await storedKeys(page)).some((k) => k.endsWith(":staging")));
    await ctx.close();
  }

  // 6. Concurrent tabs in one browser profile: last verified write wins, and a second tab sees it on Load.
  {
    const ctx = await newContext();
    const a = await openPage(ctx);
    const b = await openPage(ctx);
    await enterLibrary(a);
    await a.click("#save");
    await b.click("#load");
    await b.waitForTimeout(150);
    check("a second tab loads the record saved by the first", /restored/.test(await status(b)) && (await roomTitle(b)).includes("Library"), `${await status(b)} | ${await roomTitle(b)}`);
    await ctx.close();
  }

  await browser.close();
  check("no page errors during persistence checks", errors.length === 0, errors.slice(0, 3).join(" | "));
  const passed = results.filter((r) => r.ok).length;
  console.log(`\npersistence-regression checks: ${passed}/${results.length} passed`);
  process.exit(passed === results.length ? 0 : 1);
})().catch((err) => { console.error(err); process.exit(1); });
