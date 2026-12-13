// Wave 25 runtime integration: the Blender-authored foyer GLB (assets/models/foyer_architecture.glb)
// loaded by Three.js (vendor/three, r160) into the playable foyer.
// Covers: loaded identity, pixel evidence, depth test, missing / corrupt / truncated / wrong-asset
// fallbacks, no-WebGL fallback, SVG mode, context loss and recovery, Mirror Mist, New Game+,
// mobile layout, reduced motion. Labels the active renderer in every check.
// Usage: HHD_URL=http://127.0.0.1:PORT/index.html GAME_ROOT=<export root> HHD_OUT=<dir> node e2e/foyer-glb.e2e.cjs
const { chromium } = require("playwright");
const { execFileSync } = require("child_process");
const fs = require("fs");
const path = require("path");
const os = require("os");
const crypto = require("crypto");

const BASE_URL = process.env.HHD_URL || "http://127.0.0.1:8765/index.html";
// The GLB scene is opt-in (?foyer=glb); the procedural foyer is the release baseline.
const URL = BASE_URL.replace(/\?.*$/, "") + "?foyer=glb";
const ROOT = process.env.GAME_ROOT || path.resolve(__dirname, "..");
const OUT = process.env.HHD_OUT || os.tmpdir();
const GLB_PATH = path.join(ROOT, "assets/models/foyer_architecture.glb");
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

const isTolerated = (msg) => /favicon/i.test(msg) || /Failed to load resource: the server responded with a status of 404/.test(msg) || /GL Driver Message/.test(msg);
const attr = (page, name) => page.locator(".scene-viewport").getAttribute(name);
const tag = (page) => page.locator(".env-tag").textContent();
const glbStats = async (page) => {
  const s = await attr(page, "data-glb-stats");
  return s ? JSON.parse(s) : null;
};
const waitRenderer = (page, want) =>
  page.waitForFunction((w) => {
    const v = document.querySelector(".scene-viewport");
    return v && v.dataset.envRenderer === w;
  }, want, { timeout: 25000 }).then(() => true, () => false);

async function freshPage(browser, opts = {}, route = null) {
  const ctx = await browser.newContext({ viewport: opts.viewport || { width: 1280, height: 800 }, deviceScaleFactor: 1, reducedMotion: opts.reducedMotion || "no-preference" });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error" && !isTolerated(m.text())) errors.push(m.text()); });
  if (opts.init) await page.addInitScript(opts.init);
  if (route) await page.route(route.pattern, route.handler);
  return { ctx, page, errors };
}

const DISCOVERY_IDS = ["foyer-pocket-watch", "foyer-wax-seal", "foyer-silver-compass", "foyer-velvet-glove", "foyer-oil-lantern"];
const DISCOVERY_FILES = {
  "foyer-pocket-watch": "assets/models/foyer_pocket_watch_blender.glb",
  "foyer-wax-seal": "assets/models/foyer_wax_seal_blender.glb",
  "foyer-silver-compass": "assets/models/foyer_silver_compass_blender.glb",
  "foyer-velvet-glove": "assets/models/foyer_monocle_blender.glb",
  "foyer-oil-lantern": "assets/models/foyer_lantern_blender.glb",
};
const sha256File = (rel) => crypto.createHash("sha256").update(fs.readFileSync(path.join(ROOT, rel))).digest("hex");
const hotspotShape = (page) => page.evaluate(() => [...document.querySelectorAll("g.hidden-obj.modelled-obj")].map((g) => ({
  id: g.dataset.hotspot,
  // The found check mark is feedback, not glyph art, so it is excluded from the shape.
  tags: [...g.children].filter((c) => !c.classList.contains("found-mark")).map((c) => c.tagName),
})));
const scoreOf = (page) => page.evaluate(() => Number(document.querySelector("#hud-score").textContent.replace(/[^0-9]/g, "")));
const translateOf = (g) => { const m = /translate\(([-\d.]+),\s*([-\d.]+)\)/.exec(g || ""); return m ? [Number(m[1]), Number(m[2])] : null; };

