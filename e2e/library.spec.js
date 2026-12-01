import { test, expect } from '@playwright/test'

async function start(page) {
  await page.goto('/')
  await expect(page.getByRole('status')).toHaveText('Saved')
}

async function openLibrary(page) {
  await page.getByRole('button', { name: 'Open documents', exact: true }).click()
  return page.getByRole('dialog', { name: 'Documents', exact: true })
}

async function create(page, name) {
  const library = await openLibrary(page)
  await library.getByLabel('New document', { exact: true }).fill(name)
  await library.getByRole('button', { name: 'Create document', exact: true }).click()
  await expect(library).toHaveCount(0)
  await expect(page.getByRole('button', { name: 'Open documents', exact: true })).toContainText(name)
}

async function select(page, name) {
  const library = await openLibrary(page)
  await library.getByRole('button', { name: `Open ${name}`, exact: true }).click()
  await expect(library).toHaveCount(0)
}

async function exportBackup(page, action = 'Export backup') {
  await page.getByRole('button', { name: 'Open document menu' }).click()
  if (action === 'Export recovery data') await page.getByRole('button', { name: 'Recovery', exact: true }).click()
  const downloading = page.waitForEvent('download')
  await page.getByRole('button', { name: action, exact: true }).click()
  const download = await downloading
  const chunks = []
  for await (const chunk of await download.createReadStream()) chunks.push(chunk)
  return { name: download.suggestedFilename(), data: JSON.parse(Buffer.concat(chunks).toString()) }
}

test('upgrades the existing single document into default with its recovery history', async ({ page }) => {
  await start(page)
  await page.evaluate(async () => {
    const { documentStore } = await import('/src/lib/documentStore.js')
    await documentStore.delete()
    const old = new documentStore.constructor('epigrams-documents')
    old.version(1).stores({ documents: 'id', history: '++id' })
    const document = { delta: { ops: [{ insert: 'Migrated writing\n', attributes: { bold: true } }] }, layout: { paper: 'letter', orientation: 'landscape', margin: 'wide' } }
    await old.documents.bulkPut([
      { id: 'current', revision: 7, document, savedAt: '2026-01-01T00:00:00Z' },
      { id: 'last-nonempty', revision: 7, document, savedAt: '2026-01-01T00:00:00Z' },
    ])
    await old.history.add({ revision: 6, document: { ...document, delta: { ops: [{ insert: 'Earlier migrated writing\n' }] } }, savedAt: '2025-12-31T00:00:00Z' })
    old.close()
  })
  await page.reload()
  await expect(page.getByRole('status')).toHaveText('Saved')
  await expect(page.getByRole('button', { name: 'Open documents', exact: true })).toContainText('default')
  await expect(page.locator('.ql-editor strong')).toHaveText('Migrated writing')
  await expect(page.getByRole('button', { name: 'Page setup', exact: true })).toContainText('LETTER')
  const recovery = await exportBackup(page, 'Export recovery data')
  expect(recovery.data.documents).toHaveLength(1)
  expect(recovery.data.documents[0]).toMatchObject({ documentId: 'default', name: 'default', revision: 7 })
  expect(recovery.data.history[0]).toMatchObject({ documentId: 'default', revision: 6 })
  await page.reload()
  const library = await openLibrary(page)
  await expect(library.locator('.document-entry')).toHaveCount(1)
  const oldClientRejected = await page.evaluate(async () => {
    const { documentStore } = await import('/src/lib/documentStore.js')
    const old = new documentStore.constructor('epigrams-documents')
    old.version(1).stores({ documents: 'id', history: '++id' })
    try {
      await old.documents.get('current')
      await old.transaction('rw', old.documents, old.history, async () => {
        await old.documents.put({ id: 'current', revision: 1, document: { delta: { ops: [{ insert: 'Old app write\n' }] }, layout: { paper: 'a4', orientation: 'portrait', margin: 'normal' } } })
        await old.history.clear()
      })
      return false
    } catch { return true } finally { old.close() }
  })
  expect(oldClientRejected).toBe(true)
  await page.reload()
  await expect(page.getByRole('status')).toHaveText('Saved')
  await expect(page.locator('.ql-editor strong')).toHaveText('Migrated writing')
})

