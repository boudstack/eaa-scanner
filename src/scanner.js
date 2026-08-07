'use strict';

const fs = require('fs');
const path = require('path');
const puppeteer = require('puppeteer');
const axeCore = require('axe-core');

const { discoverPages } = require('./discover');
const { runDomChecks, runFocusCheck, runReflowCheck } = require('./checks');
const { runLighthouse } = require('./lighthouse-runner');
const { AXE_RULE_TO_KEY } = require('./checkpoints');

const VIEWPORT = { width: 1366, height: 900, deviceScaleFactor: 1 };
const NAV_TIMEOUT = 45000;

function domainOf(url) {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url.replace(/[^a-z0-9.-]/gi, '_');
  }
}

async function launchBrowser() {
  return puppeteer.launch({
    headless: true,
    args: [
      '--no-sandbox',
      '--disable-setuid-sandbox',
      '--disable-dev-shm-usage',
      '--window-size=1366,900',
      '--disable-blink-features=AutomationControlled',
    ],
  });
}

function truncate(s, n = 220) {
  if (!s) return '';
  const t = String(s).replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n) + '…' : t;
}

// Detect Cloudflare / bot-wall interstitials.
function looksBlocked(status, title, bodyText) {
  if (status === 403 || status === 429 || status === 503) return true;
  const hay = `${title} ${bodyText}`.toLowerCase();
  return (
    hay.includes('just a moment') ||
    hay.includes('attention required') ||
    hay.includes('checking your browser') ||
    hay.includes('enable javascript and cookies') ||
    hay.includes('cf-chl') ||
    hay.includes('please verify you are a human') ||
    hay.includes('ddos protection by cloudflare')
  );
}

async function gotoSettled(page, url) {
  let resp = null;
  try {
    resp = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT });
  } catch (e) {
    // Slow stores can exceed the nav timeout while still delivering a usable DOM.
    // Salvage the page if real content is present; otherwise re-throw (ERROR path).
    const hasDom = await page
      .evaluate(() => !!document.body && document.body.innerText.trim().length > 40)
      .catch(() => false);
    if (!hasDom) throw e;
  }
  // axe-core/puppeteer requires document.readyState === 'complete'. Wait for the
  // load event (bounded) so it is ready; ignore timeout and proceed regardless.
  await page
    .waitForFunction(() => document.readyState === 'complete', { timeout: 15000 })
    .catch(() => {});
  // let late scripts / lazy content settle
  await new Promise((r) => setTimeout(r, 1800));
  const status = resp ? resp.status() : 0;
  const title = await page.title().catch(() => '');
  const bodyText = await page
    .evaluate(() => (document.body ? document.body.innerText.slice(0, 400) : ''))
    .catch(() => '');
  return { status, title, bodyText };
}

// Convert a custom-check selector (data-eaa-sel id) or axe CSS selector into a
// usable CSS selector.
function toCss(selector) {
  if (!selector) return null;
  if (typeof selector === 'string' && selector.startsWith('eaa-')) {
    return `[data-eaa-sel="${selector}"]`;
  }
  return selector;
}

async function captureShot(page, selector, filePath) {
  const css = toCss(selector);
  if (!css) return false;
  try {
    const handle = await page.$(css);
    if (!handle) return false;
    await handle.evaluate((e) => e.scrollIntoView({ block: 'center', inline: 'center' }));
    await new Promise((r) => setTimeout(r, 150));
    const box = await handle.boundingBox();
    await handle.dispose();
    if (!box) return false;
    const vw = VIEWPORT.width;
    const vh = VIEWPORT.height;
    // Skip pixel-sized / effectively invisible elements — they make blank thumbs.
    if (box.width < 6 || box.height < 6) return false;
    // Skip anything scrolled fully out of the viewport.
    if (box.y + box.height < 0 || box.y > vh) return false;

    // Use a window at least MINW×MINH centred on the element so small icons get
    // surrounding context instead of a blank crop.
    const pad = 10;
    const MINW = 240;
    const MINH = 150;
    let w = Math.min(Math.max(box.width + pad * 2, MINW), 700, vw);
    let h = Math.min(Math.max(box.height + pad * 2, MINH), 460, vh);
    const cx = box.x + box.width / 2;
    const cy = box.y + box.height / 2;
    let x = Math.max(0, Math.min(cx - w / 2, vw - w));
    let y = Math.max(0, Math.min(cy - h / 2, vh - h));
    x = Math.max(0, x);
    y = Math.max(0, y);
    await page.screenshot({ path: filePath, clip: { x, y, width: Math.round(w), height: Math.round(h) } });
    // Reject near-blank captures (transparent/white elements produce tiny PNGs).
    try {
      if (fs.statSync(filePath).size < 900) {
        fs.unlinkSync(filePath);
        return false;
      }
    } catch {
      /* keep */
    }
    return true;
  } catch {
    return false;
  }
}