(async () => {
  const browser = await chromium.launch(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : {});
  const shot = (name) => path.join(OUT, name);

  // ---- 1. Blender GLB loads into the playable foyer -----------------------
  {
    const { ctx, page, errors } = await freshPage(browser);
    await page.goto(URL, { waitUntil: "load" });
    const ok = await waitRenderer(page, "three-glb-foyer");
    await page.waitForTimeout(600);
    check("GLB foyer: renderer is three-glb-foyer (Blender asset active)", ok, `envRenderer=${await attr(page, "data-env-renderer")}`);
    check("GLB foyer: env status is loaded", (await attr(page, "data-env-status")) === "loaded", await attr(page, "data-env-status"));
    const st = await glbStats(page);
    check("GLB foyer: identity 11 meshes", st && st.meshes === 11, `meshes=${st && st.meshes}`);
    check("GLB foyer: 7 embedded textures, all 512x512", st && st.textures.length === 7 && st.textures.every((t) => t.width === 512 && t.height === 512), st ? st.textures.map((t) => `${t.width}x${t.height}`).join(",") : "");
    check("GLB foyer: textures decoded as sRGB base colour", st && st.textures.every((t) => t.colorSpace === "srgb"));
    check("GLB foyer: grandfather clock GLB present (6 meshes, 2 textures)", st && st.clock && st.clock.meshes === 6 && st.clock.textures === 2, st ? JSON.stringify(st.clock) : "");
    const propIds = ["clock", "console", "chandelier", "coatRack", "portrait", "rug"];
    check("GLB foyer: all six Blender furnishings loaded with identity checks", st && st.props && propIds.every((k) => st.props[k]), st && st.props ? Object.keys(st.props).join(",") : "");
    const b = st && st.bounds;
    check("GLB foyer: node transforms place geometry in room bounds",
      b && Math.abs(b.min[0] + 4.2) < 0.06 && Math.abs(b.max[0] - 4.2) < 0.06 && Math.abs(b.min[1] + 0.1) < 0.06 && Math.abs(b.max[1] - 4.35) < 0.06 && Math.abs(b.min[2] + 5.3) < 0.06 && Math.abs(b.max[2] - 4.5) < 0.06,
      b ? `min ${b.min} max ${b.max}` : "no bounds");
    check("GLB foyer: triangles reported", st && st.triangles > 2000, `triangles=${st && st.triangles}`);
    check("GLB foyer: bar labels the Blender environment", /Blender GLB foyer/.test(await tag(page)), await tag(page));
    const canvas = page.locator("canvas.foyer-env-canvas");
    check("GLB foyer: WebGL canvas is mounted", (await canvas.count()) === 1);
    const depth = await canvas.evaluate((c) => {
      const gl = c.getContext("webgl2") || c.getContext("webgl");
      return gl ? gl.isEnabled(gl.DEPTH_TEST) : null;
    });
    check("GLB foyer: depth testing enabled on the live context", depth === true, `DEPTH_TEST=${depth}`);
    const placements = JSON.parse((await attr(page, "data-object-placements")) || "{}");
    check("GLB foyer: five physical objects placed", Object.keys(placements).length === 5, Object.keys(placements).join(","));
    const disc = (st && st.discoveries) || {};
    check("discoveries: all five Blender discovery models loaded", DISCOVERY_IDS.every((id) => disc[id] && disc[id].meshes > 0), Object.keys(disc).join(","));
    check("discoveries: served digests equal the files on disk", DISCOVERY_IDS.every((id) => disc[id] && disc[id].digest === sha256File(DISCOVERY_FILES[id])));
    check("discoveries: compass digest is the updated SHA-256", disc["foyer-silver-compass"] && disc["foyer-silver-compass"].digest === "e2812907d25d56b6e76b1e0cfc32c2042f43203de9dceb82f3526a7fa06102b0");
    const shapes = await hotspotShape(page);
    check("glyph suppression: five modelled hit regions, no floating glyph art",
      shapes.length === 5 && shapes.every((g) => g.tags.filter((t) => t === "circle").length === 1 && g.tags.every((t) => t === "circle" || t === "title")),
      JSON.stringify(shapes));
    const shotPath = shot("glb-foyer-desktop.png");
    await page.locator(".scene-viewport").screenshot({ path: shotPath });
    const px = pixelStats(shotPath);
    check("GLB foyer: rendered frame is textured (not blank or flat)", px.colors > 500 && px.std > 12, `colours=${px.colors} stddev=${px.std} ${px.w}x${px.h}`);
    check("GLB foyer: no unexpected page errors", errors.length === 0, errors.slice(0, 3).join(" | "));
    await ctx.close();
  }

  // ---- 1a. Default URL is the procedural release baseline ----------------------
  {
    const { page } = await freshPage(browser);
    await page.goto(BASE_URL, { waitUntil: "load" });
    const ok = await waitRenderer(page, "webgl-foyer-procedural");
    check("default URL: procedural release baseline is the foyer renderer", ok, await attr(page, "data-env-renderer"));
    check("default URL: bar says release baseline, not Blender", /release baseline/.test(await tag(page)) && !/Blender/.test(await tag(page)), await tag(page));
    await page.context().close();
  }
  // ---- 1b. Clock GLB: missing and wrong-bytes negative controls ---------------
  {
    const { page } = await freshPage(browser, {}, { pattern: "**/assets/models/foyer_clock_blender.glb", handler: (r) => r.fulfill({ status: 404, body: "not found" }) });
    await page.goto(URL, { waitUntil: "load" });
    const ok = await waitRenderer(page, "webgl-foyer-procedural");
    const failure = (await attr(page, "data-env-failure")) || "";
    check("missing clock GLB (404): falls back to procedural", ok && /load:/.test(failure), failure);
    await page.context().close();
  }
  {
    const other = fs.readFileSync(path.join(ROOT, "assets/models/foyer_grandfather_clock.glb"));
    const { page } = await freshPage(browser, {}, { pattern: "**/assets/models/foyer_clock_blender.glb", handler: (r) => r.fulfill({ status: 200, contentType: "model/gltf-binary", body: other }) });
    await page.goto(URL, { waitUntil: "load" });
    const ok = await waitRenderer(page, "webgl-foyer-procedural");
    const failure = (await attr(page, "data-env-failure")) || "";
    check("wrong clock bytes: digest rejects them (identity), falls back", ok && /identity: digest/.test(failure), failure);
    await page.context().close();
  }
  // ---- 2. Missing asset falls back honestly -----------------------------------
  {
    const { ctx, page, errors } = await freshPage(browser, {}, { pattern: "**/assets/models/foyer_architecture.glb", handler: (r) => r.fulfill({ status: 404, body: "not found" }) });
    await page.goto(URL, { waitUntil: "load" });
    const ok = await waitRenderer(page, "webgl-foyer-procedural");
    check("missing GLB (404): falls back to procedural renderer", ok, await attr(page, "data-env-renderer"));
    const failure = (await attr(page, "data-env-failure")) || "";
    check("missing GLB (404): failure is recorded", /load:/.test(failure), failure);
    check("missing GLB (404): bar says PROCEDURAL FALLBACK, not Blender", /PROCEDURAL FALLBACK/.test(await tag(page)) && !/Blender GLB foyer/.test(await tag(page)), await tag(page));
    check("missing GLB (404): no GLB stats claimed", (await attr(page, "data-glb-stats")) === null);
    check("missing GLB (404): no unexpected page errors beyond the 404 itself", errors.length === 0, errors.slice(0, 2).join(" | "));
    await ctx.close();
  }

  // ---- 3. Corrupt and truncated assets -----------------------------------------
  {
    const { ctx, page } = await freshPage(browser, {}, { pattern: "**/assets/models/foyer_architecture.glb", handler: (r) => r.fulfill({ status: 200, contentType: "model/gltf-binary", body: Buffer.from("this is not a glb file at all") }) });
    await page.goto(URL, { waitUntil: "load" });
    const ok = await waitRenderer(page, "webgl-foyer-procedural");
    check("corrupt GLB (bad magic): falls back to procedural", ok, `failure=${await attr(page, "data-env-failure")}`);
    await ctx.close();
  }
  {
    const real = fs.readFileSync(GLB_PATH);
    const { ctx, page } = await freshPage(browser, {}, { pattern: "**/assets/models/foyer_architecture.glb", handler: (r) => r.fulfill({ status: 200, contentType: "model/gltf-binary", body: real.subarray(0, Math.floor(real.length / 2)) }) });
    await page.goto(URL, { waitUntil: "load" });
    const ok = await waitRenderer(page, "webgl-foyer-procedural");
    check("truncated GLB (half the file): falls back to procedural", ok, `failure=${await attr(page, "data-env-failure")}`);
    await ctx.close();
  }
  {
    const other = fs.readFileSync(path.join(ROOT, "assets/models/foyer_grandfather_clock.glb"));
    const { ctx, page } = await freshPage(browser, {}, { pattern: "**/assets/models/foyer_architecture.glb", handler: (r) => r.fulfill({ status: 200, contentType: "model/gltf-binary", body: other }) });
    await page.goto(URL, { waitUntil: "load" });
    const ok = await waitRenderer(page, "webgl-foyer-procedural");
    const failure = (await attr(page, "data-env-failure")) || "";
    check("wrong valid GLB (clock, not the foyer): identity check rejects it", ok && /identity/.test(failure), failure);
    await ctx.close();
  }

  // ---- 4. No WebGL and explicit modes -----------------------------------------
  {
    const noGl = () => {
      const orig = HTMLCanvasElement.prototype.getContext;
      HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
        if (type === "webgl" || type === "webgl2" || type === "experimental-webgl") return null;
        return orig.call(this, type, ...rest);
      };
    };
    const { ctx, page } = await freshPage(browser, { init: noGl });
    await page.goto(URL, { waitUntil: "load" });
    await page.waitForTimeout(1200);
    check("no WebGL (all contexts): viewport uses SVG backdrop", (await attr(page, "data-env-renderer")) === "svg-backdrop", await attr(page, "data-env-renderer"));
    check("no WebGL: no environment canvas", (await page.locator("canvas.foyer-env-canvas").count()) === 0);
    check("no WebGL: bar says WebGL unavailable", /WebGL unavailable/.test(await tag(page)), await tag(page));
    const backdrop = await page.locator(".scene-svg rect, .scene-svg image, .scene-svg path").count();
    check("no WebGL: SVG painted backdrop is drawn", backdrop >= 1, `${backdrop} elements`);
    await ctx.close();
  }
  {
    const { ctx, page } = await freshPage(browser);
    await page.goto(URL.replace(/\?.*$/, "") + "?foyer=svg", { waitUntil: "load" });
    await page.waitForTimeout(800);
    check("?foyer=svg: no 3D environment", (await attr(page, "data-env-renderer")) === "svg-backdrop");
    check("?foyer=svg: bar says svg mode", /svg mode/.test(await tag(page)), await tag(page));
    await ctx.close();
  }
  {
    const { ctx, page } = await freshPage(browser);
    await page.goto(URL.replace(/\?.*$/, "") + "?foyer=procedural", { waitUntil: "load" });
    const ok = await waitRenderer(page, "webgl-foyer-procedural");
    check("?foyer=procedural: original procedural renderer runs", ok && !/Blender/.test(await tag(page)), await tag(page));
    await ctx.close();
  }

  // ---- 5. Context loss and recovery on the GLB canvas ---------------------------
  {
    const { ctx, page, errors } = await freshPage(browser);
    await page.goto(URL, { waitUntil: "load" });
    await waitRenderer(page, "three-glb-foyer");
    await page.waitForTimeout(400);
    await page.evaluate(() => {
      const c = document.querySelector("canvas.foyer-env-canvas");
      const gl = c.getContext("webgl2") || c.getContext("webgl");
      window.__loseExt = gl.getExtension("WEBGL_lose_context");
      window.__loseExt.loseContext();
    });
    await page.waitForFunction(() => document.querySelector(".scene-viewport")?.dataset.envStatus === "context-lost", null, { timeout: 5000 }).catch(() => {});
    check("GLB context loss: status reports context-lost", (await attr(page, "data-env-status")) === "context-lost", await attr(page, "data-env-status"));
    await page.evaluate(() => window.__loseExt.restoreContext());
    await page.waitForFunction(() => document.querySelector(".scene-viewport")?.dataset.envStatus === "restored", null, { timeout: 5000 }).catch(() => {});
    await page.waitForTimeout(700);
    check("GLB context restore: status reports restored", (await attr(page, "data-env-status")) === "restored", await attr(page, "data-env-status"));
    const st = await glbStats(page);
    check("GLB context restore: geometry drawn after restore", st && st.lost === false && st.drawCallsLastFrame > 0, `drawCalls=${st && st.drawCallsLastFrame}`);
    const shotPath = shot("glb-after-context-restore.png");
    await page.locator(".scene-viewport").screenshot({ path: shotPath });
    const px = pixelStats(shotPath);
    check("GLB context restore: frame is textured after restore", px.colors > 500 && px.std > 12, `colours=${px.colors} stddev=${px.std}`);
    check("GLB context restore: no page errors", errors.length === 0, errors.slice(0, 2).join(" | "));
    await ctx.close();
  }

  // ---- 6. Mirror Mist, New Game+, mobile, reduced motion -----------------------
  {
    const { ctx, page, errors } = await freshPage(browser);
    await page.goto(URL, { waitUntil: "load" });
    await waitRenderer(page, "three-glb-foyer");
    await page.selectOption("#challenge-select", "mirror_mist");
    await page.waitForTimeout(500);
    const mirrorCanvas = await page.locator("canvas.foyer-env-canvas").evaluate((c) => c.classList.contains("mirror-mist"));
    const mirrorSvg = await page.locator(".scene-svg").evaluate((s) => s.classList.contains("mirror-mist"));
    check("Mirror Mist: GLB canvas mirrors together with the SVG", mirrorCanvas && mirrorSvg);
    check("Mirror Mist: renderer still three-glb-foyer", (await attr(page, "data-env-renderer")) === "three-glb-foyer");
    await page.selectOption("#challenge-select", "standard").catch(() => {});
    await page.waitForTimeout(300);
    const before = JSON.parse((await attr(page, "data-object-placements")) || "{}");
    await page.click("#ngplus-toggle");
    await page.waitForTimeout(500);
    const after = JSON.parse((await attr(page, "data-object-placements")) || "{}");
    const movedCount = Object.keys(after).filter((k) => !before[k] || before[k][0] !== after[k][0] || before[k][2] !== after[k][2]).length;
    check("New Game+: physical object placements update together", Object.keys(after).length === 5 && movedCount > 0, `moved ${movedCount}/5`);
    check("New Game+: GLB environment stays active", (await attr(page, "data-env-renderer")) === "three-glb-foyer");
    check("New Game+: no page errors", errors.length === 0, errors.slice(0, 2).join(" | "));
    await ctx.close();
  }
  // ---- 1c. Physical discoveries: interaction, found state, duplicates, fallbacks --------------
  {
    const { ctx, page, errors } = await freshPage(browser);
    await page.goto(URL, { waitUntil: "load" });
    await waitRenderer(page, "three-glb-foyer");
    await page.waitForTimeout(600);
    const score0 = await scoreOf(page);
    await page.locator('g.hidden-obj[data-hotspot="foyer-pocket-watch"]').click();
    await page.waitForTimeout(600);
    const afterFind = await glbStats(page);
    const watchClass = await page.locator('g.hidden-obj[data-hotspot="foyer-pocket-watch"]').getAttribute("class");
    check("discovery click: pocket watch is marked found in the SVG", /found-obj/.test(watchClass || ""), watchClass);
    check("discovery found state: the 3D pocket watch is highlighted (found id reaches the model)", afterFind && afterFind.foundIds.includes("foyer-pocket-watch"), JSON.stringify(afterFind && afterFind.foundIds));
    const score1 = await scoreOf(page);
    check("discovery scoring: finding the watch increases the score", score1 > score0, `${score0} -> ${score1}`);
    await page.locator('g.hidden-obj[data-hotspot="foyer-pocket-watch"]').click({ force: true }).catch(() => {});
    await page.waitForTimeout(400);
    const score2 = await scoreOf(page);
    check("discovery duplicate prevention: re-clicking a found watch does not score again", score2 === score1, `${score1} -> ${score2}`);
    check("discovery: found state is the only highlight change (no other 3D ids)", afterFind && afterFind.foundIds.length === 1, JSON.stringify(afterFind && afterFind.foundIds));
    check("discoveries interaction: no page errors", errors.length === 0, errors.slice(0, 2).join(" | "));
    await ctx.close();
  }
  {
    // Missing compass model: the whole GLB foyer falls back, and the glyphs come back so the object stays visible.
    const { ctx, page } = await freshPage(browser, {}, { pattern: "**/assets/models/foyer_silver_compass_blender.glb", handler: (r) => r.fulfill({ status: 404, body: "not found" }) });
    await page.goto(URL, { waitUntil: "load" });
    const ok = await waitRenderer(page, "webgl-foyer-procedural");
    const failure = await attr(page, "data-env-failure");
    check("missing discovery model (404): falls back to procedural, not a silent gap", ok && /load:/.test(failure || ""), failure);
    const shapes = await hotspotShape(page);
    check("missing discovery model: no modelled hit regions claimed; glyphs restored", shapes.length === 0, `modelled=${shapes.length}`);
    await ctx.close();
  }
  {
    // Wrong bytes at the compass path: the digest check rejects the file.
    const other = fs.readFileSync(path.join(ROOT, "assets/models/foyer_grandfather_clock.glb"));
    const { ctx, page } = await freshPage(browser, {}, { pattern: "**/assets/models/foyer_silver_compass_blender.glb", handler: (r) => r.fulfill({ status: 200, contentType: "model/gltf-binary", body: other }) });
    await page.goto(URL, { waitUntil: "load" });
    const ok = await waitRenderer(page, "webgl-foyer-procedural");
    const failure = await attr(page, "data-env-failure");
    check("wrong compass bytes: digest rejects them and the foyer falls back", ok && /identity: digest/.test(failure || ""), failure);
    await ctx.close();
  }
  {
    // New Game+ surface rule in the running page: the monocle never sits on a floor anchor.
    const { ctx, page, errors } = await freshPage(browser);
    await page.goto(URL, { waitUntil: "load" });
    await waitRenderer(page, "three-glb-foyer");
    await page.waitForTimeout(600);
    await page.click("#ngplus-toggle");
    await page.waitForTimeout(500);
    const floorPoints = await page.evaluate(async () => {
      const env = await import("/src/foyerEnvironment3d.mjs");
      return ["rug-center", "rug-corner"].map((n) => env.projectFoyerPoint(env.FOYER_ANCHORS[n]));
    });
    const placements = JSON.parse((await attr(page, "data-object-placements")) || "{}");
    const monocleView = await page.evaluate(() => {
      const g = document.querySelector('g.hidden-obj[data-hotspot="foyer-velvet-glove"]');
      return g ? g.getAttribute("transform") : null;
    });
    const t = translateOf(monocleView);
    const onFloor = t && floorPoints.some((p) => Math.abs(p.x - t[0]) < 1 && Math.abs(p.y - t[1]) < 1);
    check("New Game+ surface rule: the monocle is not placed on a floor anchor", t !== null && !onFloor, `monocle at ${t} floor=${JSON.stringify(floorPoints.map((p) => [Math.round(p.x), Math.round(p.y)]))}`);
    check("New Game+ discoveries: five physical placements still present", Object.keys(placements).length === 5, Object.keys(placements).join(","));
    check("New Game+ discoveries: no page errors", errors.length === 0, errors.slice(0, 2).join(" | "));
    await ctx.close();
  }
  {
    const { ctx, page } = await freshPage(browser, { viewport: { width: 390, height: 844 } });
    await page.goto(URL, { waitUntil: "load" });
    await waitRenderer(page, "three-glb-foyer");
    await page.waitForTimeout(600);
    const box = await page.locator("canvas.foyer-env-canvas").boundingBox();
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    check("mobile 390px: GLB canvas fits the phone width", box && box.width <= 390 - 2 * 8 + 0.5, `canvas ${box && Math.round(box.width)}px`);
    check("mobile 390px: no horizontal page scroll", overflow <= 0, `overflow ${overflow}px`);
    const shotPath = shot("glb-foyer-mobile.png");
    await page.locator(".scene-viewport").screenshot({ path: shotPath });
    await ctx.close();
  }
  {
    const { ctx, page } = await freshPage(browser, { reducedMotion: "reduce" });
    await page.goto(URL, { waitUntil: "load" });
    const ok = await waitRenderer(page, "three-glb-foyer");
    check("reduced motion: GLB environment still renders", ok);
    await ctx.close();
  }

  await browser.close();
  const passed = results.filter((r) => r.ok).length;
  console.log(`\n${passed}/${results.length} foyer-glb checks passed`);
  process.exit(passed === results.length ? 0 : 1);
})().catch((e) => { console.error("foyer-glb suite crashed:", e); process.exit(2); });
