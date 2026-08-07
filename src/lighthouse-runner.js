'use strict';

/**
 * Runs a Lighthouse accessibility-only audit against an already-running
 * puppeteer Chrome instance. Lighthouse v12 is ESM-only, so it is loaded via
 * dynamic import from this CommonJS module.
 *
 * Returns the accessibility score 0-100, or null on failure (never throws —
 * a broken Lighthouse run must not abort the scan).
 */
async function runLighthouse(browser, url) {
  try {
    const { default: lighthouse } = await import('lighthouse');

    // Derive the DevTools port puppeteer opened.
    const wsEndpoint = browser.wsEndpoint(); // ws://127.0.0.1:PORT/devtools/browser/...
    const port = Number(new URL(wsEndpoint).port);
    if (!port) return null;

    const runnerResult = await lighthouse(
      url,
      {
        port,
        output: 'json',
        logLevel: 'error',
        onlyCategories: ['accessibility'],
        // Reuse the existing browser; do not let Lighthouse launch its own.
      },
      undefined
    );

    if (!runnerResult || !runnerResult.lhr || !runnerResult.lhr.categories.accessibility) {
      return null;
    }
    const raw = runnerResult.lhr.categories.accessibility.score;
    if (raw === null || raw === undefined) return null;
    return Math.round(raw * 100);
  } catch (err) {
    console.warn(`   [lighthouse] skipped: ${err.message}`);
    return null;
  }
}

module.exports = { runLighthouse };
