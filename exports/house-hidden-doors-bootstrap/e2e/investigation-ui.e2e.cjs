// Investigation interface: relic inspection, contextual route, booster states and expanded mobile view.
// Real browser events only (mouse, keyboard and CDP-backed touch on a 390 x 844 phone emulation).
// Browser emulation only: this is not native mobile, physical-device or native fullscreen qualification.
// Usage: HHD_URL=http://127.0.0.1:PORT/index.html HHD_OUT=<dir> node e2e/investigation-ui.e2e.cjs
const { chromium } = require("playwright");
const os = require("os");

const BASE_URL = process.env.HHD_URL || "http://127.0.0.1:8765/index.html";
const URL = BASE_URL.replace(/\?.*$/, "") + "?foyer=glb";
const OUT = process.env.HHD_OUT || os.tmpdir();
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
};
const hotspot = (page, id) => page.locator(`g.hidden-obj[data-hotspot="${id}"]`);
const hitAt = (page, x, y) => page.evaluate(([px, py]) => {
  const el = document.elementFromPoint(px, py);
  const g = el && el.closest("g.hidden-obj");
  return g ? g.dataset.hotspot : null;
}, [x, y]);
const centreOf = (page, id) => page.locator(`g.hidden-obj[data-hotspot="${id}"]`).evaluate((g) => {
  const r = g.querySelector(".hit-region").getBoundingClientRect();
  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
});
const stageState = (page) => page.evaluate(() => {
  const v = document.querySelector(".scene-viewport");
  return {
    expanded: document.body.classList.contains("scene-expanded"),
    stage: document.querySelector(".scene-stage")?.classList.contains("is-expanded") ?? false,
    exit: Boolean(document.querySelector(".scene-stage .scene-exit")),
    vw: v ? v.getBoundingClientRect().width : 0,
    vh: v ? v.getBoundingClientRect().height : 0,
  };
});