test('creates, renames and switches documents, flushing edits and keeping layout, undo and backups isolated', async ({ page }) => {
  await start(page)
  const editor = page.locator('.ql-editor')
  await editor.fill('Original default document')
  await create(page, 'Travel')
  await expect(editor).toHaveText('')
  await editor.press('ControlOrMeta+z')
  await expect(editor).toHaveText('')
  await editor.fill('Travel notes saved on switching')
  await page.getByRole('button', { name: 'Page setup', exact: true }).click()
  await page.getByRole('combobox', { name: 'Paper', exact: true }).selectOption('legal')
  await page.getByRole('button', { name: 'Done' }).click()
  await select(page, 'default')
  await expect(editor).toHaveText('Original default document')
  await expect(page.getByRole('button', { name: 'Page setup', exact: true })).toContainText('A4')
  await select(page, 'Travel')
  await expect(editor).toHaveText('Travel notes saved on switching')
  await expect(page.getByRole('button', { name: 'Page setup', exact: true })).toContainText('LEGAL')
  await page.reload()
  await expect(editor).toHaveText('Travel notes saved on switching')
  const library = await openLibrary(page)
  await library.getByRole('button', { name: 'Rename Travel' }).click()
  await library.getByLabel('Document name', { exact: true }).fill('Journeys')
  await library.getByRole('button', { name: 'Save name' }).click()
  await expect(library.getByRole('button', { name: 'Open Journeys' })).toBeVisible()
  await library.getByLabel('New document', { exact: true }).fill('DEFAULT')
  await library.getByRole('button', { name: 'Create document' }).click()
  await expect(library.getByRole('alert')).toContainText('already exists')
  await library.getByRole('button', { name: 'Close documents' }).click()
  const exported = await exportBackup(page)
  expect(exported.name).toContain('Journeys')
  expect(exported.data.document.delta.ops[0].insert).toContain('Travel notes')
  const recovery = await exportBackup(page, 'Export recovery data')
  expect(JSON.stringify(recovery.data)).not.toContain('Original default')
  expect(recovery.data.documents[0].name).toBe('Journeys')
})

test('failed saves block document switching and preserve the unsaved editor', async ({ page }) => {
  await start(page)
  await create(page, 'Other')
  await page.locator('.ql-editor').fill('Other document')
  await select(page, 'default')
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    window.restoreDocumentWrites = () => { IDBObjectStore.prototype.put = put }
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'documents') throw new DOMException('Storage quota exceeded', 'QuotaExceededError')
      return put.apply(this, args)
    }
  })
  await page.locator('.ql-editor').fill('Unsaved default writing')
  const library = await openLibrary(page)
  await library.getByRole('button', { name: 'Open Other', exact: true }).click()
  await expect(library.getByRole('alert')).toContainText('Storage quota exceeded')
  await expect(page.locator('.ql-editor')).toHaveText('Unsaved default writing')
  await expect(page.getByRole('button', { name: 'Open documents', exact: true })).toContainText('default')
  await page.evaluate(() => window.restoreDocumentWrites())
  await library.getByRole('button', { name: 'Open Other', exact: true }).click()
  await expect(page.locator('.ql-editor')).toHaveText('Other document')
  await select(page, 'default')
  await expect(page.locator('.ql-editor')).toHaveText('Unsaved default writing')
})

