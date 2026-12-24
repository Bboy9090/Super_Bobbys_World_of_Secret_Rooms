// Still-render check: 1080p and 4K stills must succeed; 8K must either succeed or be refused with an
// explicit GPU-limit reason (never a silent blank). Negative cases: invalid size, oversize, and the
// canvas returning to its screen size after a still.
// Usage: HHD_URL=http://127.0.0.1:8766/index.html node e2e/still-render.e2e.cjs
const { chromium } = require("playwright");

const URL = process.env.HHD_URL || "http://127.0.0.1:8766/index.html";
let failed = 0, total = 0;
const check = (name, ok, detail = "") => {
  total += 1;
  if (!ok) failed += 1;
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? "  — " + detail : ""}`);
};

(async () => {
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  await page.goto(URL);

  const r = await page.evaluate(async () => {
    const m = await import("./src/foyerEnvironment3d.mjs");
    const c = document.createElement("canvas");
    c.style.width = "1000px";
    c.style.height = "500px";
    document.body.append(c);
    const env = m.createFoyerEnvironment(c, {});
    if (!env) return { noWebgl: true };
    env.render();
    const before = [c.width, c.height];
    const out = {
      shadows: env.stats().shadows,
      hd: env.renderStill(1920, 1080),
      uhd: env.renderStill(3840, 2160),
      eight: env.renderStill(7680, 4320),
      zero: env.renderStill(0, 0),
      huge: env.renderStill(100000, 100000),
      before,
      after: [c.width, c.height],
    };
    for (const k of ["hd", "uhd", "eight"]) {
      const v = out[k];
      out[k] = { ok: v.ok, reason: v.reason, width: v.width, height: v.height, limits: v.limits, png: v.dataUrl ? v.dataUrl.slice(0, 22) : null, bytes: v.dataUrl ? v.dataUrl.length : 0 };
    }
    for (const k of ["zero", "huge"]) out[k] = { ok: out[k].ok, reason: out[k].reason };
    return out;
  });

  if (r.noWebgl) {
    console.log("SKIP  WebGL unavailable in this browser");
    await browser.close();
    process.exit(0);
  }

  check("shadows are on for the foyer", r.shadows === true);
  check("1920x1080 still renders with shadows", r.hd.ok && r.hd.width === 1920 && r.hd.height === 1080 && r.hd.png === "data:image/png;base64,", JSON.stringify({ ok: r.hd.ok, reason: r.hd.reason }));
  check("3840x2160 (4K) still renders", r.uhd.ok && r.uhd.width === 3840 && r.uhd.height === 2160, JSON.stringify({ ok: r.uhd.ok, reason: r.uhd.reason }));
  // The GPU's own limits decide whether 8K is expected. If they allow 8K, a refusal is a failure,
  // so a silent GPU fault can no longer pass as an explicit refusal.
  const limitAllows8k = r.eight.limits && r.eight.limits.maxViewport[0] >= 7680 && r.eight.limits.maxViewport[1] >= 4320 && r.eight.limits.maxRenderbuffer >= 7680;
  if (limitAllows8k) {
    check("7680x4320 (8K) still renders where the GPU limit allows it", r.eight.ok === true && r.eight.width === 7680 && r.eight.height === 4320 && r.eight.bytes > 100000, `reason=${r.eight.reason}`);
  } else {
    check("8K refused with exceeds-gpu-limit where the GPU limit is below 8K", r.eight.ok === false && r.eight.reason === "exceeds-gpu-limit", `reason=${r.eight.reason}`);
  }
  check("invalid size is refused (negative)", r.zero.ok === false && r.zero.reason === "invalid-size");
  check("oversize request is refused by GPU limits (negative)", r.huge.ok === false && r.huge.reason === "exceeds-gpu-limit");
  check("canvas returns to its screen size after a still", r.after[0] === r.before[0] && r.after[1] === r.before[1], `${r.before} -> ${r.after}`);
  check("no page errors", errors.length === 0, errors.join(" | "));

  await browser.close();
  console.log(`\n${total - failed}/${total} still-render checks passed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