(async () => {
  const browser = await chromium.launch(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : {});
  const errors = [];

  // ---- Desktop: relic inspection, route and booster states ----
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, deviceScaleFactor: 1, reducedMotion: "reduce" });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(URL, { waitUntil: "load" });
    await page.waitForFunction(() => document.querySelector("#hud-score") !== null);
    await page.waitForTimeout(300);

    check("relic total is the house roster (30), not the six primary discoveries", (await page.textContent("#relic-count")).includes("of 30"), await page.textContent("#relic-count"));
    const chips = await page.locator("#relic-list .relic-chip").count();
    check("relic list shows this room's five relics", chips === 5, `chips=${chips}`);
    check("undiscovered relics are not shown as collected", (await page.locator(".relic-chip--collected").count()) === 0);

    await hotspot(page, "foyer-pocket-watch").locator(".hit-region").click({ force: true });
    await page.waitForTimeout(250);
    check("finding a relic marks only that relic collected", (await page.locator('.relic-chip[data-relic="foyer-pocket-watch"]').getAttribute("class")).includes("relic-chip--collected"));
    check("collected relic counts toward the house total", (await page.textContent("#relic-count")).includes("Relics collected: 1 of 30"), await page.textContent("#relic-count"));
    check("unfound neighbour stays not collected", (await page.locator('.relic-chip[data-relic="foyer-wax-seal"]').getAttribute("class")).includes("relic-chip--open"));

    await page.locator('.relic-chip[data-relic="foyer-wax-seal"]').click();
    const detail = await page.textContent("#relic-detail");
    check("selecting a relic updates the inspection detail", /Crimson Wax Seal/.test(detail) && /not yet found/.test(detail), detail);

    const route = await page.evaluate(() => Object.fromEntries([...document.querySelectorAll(".route-strip li")].map((li) => [li.dataset.room, li.dataset.state])));
    check("route marks the current room", route.foyer === "current", JSON.stringify(route));
    check("route offers the adjacent revealed door as accessible", route.library === "accessible", JSON.stringify(route));
    check("route keeps rooms beyond the next door unavailable", route.attic === "beyond" && route.workshop === "beyond", JSON.stringify(route));

    const doorState = () => page.textContent('[data-door="foyer-library"] .door-state');
    check("the foyer door starts revealed, not open", (await doorState()) === "revealed", await doorState());
    await page.locator('[data-door="foyer-library"] button').click();
    await page.waitForTimeout(150);
    check("opening the door goes through the reducer (state becomes open)", (await doorState()) === "open", await doorState());
    await page.locator('[data-door="foyer-library"] button').click();
    await page.waitForTimeout(250);
    const room = await page.getAttribute(".route-strip li[data-state='current']", "data-room");
    check("traversal moves the player into the library", room === "library", `current=${room}`);
    const back = await page.evaluate(() => {
      const strip = document.querySelector(".route-strip li[data-room='foyer'] button");
      const doorBack = document.querySelector('[data-door="foyer-library"]');
      return { stripButton: Boolean(strip), doorCard: Boolean(doorBack) };
    });
    check("no return route is offered to an explored room", !back.stripButton && !back.doorCard, JSON.stringify(back));
    const exploredState = await page.getAttribute(".route-strip li[data-room='foyer']", "data-state");
    check("the foyer is shown as explored, not as a destination", exploredState === "explored", exploredState);

    await ctx.close();
  }

  // ---- Booster states and timing ----
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 900 }, reducedMotion: "reduce" });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(URL, { waitUntil: "load" });
    await page.waitForFunction(() => document.querySelector("#hud-score") !== null);
    const st = (id) => page.getAttribute(id, "data-state");
    check("magnifier starts available", (await st("#btn-hint")) === "available", await st("#btn-hint"));
    check("freeze is available in timed mode", (await st("#btn-freeze")) === "available", await st("#btn-freeze"));
    await page.click("#btn-lantern");
    check("lantern shows active when on", (await st("#btn-lantern")) === "active", await st("#btn-lantern"));
    await page.click("#btn-lantern");
    check("lantern returns to available when off", (await st("#btn-lantern")) === "available");
    await page.click("#btn-hint");
    check("magnifier shows active immediately after use", (await st("#btn-hint")) === "active", await st("#btn-hint"));
    await page.waitForTimeout(5900);
    check("magnifier state returns to available on its own, without another action", (await st("#btn-hint")) === "available", await st("#btn-hint"));
    await page.click("#mode-toggle");
    check("freeze is unavailable in relaxed mode", (await st("#btn-freeze")) === "unavailable", await st("#btn-freeze"));
    await page.click("#mode-toggle");
    await page.focus("#btn-lantern");
    await page.keyboard.press("Enter");
    check("keyboard activation toggles the lantern", (await st("#btn-lantern")) === "active");
    await ctx.close();
  }

  // ---- Phone: expanded investigation, touch, keyboard, exit, resize, Mirror Mist ----
  {
    const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, hasTouch: true, isMobile: true, reducedMotion: "reduce" });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.goto(URL, { waitUntil: "load" });
    await page.waitForFunction(() => document.querySelector("#hud-score") !== null);
    await page.waitForTimeout(300);

    const before = await stageState(page);
    check("phone starts with the scene in the page, not expanded", !before.expanded && !before.exit);

    const c0 = await centreOf(page, "foyer-pocket-watch");
    check("hit mapping resolves the pocket watch before expansion", (await hitAt(page, c0.x, c0.y)) === "foyer-pocket-watch");

    await page.locator('[data-zoom="expand"]').tap();
    await page.waitForTimeout(250);
    const exp = await stageState(page);
    check("expand switches to the expanded view", exp.expanded && exp.stage, JSON.stringify(exp));
    check("expanded view shows an exit control", exp.exit);
    check("expanded scene is at least as wide as before", exp.vw >= before.vw - 1, `${before.vw} -> ${exp.vw}`);
    const c1 = await centreOf(page, "foyer-pocket-watch");
    check("hit mapping stays synchronised after expansion", (await hitAt(page, c1.x, c1.y)) === "foyer-pocket-watch");

    await page.locator('[data-zoom="in"]').tap();
    await page.waitForTimeout(150);
    check("zoom still works in the expanded view", (await page.getAttribute(".scene-viewport", "data-zoom")) === "1.50");
    await page.locator('[data-zoom="reset"]').tap();
    await page.waitForTimeout(150);

    await page.locator(".scene-exit").tap();
    await page.waitForTimeout(250);
    check("the exit control returns to the page view", !(await stageState(page)).expanded);

    await page.locator('[data-zoom="expand"]').tap();
    await page.waitForTimeout(150);
    await page.keyboard.press("Escape");
    await page.waitForTimeout(150);
    check("Escape leaves the expanded view", !(await stageState(page)).expanded);

    await page.focus('[data-zoom="expand"]');
    await page.keyboard.press("Enter");
    await page.waitForTimeout(150);
    check("keyboard activation expands the view", (await stageState(page)).expanded);
    const focused = await page.evaluate(() => document.activeElement?.className ?? "");
    check("focus moves to the exit control on expansion", /scene-exit/.test(focused), focused);

    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForTimeout(250);
    const land = await stageState(page);
    check("landscape resize refits the expanded scene to the shorter screen", land.expanded && land.vw <= 480 + 2, `vw=${land.vw} vh=${land.vh}`);
    const c2 = await centreOf(page, "foyer-pocket-watch");
    check("hit mapping stays synchronised after resize", (await hitAt(page, c2.x, c2.y)) === "foyer-pocket-watch");

    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(200);
    await page.locator(".scene-exit").tap();
    await page.waitForTimeout(150);

    await page.selectOption("#challenge-select", "mirror_mist");
    await page.waitForTimeout(300);
    await page.locator('[data-zoom="expand"]').tap();
    await page.waitForTimeout(200);
    const mm = await centreOf(page, "foyer-pocket-watch");
    check("Mirror Mist keeps hit mapping in the expanded view", (await hitAt(page, mm.x, mm.y)) === "foyer-pocket-watch");
    check("Mirror Mist scene is marked on the viewport", (await page.getAttribute(".scene-viewport", "class")).includes("mirror-mist"));
    await page.screenshot({ path: `${OUT}/investigation-expanded-mirror-mist-390.png` });
    await ctx.close();
  }

  await browser.close();
  const failed = results.filter((r) => !r.ok);
  check("no page errors during the investigation checks", errors.length === 0, errors.slice(0, 3).join(" | "));
  const passed = results.filter((r) => r.ok).length;
  console.log(`\ninvestigation-ui checks: ${passed}/${results.length} passed`);
  process.exit(failed.length ? 1 : 0);
})().catch((err) => { console.error(err); process.exit(1); });
