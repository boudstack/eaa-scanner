'use strict';

/**
 * Custom page-context checks for the checkpoints that axe-core does not cover
 * (or only partially covers). Every function returns an array of raw findings:
 *   { key, status, detail, snippet, impact, selector? }
 *
 * `status` is either 'fail' (deterministic) or 'review' (heuristic — must be
 * worded as "needs manual verification" in the report).
 *
 * Functions that only read the DOM are bundled into runDomChecks (one
 * page.evaluate round-trip). Checks that need interaction (focus) or a viewport
 * change (reflow) are separate and driven from scanner.js.
 */

// -------- DOM-only checks (single page.evaluate) --------

/* eslint-disable */
function domCheckFn() {
  const TRUNC = 220;
  const findings = [];
  const snip = (el) => {
    if (!el) return '';
    let h = el.outerHTML || '';
    h = h.replace(/\s+/g, ' ').trim();
    return h.length > TRUNC ? h.slice(0, TRUNC) + '…' : h;
  };
  const accName = (el) => {
    // rough accessible name: aria-label, alt, title, or text content
    const al = el.getAttribute && el.getAttribute('aria-label');
    if (al && al.trim()) return al.trim();
    const t = (el.textContent || '').replace(/\s+/g, ' ').trim();
    if (t) return t;
    const title = el.getAttribute && el.getAttribute('title');
    if (title && title.trim()) return title.trim();
    return '';
  };
  const visible = (el) => {
    if (!el || !el.getBoundingClientRect) return false;
    const r = el.getBoundingClientRect();
    if (r.width < 2 || r.height < 2) return false;
    const s = getComputedStyle(el);
    return s.display !== 'none' && s.visibility !== 'hidden' && s.opacity !== '0';
  };

  // ---- Checkpoint 1 (custom): filename-like / unhelpful alt text ----
  const filenameRe = /\.(jpe?g|png|gif|webp|svg|bmp|tiff?)$/i;
  const imgLikeRe = /^(img[_-]?\d+|dsc[_-]?\d+|image[_-]?\d+|screenshot|photo[_-]?\d+|untitled)/i;
  let altCount = 0;
  document.querySelectorAll('img[alt]').forEach((img) => {
    if (altCount >= 12) return;
    const alt = (img.getAttribute('alt') || '').trim();
    if (!alt) return; // empty alt handled by axe image-alt
    if (filenameRe.test(alt) || imgLikeRe.test(alt)) {
      altCount++;
      findings.push({
        key: 'alt-text',
        status: 'fail',
        detail: `Image alt text looks like a file name rather than a description: "${alt}"`,
        snippet: snip(img),
        impact: 'serious',
        selector: img.getAttribute('data-eaa-sel') || null,
      });
    }
  });

  // ---- Checkpoint 6: clickable but not keyboard-reachable ----
  const nativeInteractive = new Set(['A', 'BUTTON', 'INPUT', 'SELECT', 'TEXTAREA', 'SUMMARY', 'OPTION']);
  const interactiveRoles = new Set(['button', 'link', 'tab', 'menuitem', 'checkbox', 'radio', 'switch', 'option']);
  let kbCount = 0;
  document.querySelectorAll('[onclick], [role]').forEach((el) => {
    if (kbCount >= 8) return;
    if (nativeInteractive.has(el.tagName)) return;
    const role = (el.getAttribute('role') || '').toLowerCase();
    const hasClick = el.hasAttribute('onclick');
    if (!hasClick && !interactiveRoles.has(role)) return;
    const ti = el.getAttribute('tabindex');
    const focusable = ti !== null && parseInt(ti, 10) >= 0;
    if (focusable) return;
    if (!visible(el)) return;
    kbCount++;
    findings.push({
      key: 'keyboard-reach',
      status: 'fail',
      detail:
        `Interactive element (${role ? 'role="' + role + '"' : 'onclick handler'}) is not a native control ` +
        `and has no tabindex, so keyboard users cannot reach it.`,
      snippet: snip(el),
      impact: 'serious',
      selector: el.getAttribute('data-eaa-sel') || null,
    });
  });

  // ---- Checkpoint 8: carousels (review) ----
  const carouselSel =
    '[class*="carousel" i],[class*="slider" i],[class*="swiper" i],[class*="slick" i],[class*="flickity" i],[data-autoplay]';
  const seenCarousel = new Set();
  document.querySelectorAll(carouselSel).forEach((el) => {
    if (seenCarousel.size >= 3) return;
    // skip nested duplicates
    let p = el.parentElement,
      nested = false;
    while (p) {
      if (seenCarousel.has(p)) {
        nested = true;
        break;
      }
      p = p.parentElement;
    }
    if (nested) return;
    if (!visible(el)) return;
    seenCarousel.add(el);
    const cls = (el.className || '').toString();
    const hasAutoplay =
      el.hasAttribute('data-autoplay') || /autoplay/i.test(cls) || /auto-play/i.test(cls);
    findings.push({
      key: 'carousels',
      status: 'review',
      detail:
        'A carousel/slider component was detected. Manual verification needed: confirm autoplay can be paused ' +
        'and every slide is reachable by keyboard.' + (hasAutoplay ? ' (autoplay attribute present)' : ''),
      snippet: snip(el),
      impact: 'moderate',
      selector: el.getAttribute('data-eaa-sel') || null,
    });
  });

  // ---- Checkpoint 9: cookie banners / modal overlays (review) ----
  let overlayCount = 0;
  document.querySelectorAll('div,section,aside').forEach((el) => {
    if (overlayCount >= 3) return;
    const s = getComputedStyle(el);
    if (s.position !== 'fixed' && s.position !== 'sticky') return;
    const z = parseInt(s.zIndex, 10);
    if (!(z >= 100)) return;
    if (!visible(el)) return;
    const txt = (el.textContent || '').toLowerCase();
    const looksBanner =
      /cookie|consent|gdpr|privacy|subscribe|newsletter|sign up/.test(txt) ||
      /modal|dialog|popup/i.test((el.className || '').toString());
    if (!looksBanner) return;
    const role = (el.getAttribute('role') || '').toLowerCase();
    const hasDialog = role === 'dialog' || role === 'alertdialog' || el.hasAttribute('aria-modal');
    if (hasDialog) return; // properly marked up, skip
    overlayCount++;
    findings.push({
      key: 'focus-traps',
      status: 'review',
      detail:
        'An overlay/banner (cookie, consent or promo) is missing role="dialog"/aria-modal. Manual verification ' +
        'needed: confirm keyboard focus is managed correctly and not lost or trapped.',
      snippet: snip(el),
      impact: 'serious',
      selector: el.getAttribute('data-eaa-sel') || null,
    });
  });

  // ---- Checkpoint 12: vague link text / colour-only links ----
  const vague = ['click here', 'read more', 'more', 'here', 'learn more', 'details', 'continue', 'this', 'link', 'go'];
  let linkCount = 0;
  document.querySelectorAll('a[href]').forEach((a) => {
    if (linkCount >= 10) return;
    if (!visible(a)) return;
    const hasImg = a.querySelector('img');
    const name = accName(a).toLowerCase();
    if (!name && !hasImg) return;
    if (name && vague.includes(name)) {
      linkCount++;
      findings.push({
        key: 'link-text',
        status: 'fail',
        detail: `Link text "${accName(a)}" is not descriptive out of context.`,
        snippet: snip(a),
        impact: 'moderate',
        selector: a.getAttribute('data-eaa-sel') || null,
      });
    }
  });

  // ---- Checkpoint 13: form error announcement wiring (review) ----
  const forms = Array.from(document.querySelectorAll('form')).filter(visible);
  if (forms.length) {
    const hasLive =
      document.querySelector('[aria-live],[role="alert"],[role="status"]') !== null;
    const hasInvalidWiring = document.querySelector('[aria-invalid],[aria-errormessage],[aria-describedby]') !== null;
    if (!hasLive && !hasInvalidWiring) {
      findings.push({
        key: 'form-errors',
        status: 'review',
        detail:
          `${forms.length} form(s) found with no aria-live/role="alert" region and no aria-invalid/aria-describedby ` +
          'wiring. Manual verification needed: confirm validation errors are announced to screen readers.',
        snippet: snip(forms[0]),
        impact: 'serious',
        selector: forms[0].getAttribute('data-eaa-sel') || null,
      });
    }
  }

  // ---- Checkpoint 14: images of text in promo banners (review) ----
  const bannerSel = '[class*="hero" i],[class*="banner" i],[class*="promo" i],[class*="slide" i],[class*="feature" i]';
  let botCount = 0;
  document.querySelectorAll(bannerSel).forEach((container) => {
    if (botCount >= 3) return;
    if (!visible(container)) return;
    // large img inside, or a large background image
    const imgs = Array.from(container.querySelectorAll('img')).filter((img) => {
      const r = img.getBoundingClientRect();
      return r.width >= 300 && r.height >= 150;
    });
    let target = imgs[0] || null;
    if (!target) {
      const bg = getComputedStyle(container).backgroundImage;
      const r = container.getBoundingClientRect();
      if (bg && bg !== 'none' && /url\(/.test(bg) && r.width >= 300 && r.height >= 150) {
        target = container;
      }
    }
    if (!target) return;
    botCount++;
    findings.push({
      key: 'images-of-text',
      status: 'review',
      detail:
        'A large promotional banner image was found. Manual verification needed: if it contains text baked into ' +
        'the image, that text is invisible to screen readers and does not scale.',
      snippet: snip(target),
      impact: 'moderate',
      selector: target.getAttribute('data-eaa-sel') || null,
    });
  });

  // ---- Checkpoint 15: videos without captions ----
  let vidCount = 0;
  document.querySelectorAll('video').forEach((v) => {
    if (vidCount >= 3) return;
    const tracks = v.querySelectorAll('track[kind="captions"],track[kind="subtitles"]');
    if (tracks.length === 0) {
      vidCount++;
      findings.push({
        key: 'captions',
        status: 'fail',
        detail: 'A native <video> element has no <track kind="captions"> element, so it provides no captions.',
        snippet: snip(v),
        impact: 'serious',
        selector: v.getAttribute('data-eaa-sel') || null,
      });
    }
  });
  document.querySelectorAll('iframe[src]').forEach((f) => {
    if (vidCount >= 6) return;
    const src = f.getAttribute('src') || '';
    if (/youtube\.com|youtu\.be|vimeo\.com|player\.vimeo/i.test(src)) {
      vidCount++;
      findings.push({
        key: 'captions',
        status: 'review',
        detail:
          'An embedded video (YouTube/Vimeo) was found. Manual verification needed: confirm captions are available ' +
          'and enabled for this video.',
        snippet: snip(f),
        impact: 'moderate',
        selector: f.getAttribute('data-eaa-sel') || null,
      });
    }
  });

  // ---- Checkpoint 16: candidate accessibility-statement links (verified in Node) ----
  const statementLinks = [];
  document.querySelectorAll('a[href]').forEach((a) => {
    const txt = (a.textContent || '').toLowerCase();
    const href = a.getAttribute('href') || '';
    if (/accessibilit/i.test(txt) || /accessibilit/i.test(href)) {
      statementLinks.push(a.href);
    }
  });

  return { findings, statementLinks: [...new Set(statementLinks)] };
}
/* eslint-enable */

/**
 * Tag every element with a stable selector attribute so we can screenshot it
 * later from Node. Runs before domCheckFn so findings can carry a selector.
 */
async function tagElements(page) {
  await page.evaluate(() => {
    let i = 0;
    const sel =
      'img,a,button,input,select,textarea,video,iframe,[role],[onclick],' +
      '[class*="carousel" i],[class*="slider" i],[class*="hero" i],[class*="banner" i],form,div,section,aside';
    document.querySelectorAll(sel).forEach((el) => {
      if (!el.getAttribute('data-eaa-sel')) {
        el.setAttribute('data-eaa-sel', 'eaa-' + i++);
      }
    });
  });
}

async function runDomChecks(page) {
  await tagElements(page);
  return page.evaluate(domCheckFn);
}

// -------- Focus indicator heuristic (checkpoint 5) --------
async function runFocusCheck(page) {
  // Sample focusable elements, focus each, and see if any visible style changes.
  const result = await page.evaluate(() => {
    const sample = Array.from(
      document.querySelectorAll('a[href], button, input:not([type="hidden"])')
    )
      .filter((el) => {
        const r = el.getBoundingClientRect();
        const s = getComputedStyle(el);
        return r.width > 2 && r.height > 2 && s.visibility !== 'hidden' && s.display !== 'none';
      })
      .slice(0, 12);

    const key = (el) => {
      const s = getComputedStyle(el);
      return [s.outlineStyle, s.outlineWidth, s.outlineColor, s.boxShadow, s.borderColor, s.backgroundColor].join('|');
    };

    let tested = 0;
    let changed = 0;
    let firstUnchanged = null;
    for (const el of sample) {
      const before = key(el);
      el.focus();
      const after = key(el);
      tested++;
      if (before !== after) changed++;
      else if (!firstUnchanged) firstUnchanged = el.outerHTML;
      el.blur && el.blur();
    }
    return { tested, changed, firstUnchanged };
  });

  const findings = [];
  if (result.tested >= 3 && result.changed === 0) {
    let s = (result.firstUnchanged || '').replace(/\s+/g, ' ').trim();
    if (s.length > 220) s = s.slice(0, 220) + '…';
    findings.push({
      key: 'focus-visible',
      status: 'review',
      detail:
        `Focused a sample of ${result.tested} links/buttons and detected no change in outline, box-shadow or ` +
        'border on any of them. Manual verification needed: confirm a visible keyboard focus indicator exists.',
      snippet: s,
      impact: 'serious',
      selector: null,
    });
  }
  return findings;
}

// -------- Reflow at 320px (checkpoint 10) --------
async function runReflowCheck(page) {
  const original = page.viewport();
  await page.setViewport({ width: 320, height: 720, deviceScaleFactor: 1 });
  // give layout a moment to settle
  await new Promise((r) => setTimeout(r, 400));
  const res = await page.evaluate(() => {
    const doc = document.documentElement;
    const overflow = doc.scrollWidth - window.innerWidth;
    let culprit = null;
    if (overflow > 5) {
      // find a wide element to name in the report
      const els = document.querySelectorAll('body *');
      for (const el of els) {
        const r = el.getBoundingClientRect();
        if (r.right > window.innerWidth + 5 && r.width > 50) {
          culprit = el.outerHTML;
          break;
        }
      }
    }
    return { overflow, innerWidth: window.innerWidth, scrollWidth: doc.scrollWidth, culprit };
  });
  if (original) await page.setViewport(original);

  const findings = [];
  if (res.overflow > 5) {
    let s = (res.culprit || '').replace(/\s+/g, ' ').trim();
    if (s.length > 220) s = s.slice(0, 220) + '…';
    findings.push({
      key: 'reflow',
      status: 'fail',
      detail:
        `At a 320px viewport the page content is ${res.scrollWidth}px wide, forcing horizontal scrolling ` +
        `(${res.overflow}px overflow). This fails WCAG 1.4.10 Reflow.`,
      snippet: s,
      impact: 'serious',
      selector: null,
    });
  }
  return findings;
}

module.exports = { runDomChecks, runFocusCheck, runReflowCheck };
