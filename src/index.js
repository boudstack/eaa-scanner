#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const { scanStore, launchBrowser } = require('./scanner');
const { generateReport } = require('./report');
const { runBatch } = require('./batch');
const { TOOL_NAME, TOOL_AUTHOR, TOOL_URL } = require('./meta');

const ROOT = path.resolve(__dirname, '..');

// config.json is gitignored (it carries your own branding and email), so a
// fresh clone only has config.example.json. Fall back to it so the tool runs
// out of the box instead of exiting on first use.
function loadConfig() {
  const candidates = [
    path.join(process.cwd(), 'config.json'),
    path.join(ROOT, 'config.json'),
    path.join(ROOT, 'config.example.json'),
  ];
  for (const c of candidates) {
    if (fs.existsSync(c)) {
      if (path.basename(c) === 'config.example.json') {
        console.warn('No config.json yet — using example branding. Copy config.example.json to config.json and edit it.');
      }
      try {
        return JSON.parse(fs.readFileSync(c, 'utf8'));
      } catch (e) {
        console.error(`Could not parse ${c}: ${e.message}`);
        process.exit(1);
      }
    }
  }
  console.error('No config.json or config.example.json found (looked in cwd and tool root).');
  process.exit(1);
}

function outDir() {
  return path.join(process.cwd(), 'out');
}

async function cmdScan(args) {
  const flags = args.filter((a) => a.startsWith('--'));
  const positional = args.filter((a) => !a.startsWith('--'));
  const url = positional[0];
  const brand = positional[1] || (url ? new URL(url).hostname.replace(/^www\./, '') : 'Store');
  const lighthouse = !flags.includes('--no-lighthouse');

  if (!url) {
    console.error('Usage: node src/index.js scan <https://store.com> "Brand Name" [--no-lighthouse]');
    process.exit(1);
  }

  const config = loadConfig();
  const out = outDir();
  fs.mkdirSync(out, { recursive: true });

  console.log(`\nScanning ${brand}  (${url})`);
  console.log(`Lighthouse: ${lighthouse ? 'on' : 'off'}\n`);

  const browser = await launchBrowser();
  try {
    const result = await scanStore({ browser, url, brand, outDir: out, lighthouse });
    if (result.error) {
      console.error(`\n✖ Scan failed for ${result.domain}: ${result.reason}`);
      process.exitCode = 2;
      return;
    }
    const { pdfPath, jsonPath, summary } = await generateReport({ browser, result, config });
    console.log(`\n✔ Done. Snapshot score: ${summary.score}/100`);
    console.log(`  Issues auto-detected: ${summary.autoDetectedIssues}`);
    console.log(`  Checkpoints with issues: ${summary.failingCategories}/16 (+${summary.reviewCategories} to review)`);
    console.log(`  Lighthouse a11y: ${result.lighthouseScore == null ? 'not run' : result.lighthouseScore + '/100'}`);
    console.log(`  PDF:  ${pdfPath}`);
    console.log(`  JSON: ${jsonPath}`);
  } finally {
    await browser.close();
  }
}

async function cmdBatch(args) {
  const fast = args.includes('--fast');
  const config = loadConfig();
  await runBatch({ config, outDir: outDir(), fast });
}

async function main() {
  const [, , cmd, ...rest] = process.argv;
  if (cmd === 'scan') {
    await cmdScan(rest);
  } else if (cmd === 'batch') {
    await cmdBatch(rest);
  } else {
    console.log(`${TOOL_NAME} — accessibility snapshots for e-commerce storefronts
by ${TOOL_AUTHOR} · ${TOOL_URL}

Usage:
  node src/index.js scan  <https://store.com> "Brand Name" [--no-lighthouse]
  node src/index.js batch [--fast]        # reads stores.csv (url,brand), resumable
  node src/server.js                      # local web UI on http://127.0.0.1:4321

Config: config.json (copy from config.example.json)`);
    process.exit(cmd ? 1 : 0);
  }
}

main().catch((err) => {
  console.error('\nFatal error:', err.stack || err.message);
  process.exit(1);
});
