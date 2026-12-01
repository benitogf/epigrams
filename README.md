# epigrams

[![Tests](https://github.com/benitogf/epigrams/actions/workflows/test.yml/badge.svg)](https://github.com/benitogf/epigrams/actions/workflows/test.yml)

A local-first rich text editor with recoverable persistence using IndexedDB.

**[Open epigrams →](https://benitogf.github.io/epigrams/)** — the live GitHub Pages deployment.

## Features

- **Rich text editing** with Quill editor
- **Local persistence** - data stored in browser's IndexedDB
- **Separate documents** - create, rename and switch documents with isolated content, layout and recovery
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

Open **Documents** from the header's document name or the hamburger menu to create,
rename or switch documents. Each document has its own writing, paper layout, revision
checks, last nonempty snapshot and previous 20 saves. Switching saves pending edits
first; a failed save keeps the original editor open. Imports and image loading finish
before switching is enabled. Each tab remembers its selected document on refresh.

Existing single-document installations upgrade automatically: the current document
becomes **default**, with its content, images, layout, revisions and recovery history
preserved in one IndexedDB schema-upgrade transaction. No manual export/import is
required. After migration every document uses the same ID-based load/save/recovery
flow. Renaming changes the name, never the document ID. Damaged content is preserved
for recovery instead of silently replaced by a blank document.
The document store gets a new primary-key format and the old shared history store
is retired in that same atomic upgrade. Older cached app versions cannot write
singleton-shaped records or prune another document's recovery history. Temporary
migration stores are removed before the upgrade commits.

Open the hamburger menu beside the wordmark for backups, recovery and printing.
The page shortcut at the right opens **Page setup**, with a paper preview and
automatically saved settings. Dialogs support Escape and keyboard focus return.

Use **Export backup** to download the selected document's contents, including unsaved
changes; its name is included in the filename. **Import backup** validates the file
before asking to replace the selected document (the document keeps its name);
the previous saved version remains in **Recovery**. Backups contain embedded images;
images originally linked from another website retain their URL and need that host.
Imports accept epigrams version 1 JSON backups up to 50 MB, not arbitrary HTML, Word
files, or the raw diagnostic recovery export.

Saves write the current document and recovery history in one transaction. Failed
loads leave the editor read-only; failed saves remain visibly unsaved and can still
be exported. A stale tab cannot overwrite a newer save from another tab. Recovery
can restore or export individual versions; **Export recovery data** preserves only
the selected document's records, including unreadable records for diagnosis.
When the initial legacy import fails, that diagnostic export also includes the
original legacy records. Browser storage can still be cleared or lost, so
keep downloaded backups outside the browser.

Installations still using the original `c137` database have a one-time validated
import into **default** in `epigrams-documents`. Initialization is recorded atomically
with the imported document, so normal loads never fall back to legacy storage.
The original database is left intact. New saves use structured document records without a full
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
