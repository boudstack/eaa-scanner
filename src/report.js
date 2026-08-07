'use strict';

const fs = require('fs');
const path = require('path');
const { CHECKPOINTS } = require('./checkpoints');
const { summarise, topFailingCategories } = require('./score');
const { TOOL_NAME, TOOL_AUTHOR, TOOL_URL } = require('./meta');

function esc(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function dataUri(filePath) {
  try {
    const buf = fs.readFileSync(filePath);
    return `data:image/png;base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
}

const PILL = {
  fail: { label: 'Issues found', cls: 'pill-fail' },
  review: { label: 'Needs manual check', cls: 'pill-review' },
  pass: { label: 'No issues detected', cls: 'pill-pass' },
};

function scoreBand(score) {
  if (score >= 80) return 'good';
  if (score >= 50) return 'mid';
  return 'low';
}

function buildHtml(result, config, summary, topCats) {
  const { statuses, score, failingCategories, autoDetectedIssues, reviewCategories } = summary;
  const accent = config.accentColor || '#2563eb';
  const date = new Date(result.scannedAt || Date.now()).toLocaleDateString('en-GB', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  });

  const pagesList = result.pagesScanned.map((p) => esc(p.label)).join(', ');
  const lh = result.lighthouseScore;

  // ---- score cards ----
  const cards = `
    <div class="cards">
      <div class="card card-score band-${scoreBand(score)}">
        <div class="card-num">${score}<span class="card-den">/100</span></div>
        <div class="card-label">Snapshot score</div>
        <div class="card-sub">internal prioritisation number</div>
      </div>
      <div class="card">
        <div class="card-num">${autoDetectedIssues}</div>
        <div class="card-label">Issues auto-detected</div>
        <div class="card-sub">across ${result.pagesScanned.length} page(s)</div>
      </div>
      <div class="card">
        <div class="card-num">${failingCategories}<span class="card-den">/16</span></div>
        <div class="card-label">Checkpoints with issues</div>
        <div class="card-sub">${reviewCategories} more need manual check</div>
      </div>
      <div class="card">
        <div class="card-num">${lh == null ? '—' : lh + '<span class="card-den">/100</span>'}</div>
        <div class="card-label">Lighthouse a11y</div>
        <div class="card-sub">${lh == null ? 'not run' : 'Google Lighthouse'}</div>
      </div>
    </div>`;

  // ---- summary line ----
  let summaryLine =
    `This automated snapshot scanned ${result.pagesScanned.length} page(s) of ${esc(result.brand)} and ` +
    `auto-detected ${autoDetectedIssues} accessibility issue(s) across ${failingCategories} of the 16 checkpoints, ` +
    `with a further ${reviewCategories} area(s) flagged for manual review.`;
  if (statuses.statement === 'fail') {
    summaryLine +=
      ' No accessibility statement was found. The European Accessibility Act (in force since June 2025) ' +
      'requires affected e-commerce services to publish one.';
  }

  // ---- 16-row checkpoint table ----
  const rows = CHECKPOINTS.map((cp) => {
    const st = statuses[cp.key] || 'pass';
    const pill = PILL[st];
    return `
      <tr>
        <td class="cp-id">${cp.id}</td>
        <td class="cp-title">${esc(cp.title)}</td>
        <td class="cp-status"><span class="pill ${pill.cls}">${pill.label}</span></td>
      </tr>`;
  }).join('');

  const table = `
    <table class="checkpoints">
      <thead>
        <tr><th>#</th><th>Checkpoint (WCAG 2.1 AA / EN 301 549)</th><th>Status</th></tr>
      </thead>
      <tbody>${rows}</tbody>
    </table>`;

  // ---- detailed examples (top 5 failing categories, max 3 each) ----
  let examplesHtml = '';
  for (const cp of topCats) {
    const st = statuses[cp.key];
    const seen = new Set();
    const items = result.findings
      .filter((f) => f.key === cp.key)
      .sort((a, b) => (b.shot ? 1 : 0) - (a.shot ? 1 : 0))
      .filter((f) => {
        const sig = (f.snippet || f.detail || '').slice(0, 120);
        if (seen.has(sig)) return false;
        seen.add(sig);
        return true;
      })
      .slice(0, 3);
    if (!items.length) continue;

    const heading =
      st === 'review'
        ? `${esc(cp.title)} <span class="tag tag-review">Needs manual verification</span>`
        : `${esc(cp.title)} <span class="tag tag-fail">Issues found</span>`;

    const itemsHtml = items
      .map((f) => {
        const shotPath = f.shot ? path.join(result.shotsDir, f.shot) : null;
        const uri = shotPath ? dataUri(shotPath) : null;
        const thumb = uri ? `<img class="thumb" src="${uri}" alt="Screenshot of the affected element" />` : '';
        return `
          <div class="example">
            ${thumb}
            <div class="example-body">
              <div class="example-meta"><span class="badge">${esc(f.page || 'page')}</span>${
          f.impact ? `<span class="badge badge-impact">${esc(f.impact)}</span>` : ''
        }</div>
              <div class="example-detail">${esc(f.detail)}</div>
              ${f.snippet ? `<pre class="snippet">${esc(f.snippet)}</pre>` : ''}
            </div>
          </div>`;
      })
      .join('');

    examplesHtml += `
      <div class="example-group">
        <h3 class="example-heading">${heading}</h3>
        ${itemsHtml}
      </div>`;
  }
  if (!examplesHtml) {
    examplesHtml = '<p class="muted">No auto-detected issues to illustrate on the sampled pages.</p>';
  }

  // ---- closing box ----
  const closing = `
    <div class="closing">
      <h3>What this snapshot is — and what a full audit adds</h3>
      <p>This report is an <strong>automated sample</strong> of ${result.pagesScanned.length} page template(s). A full
      audit adds manual keyboard and screen-reader testing across your real user journeys, confirms the items flagged
      here for manual review, and checks flows this scan cannot reach (checkout, account, filters).</p>
      <p>Because storefronts are template-driven, most fixes are made once at the <strong>theme/template level</strong>
      and apply everywhere. ${esc(config.sprintOffer || '')}</p>
      <p class="contact">Talk to us: <strong>${esc(config.email || '')}</strong>${
    config.website ? ` · ${esc(config.website)}` : ''
  }</p>
    </div>`;

  // ---- tool credit ----
  // A one-line "generated with" mark, the way a static-site generator or a
  // charting library signs its output. Set "toolCredit": false in config.json
  // to remove it — the licence permits that, so making it awkward would only
  // push people to strip it by hand.
  const credit =
    config.toolCredit === false
      ? ''
      : `<footer class="credit">Generated with ${esc(TOOL_NAME)} by ${esc(TOOL_AUTHOR)} &middot; <a href="${esc(TOOL_URL)}">${esc(TOOL_URL.replace(/^https:\/\//, ''))}</a></footer>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style>
  @page { size: A4; margin: 14mm 13mm; }
  * { box-sizing: border-box; }
  body { font-family: -apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif; color: #1f2430; font-size: 11px; line-height: 1.5; margin: 0; }
  h1,h2,h3 { margin: 0 0 6px; color: #0f1622; }
  .muted { color: #6b7280; }
  .accent { color: ${accent}; }

  header.brand { border-bottom: 3px solid ${accent}; padding-bottom: 12px; margin-bottom: 14px; display: flex; justify-content: space-between; align-items: flex-start; }
  .brand-name { font-size: 18px; font-weight: 800; color: ${accent}; }
  .brand-tag { font-size: 10px; color: #6b7280; }
  .store-block { text-align: right; }
  .store-name { font-size: 15px; font-weight: 700; }
  .store-meta { font-size: 10px; color: #4b5563; }

  h1.report-title { font-size: 16px; margin: 4px 0 12px; }

  .cards { display: flex; gap: 8px; margin: 12px 0 14px; }
  .card { flex: 1; border: 1px solid #e5e7eb; border-radius: 8px; padding: 10px 8px; text-align: center; background: #fafbfc; page-break-inside: avoid; }
  .card-num { font-size: 26px; font-weight: 800; color: #111827; line-height: 1.1; }
  .card-den { font-size: 12px; font-weight: 600; color: #9ca3af; }
  .card-label { font-size: 10px; font-weight: 700; margin-top: 4px; text-transform: uppercase; letter-spacing: .3px; }
  .card-sub { font-size: 8.5px; color: #9ca3af; margin-top: 2px; }
  .card-score.band-good .card-num { color: #15803d; }
  .card-score.band-mid .card-num { color: #b45309; }
  .card-score.band-low .card-num { color: #b91c1c; }

  .summary { background: #f3f6fb; border-left: 3px solid ${accent}; padding: 10px 12px; border-radius: 4px; margin-bottom: 14px; font-size: 11px; }

  section { margin-bottom: 16px; }
  h2.section-title { font-size: 13px; border-bottom: 1px solid #e5e7eb; padding-bottom: 4px; margin-bottom: 8px; }

  table.checkpoints { width: 100%; border-collapse: collapse; }
  table.checkpoints th { text-align: left; font-size: 9px; text-transform: uppercase; letter-spacing: .4px; color: #6b7280; padding: 4px 6px; border-bottom: 1.5px solid #e5e7eb; }
  table.checkpoints td { padding: 5px 6px; border-bottom: 1px solid #f0f1f4; vertical-align: middle; page-break-inside: avoid; }
  .cp-id { color: #9ca3af; font-weight: 700; width: 22px; }
  .cp-title { width: 68%; }
  .cp-status { text-align: right; white-space: nowrap; }

  .pill { display: inline-block; padding: 2px 8px; border-radius: 999px; font-size: 9px; font-weight: 700; white-space: nowrap; }
  .pill-fail { background: #fee2e2; color: #b91c1c; }
  .pill-review { background: #fef3c7; color: #92400e; }
  .pill-pass { background: #dcfce7; color: #15803d; }

  .example-group { page-break-inside: avoid; margin-bottom: 12px; border: 1px solid #eceef2; border-radius: 8px; padding: 10px 12px; }
  .example-heading { font-size: 12px; margin-bottom: 8px; }
  .tag { font-size: 8.5px; font-weight: 700; padding: 2px 7px; border-radius: 999px; vertical-align: middle; }
  .tag-fail { background: #fee2e2; color: #b91c1c; }
  .tag-review { background: #fef3c7; color: #92400e; }
  .example { display: flex; gap: 10px; padding: 7px 0; border-top: 1px dashed #eceef2; page-break-inside: avoid; }
  .example:first-of-type { border-top: none; }
  .thumb { width: 150px; height: auto; max-height: 110px; object-fit: contain; border: 1px solid #e5e7eb; border-radius: 4px; background: #fff; flex-shrink: 0; }
  .example-body { flex: 1; min-width: 0; }
  .example-meta { margin-bottom: 3px; }
  .badge { display: inline-block; font-size: 8px; font-weight: 700; text-transform: uppercase; background: #eef2ff; color: #4338ca; padding: 1px 6px; border-radius: 4px; margin-right: 4px; }
  .badge-impact { background: #f3f4f6; color: #6b7280; }
  .example-detail { font-size: 10.5px; }
  .snippet { font-family: "SFMono-Regular", Consolas, monospace; font-size: 8.5px; background: #f7f8fa; border: 1px solid #eceef2; border-radius: 4px; padding: 5px 7px; margin: 4px 0 0; white-space: pre-wrap; word-break: break-all; color: #374151; }

  .closing { page-break-inside: avoid; background: ${accent}0d; border: 1px solid ${accent}33; border-radius: 8px; padding: 12px 14px; margin-top: 6px; }
  .closing h3 { color: ${accent}; font-size: 12px; }
  .closing p { font-size: 10.5px; margin: 5px 0; }
  .closing .contact { margin-top: 8px; font-size: 11px; }

  footer.disclaimer { margin-top: 16px; padding-top: 8px; border-top: 1px solid #e5e7eb; font-size: 8px; color: #9ca3af; line-height: 1.4; }
  footer.credit { margin-top: 5px; font-size: 7.5px; color: #c2c7d0; }
  footer.credit a { color: inherit; text-decoration: none; }
</style>
</head>
<body>
  <header class="brand">
    <div>
      <div class="brand-name">${esc(config.brandName || 'Accessibility Snapshot')}</div>
      <div class="brand-tag">${esc(config.tagline || '')}</div>
    </div>
    <div class="store-block">
      <div class="store-name">${esc(result.brand)}</div>
      <div class="store-meta">${esc(result.url)}</div>
      <div class="store-meta">${date} · pages scanned: ${pagesList}</div>
    </div>
  </header>

  <h1 class="report-title">Accessibility snapshot — EN 301 549 / WCAG 2.1 AA</h1>

  ${cards}

  <div class="summary">${summaryLine}</div>

  <section>
    <h2 class="section-title">16-checkpoint overview</h2>
    ${table}
  </section>

  <section>
    <h2 class="section-title">Selected examples (highest-priority findings)</h2>
    <p class="muted" style="margin-top:-2px;margin-bottom:8px;">Illustrative sample only — up to three examples for the highest-weighted areas. Not the full list of findings.</p>
    ${examplesHtml}
  </section>

  ${closing}

  <footer class="disclaimer">${esc(config.footerDisclaimer || '')}</footer>
  ${credit}
</body>
</html>`;
}

/**
 * Generate the branded PDF for one scan result.
 * @returns { pdfPath, jsonPath, summary }
 */
async function generateReport({ browser, result, config }) {
  const summary = summarise(result.findings);
  const topCats = topFailingCategories(summary.statuses, 5);
  const html = buildHtml(result, config, summary, topCats);

  // Write findings.json alongside the PDF.
  const jsonPath = path.join(result.storeDir, 'findings.json');
  fs.writeFileSync(
    jsonPath,
    JSON.stringify(
      {
        brand: result.brand,
        url: result.url,
        domain: result.domain,
        scannedAt: result.scannedAt,
        pagesScanned: result.pagesScanned,
        score: summary.score,
        statuses: summary.statuses,
        lighthouseScore: result.lighthouseScore,
        statement: result.statement,
        counts: {
          autoDetectedIssues: summary.autoDetectedIssues,
          failingCategories: summary.failingCategories,
          reviewCategories: summary.reviewCategories,
        },
        findings: result.findings,
      },
      null,
      2
    )
  );

  // Render PDF.
  const page = await browser.newPage();
  try {
    await page.setContent(html, { waitUntil: 'networkidle0', timeout: 60000 });
    const pdfPath = path.join(result.storeDir, `${result.domain}.pdf`);
    await page.pdf({
      path: pdfPath,
      format: 'A4',
      printBackground: true,
      preferCSSPageSize: true,
    });
    return { pdfPath, jsonPath, summary };
  } finally {
    await page.close();
  }
}

module.exports = { generateReport };
