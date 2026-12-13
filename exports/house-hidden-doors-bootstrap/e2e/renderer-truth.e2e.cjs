// Wave 24D: renderer and asset-failure truth matrix for the relic preview caption.
// Each case serves the foyer GLB in a specific state (via Playwright routing) and
// checks what the caption claims. A caption must never say "loaded" for fallback.
// Usage: HHD_URL=http://127.0.0.1:8765/index.html CHROME_BIN=... node e2e/renderer-truth.e2e.cjs
const { chromium } = require("playwright");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const os = require("os");

const URL = process.env.HHD_URL || "http://127.0.0.1:8765/index.html";
const ROOT = path.resolve(__dirname, "..");
const GLB_PATH = path.join(ROOT, "assets/models/foyer_grandfather_clock.glb");
const GLB_ROUTE = "**/assets/models/foyer_grandfather_clock.glb";
const results = [];
const check = (name, ok, detail = "") => {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
};
const isTolerated = (msg) => /favicon/i.test(msg) || /Failed to load resource: the server responded with a status of 404/.test(msg);

// ---- GLB variant builders (derived from the real asset) -------------------
const real = fs.readFileSync(GLB_PATH);
const realSha = crypto.createHash("sha256").update(real).digest("hex");

function splitGlb(buf) {
  const jsonLen = buf.readUInt32LE(12);
  const json = JSON.parse(buf.subarray(20, 20 + jsonLen).toString("utf8"));
  const binOff = 20 + jsonLen;
  const binLen = buf.readUInt32LE(binOff);
  const bin = buf.subarray(binOff + 8, binOff + 8 + binLen);
  return { json, bin };
}
function buildGlb(json, bin) {
  let jsonBytes = Buffer.from(JSON.stringify(json), "utf8");
  while (jsonBytes.length % 4) jsonBytes = Buffer.concat([jsonBytes, Buffer.from(" ")]);
  let binPad = Buffer.from(bin);
  while (binPad.length % 4) binPad = Buffer.concat([binPad, Buffer.from([0])]);
  const total = 12 + 8 + jsonBytes.length + 8 + binPad.length;
  const out = Buffer.alloc(total);
  out.writeUInt32LE(0x46546c67, 0);
  out.writeUInt32LE(2, 4);
  out.writeUInt32LE(total, 8);
  out.writeUInt32LE(jsonBytes.length, 12);
  out.writeUInt32LE(0x4e4f534a, 16);
  jsonBytes.copy(out, 20);
  const binOff = 20 + jsonBytes.length;
  out.writeUInt32LE(binPad.length, binOff);
  out.writeUInt32LE(0x004e4942, binOff + 4);
  binPad.copy(out, binOff + 8);
  return out;
}
const { json: realJson, bin: realBin } = splitGlb(real);

const variants = {
  invalidMagic: (() => { const b = Buffer.from(real); b.writeUInt32LE(0x12345678, 0); return b; })(),
  invalidVersion: (() => { const b = Buffer.from(real); b.writeUInt32LE(1, 4); return b; })(),
  truncated: real.subarray(0, Math.floor(real.length / 2)),
  invalidAccessor: (() => {
    const j = JSON.parse(JSON.stringify(realJson));
    const acc = j.accessors[j.meshes[0].primitives[0].attributes.POSITION];
    acc.count = acc.count * 1000; // reads past the BIN chunk
    return buildGlb(j, realBin);
  })(),
  outOfBoundsIndex: (() => {
    const j = JSON.parse(JSON.stringify(realJson));
    const idxAcc = j.accessors[j.meshes[0].primitives[0].indices];
    idxAcc.byteOffset = (idxAcc.byteOffset || 0) + 4;
    idxAcc.count = (realBin.length / 2) + 64; // index buffer extends past its bufferView
    return buildGlb(j, realBin);
  })(),
};

const caption = (page) => page.locator("#diorama-sub").textContent();

async function withPage(browser, setup, fn) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => { if (m.type() === "error" && !isTolerated(m.text())) errors.push(m.text()); });
  if (setup) await setup(ctx, page);
  return { ctx, page, errors, run: async () => { try { await fn(page, errors); } finally { await ctx.close(); } } };
}