test('different documents save independently across tabs while same-document stale saves are rejected', async ({ page, context }) => {
  await start(page)
  await create(page, 'Other')
  const other = await context.newPage()
  await start(other)
  await page.locator('.ql-editor').fill('Other tab document')
  await other.locator('.ql-editor').fill('Default tab document')
  await expect(page.getByRole('status')).toHaveText('Saved')
  await expect(other.getByRole('status')).toHaveText('Saved')
  await select(page, 'default')
  await expect(page.locator('.ql-editor')).toHaveText('Default tab document')
  await page.locator('.ql-editor').fill('Newer default revision')
  await expect(page.getByRole('status')).toHaveText('Saved')
  await other.locator('.ql-editor').fill('Stale default changes')
  await expect(other.getByRole('alert')).toContainText('Another tab saved')
  await select(page, 'Other')
  await expect(page.locator('.ql-editor')).toHaveText('Other tab document')
})

test('a damaged selected document opens read-only and restores only its own content', async ({ page }) => {
  await start(page)
  await page.locator('.ql-editor').fill('Recover default only')
  await create(page, 'Healthy')
  await page.locator('.ql-editor').fill('Healthy document')
  await expect(page.getByRole('status')).toHaveText('Saved')
  await page.evaluate(async () => {
    const { documentStore } = await import('/src/lib/documentStore.js')
    await documentStore.documents.update('default', { document: { broken: true } })
  })
  await select(page, 'default')
  await expect(page.locator('.ql-editor')).toHaveAttribute('contenteditable', 'false')
  await expect(page.locator('.ql-editor')).toHaveText('')
  await page.getByRole('button', { name: 'Open document menu' }).click()
  await page.getByRole('button', { name: 'Recovery', exact: true }).click()
  page.once('dialog', dialog => dialog.accept())
  await page.locator('.recovery-panel li').filter({ hasText: 'Last nonempty save' }).getByRole('button', { name: 'Restore', exact: true }).click()
  await expect(page.locator('.ql-editor')).toHaveText('Recover default only')
  await select(page, 'Healthy')
  await expect(page.locator('.ql-editor')).toHaveText('Healthy document')
})

test('document picker fits mobile screens and blocks switching during an import', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 740 })
  await start(page)
  await create(page, 'A long document name that should wrap instead of overflowing')
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360)
  const library = await openLibrary(page)
  expect(await library.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true)
  await library.getByRole('button', { name: 'Close documents' }).click()
  await page.evaluate(() => {
    const read = File.prototype.text
    File.prototype.text = function () { return new Promise(resolve => { window.finishImport = () => read.call(this).then(resolve) }) }
  })
  page.once('dialog', dialog => dialog.accept())
  await page.getByLabel('Import backup file').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ format: 'epigrams', version: 1, document: { delta: { ops: [{ insert: 'Imported only here\n' }] }, layout: { paper: 'a4', orientation: 'portrait', margin: 'normal' } } })) })
  await expect(page.getByRole('button', { name: 'Open documents', exact: true })).toBeDisabled()
  await page.evaluate(() => window.finishImport())
  await expect(page.locator('.ql-editor')).toHaveText('Imported only here')
  await select(page, 'default')
  await expect(page.locator('.ql-editor')).toHaveText('')
})

test('an image still being read cannot land in a different document after switching', async ({ page }) => {
  await start(page)
  await create(page, 'Other')
  await select(page, 'default')
  await page.locator('.ql-editor').click()
  await page.evaluate(() => {
    const read = FileReader.prototype.readAsDataURL
    FileReader.prototype.readAsDataURL = function (file) { window.finishImage = () => read.call(this, file) }
    const bytes = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='), character => character.charCodeAt(0))
    const files = new DataTransfer()
    files.items.add(new File([bytes], 'pixel.png', { type: 'image/png' }))
    const event = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'clipboardData', { value: files })
    document.querySelector('.ql-editor').dispatchEvent(event)
  })
  await expect(page.getByRole('button', { name: 'Open documents', exact: true })).toBeDisabled()
  await page.evaluate(() => window.finishImage())
  await expect(page.locator('.ql-editor img')).toHaveCount(1)
  await select(page, 'Other')
  await expect(page.locator('.ql-editor img')).toHaveCount(0)
  await select(page, 'default')
  await expect(page.locator('.ql-editor img')).toHaveCount(1)
})
