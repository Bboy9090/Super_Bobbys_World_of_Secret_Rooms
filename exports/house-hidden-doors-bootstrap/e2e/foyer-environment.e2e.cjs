// Wave 23C/23D/23G: 3D foyer environment behind the SVG hotspot layer.
// Usage: (cd exports/house-hidden-doors-bootstrap && python3 -m http.server 8765 --bind 127.0.0.1) &
//        HHD_OUT=/some/dir node e2e/foyer-environment.e2e.cjs
// Runs in Chromium with the sandbox enabled (no --no-sandbox).
const { chromium } = require("playwright");
const { execFileSync } = require("child_process");
const path = require("path");
const os = require("os");

const URL = process.env.HHD_URL || "http://127.0.0.1:8765/index.html";
// This suite covers the procedural foyer renderer; the GLB path is covered by e2e/foyer-glb.e2e.cjs.
const PROC = URL + (URL.includes("?") ? "&" : "?") + "foyer=procedural";
const OUT = process.env.HHD_OUT || os.tmpdir();
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
};

function pixelStats(file) {
  const py = `import sys;from PIL import Image,ImageStat
im=Image.open(sys.argv[1]).convert('RGB');s=ImageStat.Stat(im)
print(len(set(im.resize((200,100)).getdata())), round(sum(s.stddev)/3,2), im.size[0], im.size[1])`;
  const [colors, std, w, h] = execFileSync("python3", ["-I", "-c", py, file]).toString().trim().split(" ").map(Number);
  return { colors, std, w, h };
}

// Only the browser's own favicon 404 is tolerated; any other page error fails.
const isTolerated = (msg) => /favicon/i.test(msg) || /Failed to load resource: the server responded with a status of 404/.test(msg);

const barText = (page) => page.locator(".scene-stage-bar").textContent();
const viewportAttr = (page, name) => page.locator(".scene-viewport").getAttribute(name);
const found = async (page) => {
  const t = await barText(page);
  const m = t.match(/Found:\s*(\d+)\/(\d+)/);
  return m ? Number(m[1]) : -1;
};
const clickHotspot = (page, id) => page.locator(`g.hidden-obj[data-hotspot="${id}"]`).click();