(async () => {
  const browser = await chromium.launch(process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : {});
  console.log("browser:", browser.version(), "| sandbox: enabled (no --no-sandbox)");
  console.log("real foyer GLB sha256:", realSha, "bytes:", real.length);

  // 1. Valid GLB: loaded caption, and the game still works.
  {
    const { run } = await withPage(browser, async (ctx) => {
      await ctx.route(GLB_ROUTE, (r) => r.fulfill({ status: 200, contentType: "model/gltf-binary", body: real }));
    }, async (page, errors) => {
      await page.goto(URL, { waitUntil: "load" });
      await page.waitForFunction(() => document.querySelector("#diorama-sub")?.textContent.includes("loaded"), null, { timeout: 5000 }).catch(() => {});
      const c = await caption(page);
      check("valid GLB: caption says loaded", c === "Sculpted GLB loaded", c);
      check("valid GLB: no page errors", errors.length === 0, errors.join(" | ").slice(0, 200));
    });
    await run();
  }

  // 2. Loading state: a slow response must show loading, not loaded.
  {
    const { run } = await withPage(browser, async (ctx) => {
      await ctx.route(GLB_ROUTE, async (r) => { await new Promise((res) => setTimeout(res, 2500)); await r.fulfill({ status: 200, contentType: "model/gltf-binary", body: real }); });
    }, async (page) => {
      await page.goto(URL, { waitUntil: "domcontentloaded" });
      await page.waitForTimeout(400);
      const c = await caption(page);
      check("loading: caption says loading, not loaded", /loading/.test(c) && !/loaded$/.test(c), c);
    });
    await run();
  }

  // 3-7. Failure matrix: each case must show the fallback caption and never "loaded".
  const failureCases = [
    { name: "missing model (404)", respond: (r) => r.fulfill({ status: 404, body: "not found" }), expect: /failed to load \(HTTP 404\)/ },
    { name: "HTTP server error (500)", respond: (r) => r.fulfill({ status: 500, body: "boom" }), expect: /failed to load \(HTTP 500\)/ },
    { name: "invalid GLB magic", respond: (r) => r.fulfill({ status: 200, body: variants.invalidMagic }), expect: /parse error: Invalid GLB magic/ },
    { name: "invalid GLB version", respond: (r) => r.fulfill({ status: 200, body: variants.invalidVersion }), expect: /parse error: Unsupported GLB version/ },
    { name: "truncated data", respond: (r) => r.fulfill({ status: 200, body: variants.truncated }), expect: /parse error: Invalid GLB length header/ },
    { name: "invalid accessor (count past BIN)", respond: (r) => r.fulfill({ status: 200, body: variants.invalidAccessor }), expect: /parse error: GLB accessor out of BIN buffer bounds/ },
    { name: "out-of-bounds index buffer", respond: (r) => r.fulfill({ status: 200, body: variants.outOfBoundsIndex }), expect: /parse error: GLB accessor out of BIN buffer bounds/ },
  ];
  for (const fc of failureCases) {
    const { run } = await withPage(browser, async (ctx) => {
      await ctx.route(GLB_ROUTE, (r) => fc.respond(r));
    }, async (page) => {
      await page.goto(URL, { waitUntil: "load" });
      await page.waitForFunction(() => /failed to load/.test(document.querySelector("#diorama-sub")?.textContent || ""), null, { timeout: 5000 }).catch(() => {});
      const c = await caption(page);
      check(`${fc.name}: caption reports failure + fallback`, fc.expect.test(c) && /showing fallback box/.test(c) && !/Sculpted GLB loaded/.test(c), c);
    });
    await run();
  }

  // 8. Unavailable WebGL: relic preview says so; the 2D game keeps working.
  {
    const { run } = await withPage(browser, async (ctx, page) => {
      await ctx.addInitScript(() => {
        const orig = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (t, ...r) {
          return (t === "webgl" || t === "experimental-webgl") ? null : orig.call(this, t, ...r);
        };
      });
      await ctx.route(GLB_ROUTE, (r) => r.fulfill({ status: 200, contentType: "model/gltf-binary", body: real }));
    }, async (page, errors) => {
      await page.goto(URL, { waitUntil: "load" });
      await page.waitForTimeout(500);
      const c = await caption(page);
      check("renderer unavailable: caption says WebGL is unavailable", /WebGL not available/.test(c), c);
      check("renderer unavailable: 2D scene still renders", (await page.locator(".scene-viewport").count()) === 1);
      check("renderer unavailable: no page errors", errors.length === 0, errors.join(" | ").slice(0, 200));
    });
    await run();
  }

  // 9. Context loss on the relic canvas: caption must stop claiming a loaded model.
  {
    const { run } = await withPage(browser, async (ctx) => {
      await ctx.route(GLB_ROUTE, (r) => r.fulfill({ status: 200, contentType: "model/gltf-binary", body: real }));
    }, async (page) => {
      await page.goto(URL, { waitUntil: "load" });
      await page.waitForFunction(() => document.querySelector("#diorama-sub")?.textContent.includes("loaded"), null, { timeout: 5000 }).catch(() => {});
      // Keep the extension handle: a lost context returns null from getExtension().
      await page.evaluate(() => {
        const c = document.querySelector("#room-diorama-3d");
        const ext = c.getContext("webgl").getExtension("WEBGL_lose_context");
        window.__loseExt = ext;
        ext.loseContext();
      });
      await page.waitForTimeout(300);
      // The caption updates on the loss event; a re-render also re-reads renderer state.
      const c = await caption(page);
      check("relic context lost: caption no longer says loaded", !/Sculpted GLB loaded/.test(c) && /Renderer context lost/.test(c), c);

      // Restore: the program and the loaded GLB are rebuilt, so the caption returns to loaded.
      await page.evaluate(() => { window.__loseExt.restoreContext(); });
      await page.waitForTimeout(400);
      const restored = await caption(page);
      check("relic context restored: GLB re-uploaded, caption says loaded again", restored === "Sculpted GLB loaded", restored);
      const drew = await page.evaluate(() => {
        const gl = document.querySelector("#room-diorama-3d").getContext("webgl");
        return !gl.isContextLost();
      });
      check("relic context restored: context is live", drew);
    });
    await run();
  }

  // Asset identity record.
  console.log(`asset identity: foyer GLB sha256 ${realSha}`);
  for (const [k, v] of Object.entries(variants)) {
    console.log(`variant ${k}: sha256 ${crypto.createHash("sha256").update(v).digest("hex")} bytes ${v.length}`);
  }

  await browser.close();
  const failed = results.filter((r) => !r.ok).length;
  console.log(`\n${results.length - failed}/${results.length} renderer-truth checks passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
