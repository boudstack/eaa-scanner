'use strict';

const fs = require('fs');
const path = require('path');
const { scanStore, launchBrowser, domainOf } = require('./scanner');
const { generateReport } = require('./report');
const { summarise } = require('./score');
const { CHECKPOINTS } = require('./checkpoints');

// ---- tiny CSV helpers ----
function parseCsv(text) {
  const rows = [];
  let field = '';
  let row = [];
  let inQuotes = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else inQuotes = false;
      } else field += c;
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (field !== '' || row.length) {
        row.push(field);
        rows.push(row);
        row = [];
        field = '';
      }
      if (c === '\r' && text[i + 1] === '\n') i++;
    } else field += c;
  }
  if (field !== '' || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows;
}

function csvCell(v) {
  const s = String(v == null ? '' : v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function readStores(file) {
  const text = fs.readFileSync(file, 'utf8');
  const rows = parseCsv(text);
  if (!rows.length) return [];
  // Skip a header row if present (first cell contains "url" case-insensitively).
  let start = 0;
  if (rows[0][0] && /url/i.test(rows[0][0]) && !/^https?:/i.test(rows[0][0])) start = 1;
  const stores = [];
  for (let i = start; i < rows.length; i++) {
    const url = (rows[i][0] || '').trim();
    if (!url) continue;
    const brand = (rows[i][1] || '').trim() || url.replace(/^https?:\/\//, '').replace(/^www\./, '');
    stores.push({ url, brand });
  }
  return stores;
}

// stores.csv is gitignored (it is your prospect list), so a fresh clone only
// has stores.example.csv. Fall back to it so `batch` demonstrates itself.
function resolveStoresFile(dir) {
  for (const name of ['stores.csv', 'stores.example.csv']) {
    const p = path.join(dir, name);
    if (fs.existsSync(p)) return p;
  }
  return null;
}

const SUMMARY_HEADER = [
  'domain',
  'url',
  'brand',
  'status',
  'score',
  'issues',
  'lighthouse',
  'statement',
  ...CHECKPOINTS.map((c) => `cp${c.id}_${c.key}`),
  'scannedAt',
];

function loadDoneDomains(summaryPath) {
  const done = new Set();
  if (!fs.existsSync(summaryPath)) return done;
  const rows = parseCsv(fs.readFileSync(summaryPath, 'utf8'));
  for (let i = 1; i < rows.length; i++) {
    if (rows[i][0]) done.add(rows[i][0]);
  }
  return done;
}

function appendSummaryRow(summaryPath, cells) {
  const line = cells.map(csvCell).join(',') + '\n';
  fs.appendFileSync(summaryPath, line);
}

async function runBatch({ config, outDir, fast }) {
  const storesFile = resolveStoresFile(process.cwd());
  if (!storesFile) {
    console.error(`No stores.csv found in ${process.cwd()}`);
    console.error('Expected format (one per line):  https://store.com,Brand Name');
    process.exit(1);
  }
  if (path.basename(storesFile) === 'stores.example.csv') {
    console.warn('No stores.csv yet — using the example list. Copy stores.example.csv to stores.csv and edit it.');
  }

  fs.mkdirSync(outDir, { recursive: true });
  const summaryPath = path.join(outDir, 'summary.csv');
  if (!fs.existsSync(summaryPath)) {
    fs.writeFileSync(summaryPath, SUMMARY_HEADER.map(csvCell).join(',') + '\n');
  }

  const stores = readStores(storesFile);
  const done = loadDoneDomains(summaryPath);

  console.log(`\nBatch: ${stores.length} store(s) in stores.csv, ${done.size} already in summary.csv.`);
  console.log(`Lighthouse: ${fast ? 'off (--fast)' : 'on'}\n`);

  const browser = await launchBrowser();
  let processed = 0;
  try {
    for (const store of stores) {
      const domain = domainOf(store.url);
      if (done.has(domain)) {
        console.log(`• skip ${domain} (already done)`);
        continue;
      }
      console.log(`\n▶ ${store.brand} — ${store.url}`);
      let result;
      try {
        result = await scanStore({
          browser,
          url: store.url,
          brand: store.brand,
          outDir,
          lighthouse: !fast,
        });
      } catch (e) {
        result = { error: true, domain, url: store.url, brand: store.brand, reason: e.message };
      }

      if (result.error) {
        const reason = result.reason === 'blocked' ? 'ERROR (blocked)' : 'ERROR';
        console.log(`   ✖ ${reason}: ${result.reason}`);
        appendSummaryRow(summaryPath, [
          domain,
          store.url,
          store.brand,
          reason,
          '',
          '',
          '',
          '',
          ...CHECKPOINTS.map(() => ''),
          new Date().toISOString(),
        ]);
        done.add(domain);
        processed++;
        await new Promise((r) => setTimeout(r, 1500));
        continue;
      }

      const { summary } = await generateReport({ browser, result, config });
      appendSummaryRow(summaryPath, [
        domain,
        result.url,
        result.brand,
        'OK',
        summary.score,
        summary.autoDetectedIssues,
        result.lighthouseScore == null ? '' : result.lighthouseScore,
        result.statement && result.statement.found ? 'yes' : 'NO',
        ...CHECKPOINTS.map((c) => summary.statuses[c.key]),
        result.scannedAt,
      ]);
      done.add(domain);
      processed++;
      console.log(`   ✔ score ${summary.score}/100 · ${summary.autoDetectedIssues} issues · statement: ${
        result.statement && result.statement.found ? 'yes' : 'NO'
      }`);

      // polite pause between stores
      await new Promise((r) => setTimeout(r, 2000));
    }
  } finally {
    await browser.close();
  }

  console.log(`\n✔ Batch complete. Processed ${processed} new store(s).`);
  console.log(`  Summary (sort worst-first by 'score'): ${summaryPath}`);
}

module.exports = {
  runBatch,
  // Reusable helpers (also consumed by the local web UI in server.js)
  parseCsv,
  csvCell,
  readStores,
  resolveStoresFile,
  SUMMARY_HEADER,
  loadDoneDomains,
  appendSummaryRow,
};
