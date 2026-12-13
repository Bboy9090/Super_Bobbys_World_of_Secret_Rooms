#!/usr/bin/env node
// Browser qualification runner for the House of Hidden Doors export.
//
// - Serves the export on an ephemeral 127.0.0.1 port (no network access needed).
// - Runs every applicable browser suite in its own process.
// - Fails with an explicit PREREQUISITE message when Playwright or a browser is
//   missing. It never skips a suite and reports success.
// - Keeps the Chromium sandbox enabled: no --no-sandbox flag is passed anywhere.
//
// Environment:
//   CHROME_BIN   optional path to a Chromium/Chrome executable (passed to Playwright)
//   HHD_OUT      optional output directory for screenshots/logs (default: OS temp dir)
//   NODE_PATH    must make `playwright` resolvable if it is not installed locally
const { spawn } = require('node:child_process');
const http = require('node:http');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const OUT = process.env.HHD_OUT || path.join(os.tmpdir(), 'hhd-qualification');
const SUITES = [
  'vertical-slice',
  'foyer-environment',
  'foyer-glb',
  'renderer-truth',
  'transactional-scoring',
  'arcade-quarantine',
  'arcade-persistence',
  'diorama-accessibility',
  'mobile-zoom',
  'investigation-ui',
  'persistence-regression',
];
const MIME = { '.html': 'text/html', '.css': 'text/css', '.mjs': 'text/javascript', '.js': 'text/javascript', '.json': 'application/json', '.glb': 'model/gltf-binary', '.png': 'image/png', '.svg': 'image/svg+xml' };

function fail(msg, code = 2) {
  console.error(`\nPREREQUISITE / QUALIFICATION ERROR: ${msg}`);
  process.exit(code);
}

function checkPlaywright() {
  try {
    require.resolve('playwright');
    return require('playwright');
  } catch {
    fail('the `playwright` package is not resolvable. Install it or set NODE_PATH to a directory that contains it. No suite was run.');
  }
}

async function checkBrowser(pw) {
  const opts = process.env.CHROME_BIN ? { executablePath: process.env.CHROME_BIN } : {};
  let browser;
  try {
    browser = await pw.chromium.launch(opts);
  } catch (e) {
    fail(`Chromium could not be launched (${String(e.message || e).split('\n')[0]}). Set CHROME_BIN to an installed Chromium, or install the Playwright browser. No suite was run.`);
  }
  const version = browser.version();
  await browser.close();
  return version;
}

function serve() {
  const server = http.createServer((req, res) => {
    const urlPath = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const file = path.normalize(path.join(ROOT, urlPath === '/' ? 'index.html' : urlPath));
    if (!file.startsWith(ROOT) || !fs.existsSync(file) || fs.statSync(file).isDirectory()) {
      res.writeHead(404, { 'content-type': 'text/plain' });
      res.end('not found');
      return;
    }
    res.writeHead(200, { 'content-type': MIME[path.extname(file)] || 'application/octet-stream' });
    fs.createReadStream(file).pipe(res);
  });
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server)));
}

function runSuite(file, env) {
  return new Promise((resolve) => {
    let out = '';
    const child = spawn(process.execPath, [file], { env });
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    const timer = setTimeout(() => child.kill('SIGKILL'), 600000);
    child.on('close', (code) => { clearTimeout(timer); resolve({ status: code, log: out }); });
  });
}

(async () => {
  const pw = checkPlaywright();
  const version = await checkBrowser(pw);
  fs.mkdirSync(OUT, { recursive: true });
  const server = await serve();
  const { port } = server.address();
  const base = `http://127.0.0.1:${port}`;
  console.log(`browser: Chromium ${version} | sandbox: enabled (no --no-sandbox) | serving ${ROOT} at ${base}`);
  console.log(`output: ${OUT}\n`);

  const rows = [];
  for (const suite of SUITES) {
    const file = path.join(ROOT, 'e2e', `${suite}.e2e.cjs`);
    if (!fs.existsSync(file)) {
      rows.push({ suite, status: 'MISSING', detail: `e2e/${suite}.e2e.cjs not found` });
      continue;
    }
    const env = {
      ...process.env,
      HHD_URL: `${base}/index.html`,
      GAME_ROOT: ROOT,
      HHD_OUT: OUT,
    };
    // Async spawn: the runner's own static server must keep answering while a suite runs.
    const r = await runSuite(file, env);
    const log = r.log;
    fs.writeFileSync(path.join(OUT, `${suite}.log`), log);
    const summary = log.split('\n').filter((l) => /checks?( passed)?:? ?\d+\/\d+|checks? passed|browser checks passed/.test(l)).pop() || '(no summary line)';
    rows.push({ suite, status: r.status === 0 ? 'PASS' : `FAIL(${r.status === null ? 'timeout/signal' : 'exit ' + r.status})`, detail: summary.trim() });
  }
  server.close();

  console.log('suite                    status          summary');
  for (const row of rows) console.log(`${row.suite.padEnd(24)} ${row.status.padEnd(15)} ${row.detail}`);
  const failed = rows.filter((r) => r.status !== 'PASS');
  console.log(failed.length ? `\n${failed.length} suite(s) did not pass.` : `\nAll ${rows.length} browser suites passed.`);
  process.exit(failed.length ? 1 : 0);
})().catch((e) => fail(String(e && e.stack || e), 3));
