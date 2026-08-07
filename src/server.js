'use strict';

/**
 * Local web UI for EAA Scanner.
 *
 * SECURITY MODEL: this server binds to 127.0.0.1 ONLY. That means it is
 * reachable exclusively from this machine — not from other computers on the
 * same network and not from the internet. There is no login because there is
 * no remote access to protect against. Do not change the bind address to
 * 0.0.0.0 or a LAN IP without adding authentication first.
 */

const http = require('http');
const fs = require('fs');
const path = require('path');
const { exec } = require('child_process');

const { scanStore, launchBrowser, domainOf } = require('./scanner');
const { generateReport } = require('./report');
const { CHECKPOINTS } = require('./checkpoints');
const { readStores, resolveStoresFile, SUMMARY_HEADER, loadDoneDomains, appendSummaryRow, csvCell } = require('./batch');

const ROOT = path.resolve(__dirname, '..');
const OUT_DIR = path.join(ROOT, 'out');
const PUBLIC_DIR = path.join(ROOT, 'public');
const HOST = '127.0.0.1';
// Overridable because 4321 is a popular dev-server port — if something else on
// this machine already owns it, start with:  PORT=4330 node src/server.js
const PORT = Number(process.env.PORT) || 4321;

// config.json is gitignored; a fresh clone only has config.example.json.
function loadConfig() {
  for (const name of ['config.json', 'config.example.json']) {
    try {
      return JSON.parse(fs.readFileSync(path.join(ROOT, name), 'utf8'));
    } catch {
      /* try the next candidate */
    }
  }
  return { brandName: 'EU Access Audit', accentColor: '#2563eb' };
}

function normaliseUrl(raw) {
  let u = (raw || '').trim();
  if (!u) return null;
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  try {
    return new URL(u).href;
  } catch {
    return null;
  }
}

// ---------------- Job manager (single-flight) ----------------
const jobs = new Map();
let activeJob = null;
let jobSeq = 0;

function newJob(type) {
  const id = `job-${Date.now()}-${++jobSeq}`;
  const job = { id, type, status: 'running', log: [], result: null, startedAt: Date.now() };
  jobs.set(id, job);
  // keep memory bounded
  if (jobs.size > 50) {
    const oldest = [...jobs.keys()][0];
    jobs.delete(oldest);
  }
  return job;
}

function logTo(job) {
  return (msg) => {
    for (const line of String(msg).split('\n')) job.log.push(line);
  };
}

async function runSingleScan(job, { url, brand, lighthouse }) {
  const config = loadConfig();
  const log = logTo(job);
  log(`Scanning ${brand}  (${url})`);
  log(`Lighthouse: ${lighthouse ? 'on' : 'off'}`);
  const browser = await launchBrowser();
  try {
    const result = await scanStore({ browser, url, brand, outDir: OUT_DIR, lighthouse, log });
    if (result.error) {
      job.status = 'error';
      job.result = { error: `Could not scan ${result.domain}: ${result.reason}` };
      log(`✖ ${job.result.error}`);
      return;
    }
    const { summary } = await generateReport({ browser, result, config });
    log(`✔ Done. Score ${summary.score}/100 · ${summary.autoDetectedIssues} issues`);
    job.result = {
      domain: result.domain,
      brand: result.brand,
      score: summary.score,
      issues: summary.autoDetectedIssues,
      failing: summary.failingCategories,
      review: summary.reviewCategories,
      lighthouse: result.lighthouseScore,
      statement: result.statement && result.statement.found,
      pdf: `/out/${result.domain}/${result.domain}.pdf`,
      json: `/out/${result.domain}/findings.json`,
    };
    job.status = 'done';
  } catch (err) {
    job.status = 'error';
    job.result = { error: err.message };
    log(`✖ ${err.message}`);
  } finally {
    await browser.close().catch(() => {});
  }
}

