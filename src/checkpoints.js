'use strict';

/**
 * The 16 checkpoints (WCAG 2.1 AA / EN 301 549).
 *
 * status semantics:
 *   'fail'   -> deterministically auto-detected violation
 *   'review' -> heuristic; MUST be worded as "needs manual verification",
 *               never asserted as a violation.
 *
 * `reviewOnly: true` means this checkpoint can only ever produce 'review'
 * findings (checkpoints 5, 8, 9, 13, 14). Checkpoint 15 is mixed: native
 * <video> without <track> is a 'fail', embedded YouTube/Vimeo is 'review'.
 *
 * `weight` is the severity weight subtracted from 100 when the category fails.
 * A 'review' category is counted at 40% of its weight (see score.js).
 */

const CHECKPOINTS = [
  {
    id: 1,
    key: 'alt-text',
    title: 'Missing / unhelpful alt text on product images',
    weight: 9,
    reviewOnly: false,
    axeRules: ['image-alt', 'role-img-alt', 'input-image-alt', 'area-alt', 'object-alt'],
  },
  {
    id: 2,
    key: 'contrast',
    title: 'Insufficient colour contrast',
    weight: 8,
    reviewOnly: false,
    axeRules: ['color-contrast'],
  },
  {
    id: 3,
    key: 'form-labels',
    title: 'Form inputs without labels (search, newsletter, checkout)',
    weight: 9,
    reviewOnly: false,
    axeRules: ['label', 'select-name', 'label-title-only', 'aria-input-field-name', 'form-field-multiple-labels'],
  },
  {
    id: 4,
    key: 'icon-names',
    title: 'Icon buttons / links with no accessible name (cart, menu, social)',
    weight: 9,
    reviewOnly: false,
    axeRules: ['button-name', 'link-name', 'aria-command-name', 'aria-toggle-field-name'],
  },
  {
    id: 5,
    key: 'focus-visible',
    title: 'No visible keyboard focus indicator',
    weight: 7,
    reviewOnly: true,
    axeRules: [],
  },
  {
    id: 6,
    key: 'keyboard-reach',
    title: 'Elements clickable but unreachable by keyboard',
    weight: 8,
    reviewOnly: false,
    axeRules: ['scrollable-region-focusable'],
  },
  {
    id: 7,
    key: 'heading-order',
    title: 'Broken heading hierarchy',
    weight: 5,
    reviewOnly: false,
    axeRules: ['heading-order', 'empty-heading', 'page-has-heading-one'],
  },
  {
    id: 8,
    key: 'carousels',
    title: 'Carousels: autoplay with no pause, unreachable slides',
    weight: 6,
    reviewOnly: true,
    axeRules: [],
  },
  {
    id: 9,
    key: 'focus-traps',
    title: 'Modals / cookie banners that trap or lose focus',
    weight: 7,
    reviewOnly: true,
    axeRules: [],
  },
  {
    id: 10,
    key: 'reflow',
    title: 'Layout breaks at 320px viewport (WCAG 1.4.10 reflow)',
    weight: 6,
    reviewOnly: false,
    axeRules: [],
  },
  {
    id: 11,
    key: 'lang',
    title: 'Missing / invalid lang attribute',
    weight: 4,
    reviewOnly: false,
    axeRules: ['html-has-lang', 'html-lang-valid', 'valid-lang', 'html-xml-lang-mismatch'],
  },
  {
    id: 12,
    key: 'link-text',
    title: 'Vague link text ("click here", "read more") or colour-only links',
    weight: 5,
    reviewOnly: false,
    axeRules: [],
  },
  {
    id: 13,
    key: 'form-errors',
    title: 'Form errors not announced to screen readers',
    weight: 6,
    reviewOnly: true,
    axeRules: [],
  },
  {
    id: 14,
    key: 'images-of-text',
    title: 'Images of text in promotional banners',
    weight: 4,
    reviewOnly: true,
    axeRules: [],
  },
  {
    id: 15,
    key: 'captions',
    title: 'Product videos without captions',
    weight: 5,
    reviewOnly: false, // native <video> without <track> is a hard fail; embedded is review
    axeRules: [],
  },
  {
    id: 16,
    key: 'statement',
    title: 'No accessibility statement published',
    weight: 10,
    reviewOnly: false,
    axeRules: [],
  },
];

const BY_KEY = Object.fromEntries(CHECKPOINTS.map((c) => [c.key, c]));

// Reverse map: axe rule id -> checkpoint key
const AXE_RULE_TO_KEY = {};
for (const cp of CHECKPOINTS) {
  for (const rule of cp.axeRules) {
    AXE_RULE_TO_KEY[rule] = cp.key;
  }
}

module.exports = { CHECKPOINTS, BY_KEY, AXE_RULE_TO_KEY };
