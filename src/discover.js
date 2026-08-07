'use strict';

/**
 * Auto-discover one collection page and one product page from the homepage.
 * Supports Shopify (/collections/x, /products/x) and WooCommerce
 * (/product-category/, /shop/, /product/). Runs entirely in the page context.
 */
async function discoverPages(page, homeUrl) {
  const origin = new URL(homeUrl).origin;

  const links = await page.evaluate(() => {
    const out = [];
    document.querySelectorAll('a[href]').forEach((a) => {
      const href = a.getAttribute('href');
      if (href) out.push(href);
    });
    return out;
  });

  // Normalise to absolute same-origin URLs, drop obvious junk.
  const abs = [];
  for (const href of links) {
    let u;
    try {
      u = new URL(href, homeUrl);
    } catch {
      continue;
    }
    if (u.origin !== origin) continue;
    u.hash = '';
    abs.push(u.href);
  }
  const unique = [...new Set(abs)];

  const isCollection = (u) =>
    /\/collections\/[^/?#]+/i.test(u) ||
    /\/product-category\/[^/?#]+/i.test(u) ||
    /\/shop(\/|$|\?)/i.test(u);

  const isProduct = (u) =>
    /\/products\/[^/?#]+/i.test(u) || /\/product\/[^/?#]+/i.test(u);

  // Exclude collection "all" / cart / account style noise for the collection pick
  const badCollection = (u) =>
    /\/collections\/(all|frontpage)(\/|$|\?)/i.test(u);

  const collection =
    unique.find((u) => isCollection(u) && !badCollection(u)) ||
    unique.find((u) => isCollection(u)) ||
    null;

  const product = unique.find((u) => isProduct(u)) || null;

  return { collection, product };
}

module.exports = { discoverPages };