async function runBatchFromCsv(job, { fast }) {
  const config = loadConfig();
  const log = logTo(job);
  const storesFile = resolveStoresFile(ROOT);
  if (!storesFile) {
    job.status = 'error';
    job.result = { error: `No stores.csv found in ${ROOT}. Add lines like:  https://store.com,Brand Name` };
    log(`✖ ${job.result.error}`);
    return;
  }
  if (path.basename(storesFile) === 'stores.example.csv') {
    log('No stores.csv yet — using the example list. Copy stores.example.csv to stores.csv and edit it.');
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  const summaryPath = path.join(OUT_DIR, 'summary.csv');
  if (!fs.existsSync(summaryPath)) {
    fs.writeFileSync(summaryPath, SUMMARY_HEADER.map(csvCell).join(',') + '\n');
  }

  const stores = readStores(storesFile);
  const done = loadDoneDomains(summaryPath);
  log(`Batch: ${stores.length} store(s) in stores.csv, ${done.size} already done. Lighthouse: ${fast ? 'off' : 'on'}`);

  const browser = await launchBrowser();
  let processed = 0;
  try {
    for (const store of stores) {
      const domain = domainOf(store.url);
      if (done.has(domain)) {
        log(`• skip ${domain} (already done)`);
        continue;
      }
      log(`▶ ${store.brand} — ${store.url}`);
      let result;
      try {
        result = await scanStore({ browser, url: store.url, brand: store.brand, outDir: OUT_DIR, lighthouse: !fast, log });
      } catch (e) {
        result = { error: true, domain, url: store.url, brand: store.brand, reason: e.message };
      }

      if (result.error) {
        const reason = result.reason === 'blocked' ? 'ERROR (blocked)' : 'ERROR';
        log(`   ✖ ${reason}: ${result.reason}`);
        appendSummaryRow(summaryPath, [domain, store.url, store.brand, reason, '', '', '', '', ...CHECKPOINTS.map(() => ''), new Date().toISOString()]);
        done.add(domain);
        processed++;
        continue;
      }

      const { summary } = await generateReport({ browser, result, config });
      appendSummaryRow(summaryPath, [
        domain, result.url, result.brand, 'OK', summary.score, summary.autoDetectedIssues,
        result.lighthouseScore == null ? '' : result.lighthouseScore,
        result.statement && result.statement.found ? 'yes' : 'NO',
        ...CHECKPOINTS.map((c) => summary.statuses[c.key]), result.scannedAt,
      ]);
      done.add(domain);
      processed++;
      log(`   ✔ score ${summary.score}/100 · ${summary.autoDetectedIssues} issues · statement: ${result.statement && result.statement.found ? 'yes' : 'NO'}`);
    }
    job.result = { processed, summary: '/out/summary.csv' };
    job.status = 'done';
    log(`✔ Batch complete. Processed ${processed} new store(s).`);
  } catch (err) {
    job.status = 'error';
    job.result = { error: err.message };
    log(`✖ ${err.message}`);
  } finally {
    await browser.close().catch(() => {});
  }
}

function startJob(type, runner, args) {
  if (activeJob && activeJob.status === 'running') return null; // single-flight
  const job = newJob(type);
  activeJob = job;
  Promise.resolve()
    .then(() => runner(job, args))
    .catch((e) => {
      job.status = 'error';
      job.result = { error: e.message };
    })
    .finally(() => {
      if (activeJob === job) activeJob = null;
    });
  return job;
}

// ---------------- Reports listing ----------------
function listReports() {
  if (!fs.existsSync(OUT_DIR)) return [];
  const out = [];
  for (const name of fs.readdirSync(OUT_DIR)) {
    const dir = path.join(OUT_DIR, name);
    const jsonPath = path.join(dir, 'findings.json');
    if (!fs.statSync(dir).isDirectory() || !fs.existsSync(jsonPath)) continue;
    try {
      const j = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
      out.push({
        domain: j.domain || name,
        brand: j.brand || name,
        score: j.score,
        lighthouse: j.lighthouseScore,
        statement: j.statement && j.statement.found,
        scannedAt: j.scannedAt,
        pages: (j.pagesScanned || []).length,
        pdf: fs.existsSync(path.join(dir, `${name}.pdf`)) ? `/out/${name}/${name}.pdf` : null,
      });
    } catch {
      /* skip unreadable */
    }
  }
  out.sort((a, b) => String(b.scannedAt || '').localeCompare(String(a.scannedAt || '')));
  return out;
}

// ---------------- HTTP helpers ----------------
function sendJson(res, code, obj) {
  const body = JSON.stringify(obj);
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve) => {
    let data = '';
    req.on('data', (c) => {
      data += c;
      if (data.length > 1e6) req.destroy(); // 1MB guard
    });
    req.on('end', () => {
      try {
        resolve(data ? JSON.parse(data) : {});
      } catch {
        resolve({});
      }
    });
  });
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.pdf': 'application/pdf',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.csv': 'text/csv; charset=utf-8',
};

function serveFile(res, filePath, { download = false } = {}) {
  fs.readFile(filePath, (err, buf) => {
    if (err) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(filePath).toLowerCase();
    const headers = { 'Content-Type': MIME[ext] || 'application/octet-stream' };
    if (download) headers['Content-Disposition'] = `attachment; filename="${path.basename(filePath)}"`;
    res.writeHead(200, headers);
    res.end(buf);
  });
}