// Run axe on the current page and map violations to checkpoint findings.
//
// We inject axe-core's source directly and call axe.run in the page context
// instead of using @axe-core/puppeteer. That wrapper gates every run behind an
// assertFrameReady() check that races a 1s internal timeout against a
// page.evaluate; on heavy/janky storefronts under headless CPU load that check
// spuriously throws "Page/Frame is not ready" and drops the whole page's axe
// results. Injecting directly removes that fragile gate and is fully retryable.
const AXE_TAGS = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'best-practice'];

async function analyzeWithRetry(page, attempts = 3) {
  let lastErr;
  for (let i = 1; i <= attempts; i++) {
    try {
      // (Re)inject axe-core if it isn't present on this document yet.
      const hasAxe = await page.evaluate(() => typeof window.axe !== 'undefined').catch(() => false);
      if (!hasAxe) await page.evaluate(axeCore.source);
      const results = await page.evaluate(
        async (tags) =>
          await window.axe.run(document, {
            runOnly: { type: 'tag', values: tags },
            resultTypes: ['violations'],
          }),
        AXE_TAGS
      );
      return results;
    } catch (e) {
      lastErr = e;
      await page.waitForFunction(() => document.readyState === 'complete', { timeout: 8000 }).catch(() => {});
      await new Promise((r) => setTimeout(r, 1000 * i));
    }
  }
  throw lastErr;
}

async function runAxe(page, pageLabel) {
  const results = await analyzeWithRetry(page);

  const findings = [];
  for (const v of results.violations) {
    const key = AXE_RULE_TO_KEY[v.id];
    if (!key) continue; // only mapped rules count
    const nodes = v.nodes.slice(0, 5);
    for (const node of nodes) {
      findings.push({
        key,
        status: 'fail',
        page: pageLabel,
        detail: `${v.help}. ${truncate(node.failureSummary || '', 160)}`.trim(),
        snippet: truncate(node.html, 220),
        impact: node.impact || v.impact || 'moderate',
        selector: Array.isArray(node.target) ? node.target[0] : null,
        axeId: v.id,
      });
    }
  }
  return findings;
}

/**
 * Verify a candidate accessibility-statement page actually mentions a
 * conformance standard. Returns { found: bool, url|null }.
 */
async function verifyStatement(page, candidateUrls) {
  for (const url of candidateUrls.slice(0, 3)) {
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 20000 });
      await new Promise((r) => setTimeout(r, 600));
      const text = await page.evaluate(() => (document.body ? document.body.innerText : '')).catch(() => '');
      if (/wcag|en 301 549|conformance|accessibility statement|level aa|web content accessibility/i.test(text)) {
        return { found: true, url };
      }
    } catch {
      /* ignore and try next */
    }
  }
  return { found: false, url: null };
}

async function scanOnePage(page, url, label, shotState, shotsDir) {
  const findings = [];
  let statementLinks = [];

  const nav = await gotoSettled(page, url);
  if (looksBlocked(nav.status, nav.title, nav.bodyText)) {
    return { blocked: true, findings, statementLinks, title: nav.title };
  }

  // axe
  try {
    const axeFindings = await runAxe(page, label);
    findings.push(...axeFindings);
  } catch (e) {
    console.warn(`   [axe] ${label} failed: ${e.message}`);
  }

  // custom DOM checks
  try {
    const dom = await runDomChecks(page);
    for (const f of dom.findings) findings.push({ ...f, page: label });
    statementLinks = dom.statementLinks || [];
  } catch (e) {
    console.warn(`   [dom-checks] ${label} failed: ${e.message}`);
  }

  // focus heuristic
  try {
    const focus = await runFocusCheck(page);
    for (const f of focus) findings.push({ ...f, page: label });
  } catch (e) {
    console.warn(`   [focus] ${label} failed: ${e.message}`);
  }

  // capture screenshots for findings (bounded per category across the store)
  for (const f of findings.filter((x) => x.page === label && x.selector)) {
    const st = shotState[f.key] || 0;
    if (st >= 3) continue; // max 3 examples per category (matches report cap)
    const name = `${f.key}-${st + 1}.png`;
    const ok = await captureShot(page, f.selector, path.join(shotsDir, name));
    if (ok) {
      f.shot = name;
      shotState[f.key] = st + 1;
    }
  }

  // reflow (changes viewport last so screenshots above use 1366)
  try {
    const reflow = await runReflowCheck(page);
    for (const f of reflow) findings.push({ ...f, page: label });
  } catch (e) {
    console.warn(`   [reflow] ${label} failed: ${e.message}`);
  }

  return { blocked: false, findings, statementLinks, title: nav.title };
}

