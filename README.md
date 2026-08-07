# EAA Scanner

Scans an e-commerce storefront for accessibility problems and turns the result
into a branded PDF a non-technical decision-maker can actually read.

Built with **Puppeteer + axe-core + Lighthouse**. No SaaS account, no API key,
no data leaves your machine.

---

## Why this exists

The European Accessibility Act applies to consumer e-commerce in the EU from
**June 2025**. Most mid-sized storefronts have never been audited, and the
agencies selling audits open the conversation with a generic PDF that says
nothing specific about the store.

So the pitch has an obvious shape: *show them their own broken checkout button
before you ask for a meeting.* This tool produces that artifact in about two
minutes per store, and a ranked list when you point it at a whole prospect list.

It is a sales-engineering tool that happens to be an accessibility scanner. That
framing drove every design decision below, including the uncomfortable ones.

## The constraint that shaped everything

**These reports go to people who did not ask for them.** A cold prospect who
receives a document overstating their legal exposure is entitled to be angry,
and they should be. So the tool is built to be defensible rather than alarming:

- Every finding is either **`fail`** (a machine detected it deterministically)
  or **`review`** (a heuristic noticed something a human must confirm).
- `review` findings are always worded **"needs manual verification"** in the
  output. They are never counted as violations.
- The snapshot score is an **internal prioritisation number**, labelled as such.
  It is not a compliance metric and the report says so.
- Nothing in the output promises compliance, claims certification, or offers
  legal advice. There is a disclaimer on every page.

Six of the sixteen checkpoints can only ever be heuristic. Marking them as
verified would have made the reports more persuasive and the tool worthless.

## What it produces

For each store, in `out/<domain>/`:

| file | contents |
|---|---|
| `<domain>.pdf` | the branded A4 report — score, per-checkpoint breakdown, annotated screenshots of real failing elements, closing offer |
| `findings.json` | every finding with selector, status, checkpoint mapping and Lighthouse score |
| `shots/` | the cropped element screenshots embedded in the PDF |

The screenshots are the point. "Your site has contrast issues" is ignorable;
a cropped picture of *their* grey-on-white "Add to cart" button is not.

## Quick start

```bash
git clone https://github.com/boudstack/eaa-scanner.git
cd eaa-scanner
npm install
```

The install downloads a bundled Chromium (shared by Puppeteer and Lighthouse),
so it is a large first install and instant afterwards.

```bash
cp config.example.json config.json     # your brand name, colour, offer
node src/index.js scan https://store.com "Brand Name"
```

The report lands in `out/store.com/`.

### Or use the local web UI

```bash
npm run ui
```

Opens at `http://127.0.0.1:4321`: a field to scan one store, a button to run the
whole list, and a table of every report you have generated. On Windows,
double-clicking **`Start EAA Tool.bat`** does the same thing.

4321 is a well-used dev-server port, so it is overridable, and `--no-open`
suppresses the browser tab:

```bash
PORT=4330 node src/server.js --no-open
```

**Security model:** the server binds to `127.0.0.1` only — reachable from that
machine and nothing else, which is why it has no login. Don't change the bind
address to `0.0.0.0` without adding authentication first. The one comment in
`server.js` that matters says exactly this.

### Windows note

If `npm run ...` fails with `npm.ps1 ... l'exécution de scripts est désactivée`,
PowerShell's execution policy is blocking npm's shim. Call Node directly — same
result, no settings to change:

```powershell
node src/index.js scan https://store.com "Brand Name"
```

## How it works

1. **Discover.** Load the homepage, then find one collection/category page and
   one product page from the site's own navigation. Three pages is the point
   where a storefront's templates are covered — homepage, listing, detail —
   without the scan turning into a crawl.
2. **Scan.** Inject `axe-core` and run it in-page, then apply custom checks for
   the things axe cannot see (reflow at 320px, focus visibility, carousels,
   focus traps, images of text, whether an accessibility statement exists).
3. **Score.** Map every result onto 16 checkpoints drawn from WCAG 2.1 AA and
   EN 301 549, weighted by how much each one actually costs a shopper.
4. **Capture.** Screenshot the offending element, cropped and padded, for the
   worst few instances per checkpoint.
5. **Render.** Build the report as HTML and print it to PDF through the same
   headless Chromium that did the scanning — no PDF library, no font embedding
   problems, and the report is styleable with ordinary CSS.

### One implementation note worth reading