// Safely resolve a path under a base dir (prevents ../ traversal).
// Two details that matter: decodeURIComponent throws on a malformed % escape,
// and a bare startsWith(base) would also accept a sibling like `out-other`,
// so the containment check compares against base + separator.
function safeJoin(base, urlPath) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPath);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const full = path.resolve(base, decoded);
  if (full !== base && !full.startsWith(base + path.sep)) return null;
  return full;
}

// ---------------- Router ----------------
const server = http.createServer(async (req, res) => {
  const parsed = new URL(req.url, `http://${HOST}:${PORT}`);
  const pathname = parsed.pathname;

  // API
  if (pathname === '/api/config' && req.method === 'GET') {
    const c = loadConfig();
    return sendJson(res, 200, { brandName: c.brandName, tagline: c.tagline, accentColor: c.accentColor, email: c.email });
  }

  if (pathname === '/api/reports' && req.method === 'GET') {
    return sendJson(res, 200, { reports: listReports() });
  }

  if (pathname === '/api/scan' && req.method === 'POST') {
    const body = await readBody(req);
    const url = normaliseUrl(body.url);
    if (!url) return sendJson(res, 400, { error: 'Please enter a valid website address.' });
    let brand = (body.brand || '').trim();
    if (!brand) brand = new URL(url).hostname.replace(/^www\./, '');
    const lighthouse = body.lighthouse !== false;
    const job = startJob('scan', runSingleScan, { url, brand, lighthouse });
    if (!job) return sendJson(res, 409, { error: 'A scan is already running. Please wait for it to finish.' });
    return sendJson(res, 200, { jobId: job.id });
  }

  if (pathname === '/api/batch' && req.method === 'POST') {
    const body = await readBody(req);
    const job = startJob('batch', runBatchFromCsv, { fast: body.fast === true });
    if (!job) return sendJson(res, 409, { error: 'A scan is already running. Please wait for it to finish.' });
    return sendJson(res, 200, { jobId: job.id });
  }

  if (pathname.startsWith('/api/jobs/') && req.method === 'GET') {
    const id = pathname.slice('/api/jobs/'.length);
    const job = jobs.get(id);
    if (!job) return sendJson(res, 404, { error: 'Unknown job.' });
    return sendJson(res, 200, { status: job.status, log: job.log, result: job.result, type: job.type });
  }

  // Static: generated files under /out/
  if (pathname.startsWith('/out/')) {
    const full = safeJoin(OUT_DIR, pathname.slice('/out/'.length));
    if (!full) {
      res.writeHead(400);
      return res.end('Bad path');
    }
    const download = parsed.searchParams.get('download') === '1';
    return serveFile(res, full, { download });
  }

  // Front-end
  if (pathname === '/' || pathname === '/index.html') {
    return serveFile(res, path.join(PUBLIC_DIR, 'index.html'));
  }
  const asset = safeJoin(PUBLIC_DIR, pathname.replace(/^\//, ''));
  if (asset && fs.existsSync(asset) && fs.statSync(asset).isFile()) {
    return serveFile(res, asset);
  }

  res.writeHead(404);
  res.end('Not found');
});

server.on('error', (err) => {
  if (err.code === 'EADDRINUSE') {
    console.error(`\n  Port ${PORT} is already in use.`);
    console.error(`  Either this tool is already open at  http://${HOST}:${PORT}`);
    console.error(`  — or another program has taken the port. To use a different one:\n`);
    console.error(`      PORT=4330 node src/server.js        (macOS / Linux)`);
    console.error(`      set PORT=4330 && node src/server.js (Windows)\n`);
  } else {
    console.error('\n  Could not start:', err.message, '\n');
  }
  process.exit(1);
});

server.listen(PORT, HOST, () => {
  const url = `http://${HOST}:${PORT}`;
  console.log(`\n  EAA Scanner is running.`);
  console.log(`  Open in your browser:  ${url}`);
  console.log(`  (Only reachable from THIS computer. Close this window to stop.)\n`);
  // Auto-open the default browser. --no-open skips it, for headless machines
  // and for anyone who does not want a tab appearing unasked.
  if (process.argv.includes('--no-open')) return;
  const cmd =
    process.platform === 'win32' ? `start "" "${url}"` : process.platform === 'darwin' ? `open "${url}"` : `xdg-open "${url}"`;
  exec(cmd, () => {});
});