/**
 * Scan a single store.
 * @returns result object consumed by report + summary, or an ERROR result.
 */
async function scanStore({ browser, url, brand, outDir, lighthouse = true, log = console.log }) {
  const domain = domainOf(url);
  const storeDir = path.join(outDir, domain);
  const shotsDir = path.join(storeDir, 'shots');
  fs.mkdirSync(shotsDir, { recursive: true });

  const page = await browser.newPage();
  await page.setViewport(VIEWPORT);
  await page.setUserAgent(
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) ' +
      'Chrome/131.0.0.0 Safari/537.36'
  );
  page.setDefaultNavigationTimeout(NAV_TIMEOUT);

  const shotState = {};
  const allFindings = [];
  const pagesScanned = [];
  let statementCandidates = [];

  try {
    // ---- Homepage ----
    log(`   → homepage: ${url}`);
    const home = await scanOnePage(page, url, 'homepage', shotState, shotsDir);
    if (home.blocked) {
      await page.close();
      return { error: true, domain, url, brand, reason: 'blocked', storeDir };
    }
    allFindings.push(...home.findings);
    statementCandidates = home.statementLinks;
    pagesScanned.push({ label: 'homepage', url });

    // ---- Discover collection + product ----
    let discovered;
    try {
      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: NAV_TIMEOUT });
      await new Promise((r) => setTimeout(r, 800));
      discovered = await discoverPages(page, url);
    } catch {
      discovered = { collection: null, product: null };
    }

    if (discovered.collection) {
      log(`   → collection: ${discovered.collection}`);
      const col = await scanOnePage(page, discovered.collection, 'collection', shotState, shotsDir);
      if (!col.blocked) {
        allFindings.push(...col.findings);
        pagesScanned.push({ label: 'collection', url: discovered.collection });
        if (!statementCandidates.length) statementCandidates = col.statementLinks;
      }
    }

    if (discovered.product) {
      log(`   → product: ${discovered.product}`);
      const prod = await scanOnePage(page, discovered.product, 'product', shotState, shotsDir);
      if (!prod.blocked) {
        allFindings.push(...prod.findings);
        pagesScanned.push({ label: 'product', url: discovered.product });
        if (!statementCandidates.length) statementCandidates = prod.statementLinks;
      }
    }

    // ---- Accessibility statement (checkpoint 16) ----
    let statement = { found: false, url: null };
    if (statementCandidates.length) {
      statement = await verifyStatement(page, statementCandidates);
    }
    if (!statement.found) {
      allFindings.push({
        key: 'statement',
        status: 'fail',
        page: 'site',
        detail:
          'No accessibility statement was found in the footer or navigation. Under the European Accessibility ' +
          'Act (in force since June 2025) affected e-commerce services are required to publish one.',
        snippet: '',
        impact: 'serious',
        selector: null,
      });
    }

    await page.close();

    // ---- Lighthouse (homepage only) ----
    let lighthouseScore = null;
    if (lighthouse) {
      log('   → lighthouse accessibility audit…');
      lighthouseScore = await runLighthouse(browser, url);
    }

    return {
      error: false,
      domain,
      url,
      brand,
      storeDir,
      shotsDir,
      pagesScanned,
      findings: allFindings,
      statement,
      lighthouseScore,
      scannedAt: new Date().toISOString(),
    };
  } catch (err) {
    try {
      await page.close();
    } catch {
      /* noop */
    }
    return { error: true, domain, url, brand, reason: err.message, storeDir };
  }
}

module.exports = { scanStore, launchBrowser, domainOf };