axe is injected via `axe-core`'s `.source` and executed with
`page.evaluate(axe.run)` directly, **not** through `@axe-core/puppeteer`. The
official wrapper has a one-second `assertFrameReady` gate that spuriously fails
on exactly the population this tool targets: heavy, janky, third-party-script-
laden commercial storefronts. The wrapper is better engineered; it just fails on
the sites that matter here.

## The 16 checkpoints

| # | checkpoint | type |
|---|---|---|
| 1 | Missing or unhelpful alt text (including filename-like alt) | fail |
| 2 | Colour contrast | fail |
| 3 | Unlabelled form inputs | fail |
| 4 | Icon buttons and links with no accessible name | fail |
| 5 | No visible keyboard focus | review |
| 6 | Clickable but not keyboard-reachable | fail |
| 7 | Broken heading hierarchy | fail |
| 8 | Carousels | review |
| 9 | Modal and cookie-banner focus traps | review |
| 10 | Reflow at 320px | fail |
| 11 | Missing or invalid `lang` | fail |
| 12 | Vague link text | fail |
| 13 | Form errors not announced | review |
| 14 | Images of text in banners | review |
| 15 | Videos without captions | native = fail, embedded = review |
| 16 | No accessibility statement | fail |

## Scoring

`100 − Σ(weight)` across non-passing checkpoints, floored at 0. A `review`
counts at **40%** of its weight, because a heuristic should never cost a store
as much as a proven defect.

Weights: accessibility statement 10 · alt text, form labels, icon names 9 ·
contrast, keyboard reachability 8 · focus visibility, focus traps 7 ·
carousels, reflow, form errors 6 · headings, link text, captions 5 ·
`lang`, images of text 4.

The weights encode a judgement about shopper impact, not legal severity. They
are opinionated on purpose and easy to change in `src/score.js`.

## Batch mode

```bash
cp stores.example.csv stores.csv       # url,brand — header optional
node src/index.js batch                # or: batch --fast to skip Lighthouse
```

Writes one report per store and appends `out/summary.csv` with a column per
checkpoint. Sort ascending by `score` to get a worst-first outreach list.

**Resumable.** Re-running skips any domain already in `summary.csv`, so an
interrupted batch of 200 stores continues where it stopped. Stores that block
headless browsers (Cloudflare and friends) are recorded as `ERROR (blocked)` and
skipped rather than retried.

Verified end to end against live production storefronts on both Shopify and
WooCommerce, including sites heavy enough to defeat naive scanners.

## What it deliberately does not do

- **It is not a conformance audit.** Three pages is a sample. Real conformance
  work means the whole journey, assistive technology, and human testers.
- **It does not test with a screen reader.** Nothing automated does, whatever
  the marketing says.
- **It does not fix anything.** Detection only.
- **It cannot judge whether alt text is *good*** — only whether it exists and
  isn't obviously a filename.

Roughly a third of WCAG 2.1 AA is machine-testable at all. This tool is honest
about being a triage instrument, which is the only thing that makes it usable
for outreach.

## Configuration

`config.json` (gitignored — copy from `config.example.json`):

| field | meaning |
|---|---|
| `brandName`, `tagline`, `website`, `email` | your identity in the report header and closing box |
| `accentColor` | hex colour used throughout the report |
| `sprintOffer` | the one-line offer in the closing box |
| `footerDisclaimer` | small print on every page |
| `toolCredit` | `false` removes the "Generated with EAA Scanner" line from reports |

`config.json` and `stores.csv` are both gitignored so your branding, your email
and your prospect list never end up in a commit. The tool falls back to the
`.example` files so a fresh clone runs without any setup.

## Who built this

I'm **Oussama Boudmarh**. I spend most of my time on partnerships and paid media
— six years opening markets across Germany, France and Southeast Asia — and I
build the tools that job keeps needing.

This one came out of a specific frustration: the European Accessibility Act made
accessibility a commercial conversation, and I could not find a way to open that
conversation with a prospect that was both fast and honest. So I wrote one.

[boudmarh.com](https://boudmarh.com) · [LinkedIn](https://linkedin.com/in/boudmarh)

If you use this on real stores I'd genuinely like to hear what broke.

## Licence

MIT — see [LICENSE](LICENSE). Use it commercially, fork it, rebrand the reports.

The generated PDFs carry a small "Generated with EAA Scanner" line. Setting
`"toolCredit": false` removes it, and the licence lets you do that without
asking. It's there because attribution that has to be enforced isn't worth
having.