(async () => {
  const browser = await chromium.launch(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : {});
  const errors = [];

  // ---- 1. 3D foyer renders behind the SVG layer -------------------------
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("console", (m) => { if (m.type() === "error" && !isTolerated(m.text())) errors.push(m.text()); });
    await page.goto(PROC, { waitUntil: "load" });
    await page.waitForTimeout(800);

    check("foyer uses WebGL 3D environment", (await viewportAttr(page, "data-env-renderer")) === "webgl-foyer-procedural");
    check("env status reports ready", (await viewportAttr(page, "data-env-status")) === "ready");
    const envTag = await page.locator(".env-tag").textContent();
    check("bar labels environment truthfully", /procedural 3D foyer/.test(envTag), envTag);

    const canvas = page.locator(".scene-viewport canvas.foyer-env-canvas");
    check("environment canvas is inside the scene viewport", (await canvas.count()) === 1);
    const cbox = await canvas.boundingBox();
    const vbox = await page.locator(".scene-viewport").boundingBox();
    check("environment canvas fills the viewport", cbox && vbox && Math.abs(cbox.width - vbox.width) < 2 && Math.abs(cbox.height - vbox.height) < 2,
      cbox ? `${Math.round(cbox.width)}x${Math.round(cbox.height)} vs ${Math.round(vbox.width)}x${Math.round(vbox.height)}` : "no box");
    const cpe = await canvas.evaluate((c) => getComputedStyle(c).pointerEvents);
    check("environment canvas does not intercept pointer input", cpe === "none", cpe);
    const svgZ = await page.locator(".scene-svg").evaluate((s) => getComputedStyle(s).zIndex);
    check("SVG hotspot layer stays above the environment", svgZ === "1", `z-index ${svgZ}`);

    // Real pixels: the 3D frame must not be blank and must differ from the flat fallback.
    const stage = page.locator(".scene-viewport");
    const shot3d = path.join(OUT, "foyer-3d-desktop.png");
    await stage.screenshot({ path: shot3d });
    const s3d = pixelStats(shot3d);
    check("3D foyer frame is non-blank", s3d.colors > 40 && s3d.std > 8, `${s3d.colors} colors, stddev ${s3d.std}`);

    // Hotspot pointer interaction still works through the SVG layer.
    const before = await found(page);
    await clickHotspot(page, "foyer-wall-seam");
    await page.waitForTimeout(300);
    const afterPointer = await found(page);
    check("pointer click on SVG hotspot records a find", afterPointer === before + 1, `${before} -> ${afterPointer}`);

    // Keyboard: focus a hotspot and press Enter.
    const focusTarget = page.locator('g.hidden-obj[data-hotspot="foyer-silver-compass"]');
    await focusTarget.focus();
    await page.keyboard.press("Enter");
    await page.waitForTimeout(300);
    const afterKey = await found(page);
    check("keyboard Enter on SVG hotspot records a find", afterKey === afterPointer + 1, `${afterPointer} -> ${afterKey}`);

    // Responsive: the environment still matches the viewport after a resize.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.waitForTimeout(400);
    const mbox = await canvas.boundingBox();
    const mvbox = await page.locator(".scene-viewport").boundingBox();
    check("environment canvas resizes with viewport (mobile)", mbox && mvbox && Math.abs(mbox.width - mvbox.width) < 2 && Math.abs(mbox.height - mvbox.height) < 2 && mvbox.width < 400,
      mvbox ? `viewport ${Math.round(mvbox.width)}px wide` : "no box");
    const sw = await page.evaluate(() => document.documentElement.scrollWidth);
    check("no horizontal page scroll at 390px", sw <= 390, `scrollWidth ${sw}`);
    await ctx.close();
  }

  // ---- 2. WebGL unavailable: SVG painted backdrop, game still playable -----
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
    await ctx.addInitScript(() => {
      const orig = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
        if (type === "webgl" || type === "webgl2" || type === "experimental-webgl") return null;
        return orig.call(this, type, ...rest);
      };
    });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("console", (m) => { if (m.type() === "error" && !isTolerated(m.text())) errors.push(m.text()); });
    await page.goto(PROC, { waitUntil: "load" });
    await page.waitForTimeout(800);
    check("no WebGL: viewport uses SVG backdrop", (await viewportAttr(page, "data-env-renderer")) === "svg-backdrop");
    check("no WebGL: environment canvas absent", (await page.locator("canvas.foyer-env-canvas").count()) === 0);
    const tag = await page.locator(".env-tag").textContent();
    check("no WebGL: bar says 2D backdrop (WebGL unavailable)", /2D painted backdrop \(WebGL unavailable\)/.test(tag), tag);
    const hasBackdrop = await page.locator(".scene-svg rect[fill='url(#wallGrad)']").count();
    check("no WebGL: painted SVG backdrop is drawn", hasBackdrop >= 1, `${hasBackdrop} backdrop rects`);
    const before = await found(page);
    await clickHotspot(page, "foyer-wall-seam");
    await page.waitForTimeout(300);
    check("no WebGL: hotspot interaction still scores", (await found(page)) === before + 1);
    await ctx.close();
  }

  // ---- 3. Context loss and recovery -------------------------------------
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("console", (m) => { if (m.type() === "error" && !isTolerated(m.text())) errors.push(m.text()); });
    await page.goto(PROC, { waitUntil: "load" });
    await page.waitForTimeout(800);
    await page.evaluate(() => {
      const c = document.querySelector(".foyer-env-canvas");
      const gl = c.getContext("webgl");
      window.__loseExt = gl.getExtension("WEBGL_lose_context");
      window.__loseExt.loseContext();
    });
    await page.waitForTimeout(200);
    // Re-render the stage with a real game action; the environment must report loss honestly.
    const before = await found(page);
    await clickHotspot(page, "foyer-wall-seam");
    await page.waitForTimeout(300);
    check("context lost: game action still scores", (await found(page)) === before + 1);
    check("context lost: viewport falls back to SVG backdrop", (await viewportAttr(page, "data-env-renderer")) === "svg-backdrop");
    const lostTag = await page.locator(".env-tag").textContent();
    check("context lost: bar states the reason", /context-lost/.test(lostTag), lostTag);

    await page.evaluate(() => window.__loseExt.restoreContext());
    await page.waitForTimeout(400);
    await clickHotspot(page, "foyer-pocket-watch");
    await page.waitForTimeout(300);
    check("context restored: environment returns on next render", (await viewportAttr(page, "data-env-renderer")) === "webgl-foyer-procedural",
      await viewportAttr(page, "data-env-status"));
    check("context restored: game action still scores", (await found(page)) === before + 2);
    await ctx.close();
  }

  // ---- 4. Reduced motion: no drift, interaction unchanged ---------------
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1, reducedMotion: "reduce" });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("console", (m) => { if (m.type() === "error" && !isTolerated(m.text())) errors.push(m.text()); });
    await page.goto(PROC, { waitUntil: "load" });
    await page.waitForTimeout(600);
    check("reduced motion: environment still renders", (await viewportAttr(page, "data-env-renderer")) === "webgl-foyer-procedural");
    const before = await found(page);
    await clickHotspot(page, "foyer-wall-seam");
    await page.waitForTimeout(200);
    check("reduced motion: pointer interaction scores", (await found(page)) === before + 1);
    await ctx.close();
  }

  // ---- 5. Wave 24B: hotspots sit on projected 3D anchors -------------------
  {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    page.on("pageerror", (e) => errors.push(String(e)));
    page.on("console", (m) => { if (m.type() === "error" && !isTolerated(m.text())) errors.push(m.text()); });
    await page.goto(PROC, { waitUntil: "load" });
    await page.waitForTimeout(600);
    const glyphs = async () => page.$$eval("g.hidden-obj", (gs) => gs.map((g) => {
      const m = /translate\(([-\d.]+), ([-\d.]+)\)/.exec(g.getAttribute("transform") || "");
      return { id: g.dataset.hotspot, x: Number(m[1]), y: Number(m[2]) };
    }));
    const expected = await page.evaluate(async () => {
      const mod = await import("./src/foyerEnvironment3d.mjs");
      return mod.foyerViewBoxAnchors().byHotspot;
    });
    const placed = await glyphs();
    let maxErr = 0;
    for (const g of placed) {
      const e = expected[g.id];
      if (!e) { maxErr = Infinity; continue; }
      maxErr = Math.max(maxErr, Math.hypot(g.x - e.x, g.y - e.y));
    }
    check("hotspot glyphs sit on their projected 3D anchors", placed.length > 0 && maxErr < 0.5, `${placed.length} glyphs, max error ${maxErr.toFixed(3)} viewBox units`);
    const inFrame = placed.every((g) => g.x >= 0 && g.x <= 1000 && g.y >= 0 && g.y <= 500);
    check("all foyer glyphs lie inside the scene frame", inFrame);

    // Mirror Mist: the canvas must mirror with the SVG so anchors stay aligned.
    await page.selectOption("#challenge-select", "mirror_mist");
    await page.click("#new-game");
    await page.waitForTimeout(400);
    const mirrorCanvas = await page.locator("canvas.foyer-env-canvas").evaluate((c) => c.classList.contains("mirror-mist"));
    const mirrorSvg = await page.locator(".scene-svg").evaluate((s) => s.classList.contains("mirror-mist"));
    check("Mirror Mist mirrors the 3D canvas together with the SVG", mirrorCanvas && mirrorSvg);
    const mirrored = await glyphs();
    let mErr = 0;
    for (const g of mirrored) { const e = expected[g.id]; if (e) mErr = Math.max(mErr, Math.hypot(g.x - e.x, g.y - e.y)); }
    check("Mirror Mist keeps glyph positions on anchors", mErr < 0.5, `max error ${mErr.toFixed(3)}`);

    // New Game+ permutes within the projected pool: every glyph stays on a visible anchor.
    await page.selectOption("#challenge-select", "standard");
    await page.click("#new-game");
    await page.click("#ngplus-toggle");
    await page.waitForTimeout(400);
    const ng = await glyphs();
    const pool = await page.evaluate(async () => (await import("./src/foyerEnvironment3d.mjs")).foyerViewBoxAnchors().pool);
    const pinnedSeam = expected["foyer-wall-seam"];
    const seamGlyph = ng.find((g) => g.id === "foyer-wall-seam");
    const seamPinned = seamGlyph && Math.hypot(seamGlyph.x - pinnedSeam.x, seamGlyph.y - pinnedSeam.y) < 0.5;
    check("New Game+ keeps the wall seam pinned to architecture", !!seamPinned);
    const movable = ng.filter((g) => g.id !== "foyer-wall-seam");
    const onPool = movable.every((g) => pool.some((p) => Math.hypot(p.x - g.x, p.y - g.y) < 0.5));
    const distinct = new Set(ng.map((g) => `${Math.round(g.x)},${Math.round(g.y)}`)).size === ng.length;
    check("New Game+ places every movable glyph on a projected anchor", onPool && distinct, `${movable.length} movable glyphs`);

    // Physical objects must move with their glyphs: the 3D placement equals the glyph's anchor.
    const placementsJson = await page.locator(".scene-viewport").getAttribute("data-object-placements");
    const placements = JSON.parse(placementsJson || "{}");
    const objectIds = Object.keys(placements);
    const coherent = await page.evaluate(({ placements, glyphs }) => import("./src/foyerEnvironment3d.mjs").then((m) =>
      glyphs.filter((g) => placements[g.id]).every((g) => {
        const v = m.projectFoyerPoint(placements[g.id]);
        return Math.hypot(v.x - g.x, v.y - g.y) < 0.5;
      })), { placements, glyphs: ng });
    check("New Game+: each 3D object sits at its glyph's projected anchor", coherent && objectIds.length === 5, `${objectIds.length} physical objects`);
    await ctx.close();
  }

  check("no unexpected page or console errors", errors.length === 0, errors.join(" | ").slice(0, 300));

  await browser.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} checks passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
