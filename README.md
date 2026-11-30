# epigrams

[![Tests](https://github.com/benitogf/epigrams/actions/workflows/test.yml/badge.svg)](https://github.com/benitogf/epigrams/actions/workflows/test.yml)

A local-first rich text editor with recoverable persistence using IndexedDB.

**[Open epigrams →](https://benitogf.github.io/epigrams/)** — the live GitHub Pages deployment.

## Features

- **Rich text editing** with Quill editor
- **Local persistence** - data stored in browser's IndexedDB
- **Portable backups** - export/import JSON with text, formatting, embedded images and page layout
- **Recovery history** - previous 20 saves plus a separate last nonempty save
- **Page layout** - centered A4, Letter or Legal paper with orientation and margin controls
- **Dark-mode printing** - matching text/background colors and selected paper dimensions
- **Dark theme** interface
- **Offline-capable** - works without internet connection

## Development

```bash
# Install dependencies
npm install

# Start dev server at localhost:5173
npm run dev

# Build for production (outputs to docs/)
npm run build

# Run unit tests
npm run test

# Install browsers and run E2E tests
npx playwright install chromium firefox
npm run test:e2e
```

## Tech Stack

- **Vite** - Build tool
- **React 18** - UI framework
- **Quill 2** - Rich text editor
- **Dexie** - IndexedDB wrapper
- **Vitest** - Unit testing
- **Playwright** - E2E testing

## Backups and recovery

Open the hamburger menu beside the wordmark for backups, recovery and printing.
The page shortcut at the right opens **Page setup**, with a paper preview and
automatically saved settings. Dialogs support Escape and keyboard focus return.

Use **Export backup** to download the current editor contents, including unsaved
changes. **Import backup** validates the file before asking to replace the document;
the previous saved version remains in **Recovery**. Backups contain embedded images;
images originally linked from another website retain their URL and need that host.
Imports accept epigrams version 1 JSON backups up to 50 MB, not arbitrary HTML, Word
files, or the raw diagnostic recovery export.

Saves write the current document and recovery history in one transaction. Failed
loads leave the editor read-only; failed saves remain visibly unsaved and can still
be exported. A stale tab cannot overwrite a newer save from another tab. Recovery
can restore or export individual versions; **Export recovery data** also preserves
unreadable records for diagnosis. Browser storage can still be cleared or lost, so
keep downloaded backups outside the browser.

Existing documents are read from the original `c137` database without cleanup or
deletion, then copied to `epigrams-documents` on successful validation. The original
database is left intact. New saves use structured document records without a full
content index, avoiding the old index growth. New records and JSON exports are not
encrypted; the old application's fixed public encryption key was not a privacy
boundary either. No document content is uploaded by the app.

## Layout and PDF

The desktop editor shows a centered, paper-width document with the chosen margins.
Numbered page guides mark approximate boundaries in the margins without changing
your text. In **Page setup → Editor view**, choose **Continuous** to hide them.
This view preference stays on this browser and does not change backups or printing.
Mobile screens use a fluid editing width with guides scaled to the available space.
The browser paginates the document when printing; guides are not an exact live print
preview, especially around images, headings and long paragraphs.

Choose paper, orientation and margins, then **Print / PDF**. In the browser dialog,
enable **Background graphics**, disable headers/footers, use 100% scale and the
document's paper size. Printing preserves the dark background, text colors and
highlights. Browser/printer settings can override CSS page size and backgrounds.

## Deployed updates

Online navigation bypasses the browser's HTTP cache for the latest page. Refresh to load a new
deployment without clearing browser storage. New service workers activate without
reloading an open editor and prepare matching offline HTML alongside cached assets.
The update mechanism never clears document databases. An older installed worker
may need an additional refresh after this first update finishes installing.

`npm run build && node scripts/test-deployment.mjs` checks changed deployment assets,
refresh, offline fallback and document preservation against a real build.
