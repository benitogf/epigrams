import { test, expect } from '@playwright/test'

const pixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='
const backup = {
  format: 'epigrams', version: 1,
  document: {
    delta: { ops: [{ insert: 'A portable note', attributes: { bold: true, color: '#ff9900' } },
      { insert: '\n' }, { insert: { image: pixel } }, { insert: '\n' }] },
    layout: { paper: 'letter', orientation: 'landscape', margin: 'narrow' },
  },
}

async function openEditor(page) {
  await page.goto('/')
  await expect(page.getByRole('status')).toHaveText('Saved')
}

async function importBackup(page, value = backup) {
  page.once('dialog', dialog => dialog.accept())
  await page.getByLabel('Import backup file').setInputFiles({ name: 'backup.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(value)) })
  await expect(page.getByRole('status')).toHaveText('Saved')
  await expect(page.locator('.ql-editor')).toContainText('A portable note')
}

async function readDownload(download) {
  const stream = await download.createReadStream()
  const chunks = []
  for await (const chunk of stream) chunks.push(chunk)
  return JSON.parse(Buffer.concat(chunks).toString())
}

test('exports and imports formatting, images and page layout; keeps the replaced version', async ({ page }) => {
  await openEditor(page)
  await page.locator('.ql-editor').fill('Original note')
  await expect(page.getByRole('status')).toHaveText('Saved')
  await importBackup(page)
  await expect(page.locator('.ql-editor strong')).toHaveText('A portable note')
  await expect(page.locator('.ql-editor img')).toHaveAttribute('src', pixel)
  await page.getByRole('button', { name: 'Page setup', exact: true }).click()
  await expect(page.getByRole('combobox', { name: 'Paper', exact: true })).toHaveValue('letter')
  await page.getByRole('button', { name: 'Done', exact: true }).click()
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Open document menu' }).click()
  await page.getByRole('button', { name: 'Export backup', exact: true }).click()
  const exported = await readDownload(await download)
  expect(exported.document).toEqual(backup.document)
  await page.reload()
  await expect(page.getByRole('status')).toHaveText('Saved')
  await expect(page.locator('.ql-editor')).toContainText('A portable note')
  await page.getByRole('button', { name: 'Open document menu' }).click()
  await page.getByRole('button', { name: 'Recovery', exact: true }).click()
  const versions = page.getByRole('region', { name: 'Recovery versions' }).locator('li')
  page.once('dialog', dialog => dialog.accept())
  await versions.filter({ hasText: 'version 2' }).getByRole('button', { name: 'Restore', exact: true }).click()
  await expect(page.locator('.ql-editor')).toHaveText('Original note')
})

test('invalid import cannot replace an existing document', async ({ page }) => {
  await openEditor(page)
  await page.locator('.ql-editor').fill('Keep this note')
  await expect(page.getByRole('status')).toHaveText('Saved')
  await page.getByLabel('Import backup file').setInputFiles({ name: 'bad.json', mimeType: 'application/json', buffer: Buffer.from('{bad') })
  await expect(page.getByRole('alert')).toContainText('not valid JSON')
  await expect(page.locator('.ql-editor')).toHaveText('Keep this note')
  await page.reload()
  await expect(page.locator('.ql-editor')).toHaveText('Keep this note')
})

test('locks replacement while reading an import and ignores overlapping selections', async ({ page }) => {
  await openEditor(page)
  await page.evaluate(() => {
    const read = File.prototype.text
    File.prototype.text = function () {
      if (this.name !== 'slow.json') return read.call(this)
      return new Promise(resolve => { window.finishImportRead = () => read.call(this).then(resolve) })
    }
  })
  page.once('dialog', dialog => dialog.accept())
  await page.getByLabel('Import backup file').setInputFiles({ name: 'slow.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(backup)) })
  await expect(page.getByLabel('Import backup file')).toBeDisabled()
  await expect(page.locator('.ql-editor')).toHaveAttribute('contenteditable', 'false')
  await page.evaluate(backup => {
    const next = structuredClone(backup)
    next.document.delta.ops = [{ insert: 'Overlapping import\n' }]
    const input = document.querySelector('input[type=file]')
    const files = new DataTransfer()
    files.items.add(new File([JSON.stringify(next)], 'second.json', { type: 'application/json' }))
    input.files = files.files
    input.dispatchEvent(new Event('change', { bubbles: true }))
    window.finishImportRead()
  }, backup)
  await expect(page.locator('.ql-editor')).toContainText('A portable note')
  await expect(page.getByLabel('Import backup file')).toBeEnabled()
  await page.locator('.ql-editor').fill('Edits after import')
  await expect(page.getByRole('status')).toHaveText('Saved')
  await page.reload()
  await expect(page.locator('.ql-editor')).toHaveText('Edits after import')
})

test('pasted image attributes and inline code survive saving, export and reload', async ({ page }) => {
  await openEditor(page)
  await page.locator('.ql-editor').click()
  await page.evaluate(pixel => {
    const data = new DataTransfer()
    data.setData('text/html', `<p><code>sample code</code><img src="${pixel}" width="200" height="120" alt="Diagram"></p>`)
    const event = new Event('paste', { bubbles: true, cancelable: true })
    Object.defineProperty(event, 'clipboardData', { value: data })
    document.querySelector('.ql-editor').dispatchEvent(event)
  }, pixel)
  await expect(page.locator('.ql-editor img')).toHaveAttribute('alt', 'Diagram')
  await expect(page.getByRole('status')).toHaveText('Saved')
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Open document menu' }).click()
  await page.getByRole('button', { name: 'Export backup', exact: true }).click()
  const exported = await readDownload(await download)
  expect(exported.document.delta.ops.find(op => op.insert.image).attributes).toEqual({ width: '200', height: '120', alt: 'Diagram' })
  expect(exported.document.delta.ops.find(op => op.insert === 'sample code').attributes.code).toBe(true)
  await page.reload()
  await expect(page.locator('.ql-editor img')).toHaveAttribute('width', '200')
  await expect(page.locator('.ql-editor code')).toHaveText('sample code')
})

test('save failure keeps unsaved content exportable and the prior save intact', async ({ page }) => {
  await openEditor(page)
  await page.locator('.ql-editor').fill('Safe stored note')
  await expect(page.getByRole('status')).toHaveText('Saved')
  await page.evaluate(() => {
    const put = IDBObjectStore.prototype.put
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'documents') throw new DOMException('Storage quota exceeded', 'QuotaExceededError')
      return put.apply(this, args)
    }
  })
  await page.locator('.ql-editor').fill('Unsaved but exportable')
  await expect(page.getByRole('alert')).toContainText('Storage quota exceeded')
  const download = page.waitForEvent('download')
  await page.getByRole('button', { name: 'Open document menu' }).click()
  await page.getByRole('button', { name: 'Export backup', exact: true }).click()
  expect((await readDownload(await download)).document.delta.ops[0].insert).toContain('Unsaved but exportable')
  const stored = await page.evaluate(async () => {
    const { documentStore } = await import('/src/lib/documentStore.js')
    return (await documentStore.documents.get('default')).document.delta.ops[0].insert
  })
  expect(stored).toContain('Safe stored note')
})

test('failed loads remain read-only and a previous save can be restored', async ({ page }) => {
  await openEditor(page)
  await page.locator('.ql-editor').fill('Recover me')
  await expect(page.getByRole('status')).toHaveText('Saved')
  await page.evaluate(async () => {
    const { documentStore } = await import('/src/lib/documentStore.js')
    await documentStore.documents.update('default', { document: { broken: true } })
  })
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('valid text operations')
  await expect(page.locator('.ql-editor')).toHaveAttribute('contenteditable', 'false')
  await page.getByRole('button', { name: 'Open document menu' }).click()
  await page.getByRole('button', { name: 'Recovery', exact: true }).click()
  page.once('dialog', dialog => dialog.accept())
  await page.locator('.recovery-panel li').filter({ hasText: 'Last nonempty save' }).getByRole('button', { name: 'Restore', exact: true }).click()
  await expect(page.locator('.ql-editor')).toHaveText('Recover me')
  await expect(page.locator('.ql-editor')).toHaveAttribute('contenteditable', 'true')
})

test('a stale tab cannot silently overwrite another tab', async ({ page, context }) => {
  await openEditor(page)
  const other = await context.newPage()
  await openEditor(other)
  await page.locator('.ql-editor').fill('First tab saved this')
  await expect(page.getByRole('status')).toHaveText('Saved')
  await other.locator('.ql-editor').fill('Stale tab changes')
  await expect(other.getByRole('alert')).toContainText('Another tab saved')
  await expect(other.locator('.ql-editor')).toHaveText('Stale tab changes')
  await page.reload()
  await expect(page.locator('.ql-editor')).toHaveText('First tab saved this')
})

test('page layout fits large and mobile viewports and preserves print colors', async ({ page, browserName }) => {
  await openEditor(page)
  await page.setViewportSize({ width: 1920, height: 1080 })
  const bounds = await page.locator('.ql-container').boundingBox()
  expect(bounds.width).toBeGreaterThan(780)
  expect(bounds.width).toBeLessThan(800)
  expect(bounds.x).toBeGreaterThan(500)
  await page.setViewportSize({ width: 390, height: 844 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  await importBackup(page)
  await page.emulateMedia({ media: 'print' })
  await expect(page.locator('.document-controls')).toBeHidden()
  await expect(page.locator('.ql-toolbar')).toBeHidden()
  await expect(page.locator('.ql-editor')).toHaveCSS('background-color', 'rgb(26, 26, 26)')
  await expect(page.locator('.ql-editor')).toHaveCSS('color', 'rgb(224, 224, 224)')
  await expect(page.locator('.ql-editor strong')).toHaveCSS('color', 'rgb(255, 153, 0)')
  if (browserName === 'chromium') {
    const pdf = await page.pdf({ preferCSSPageSize: true, printBackground: true })
    expect(pdf.toString('latin1')).toMatch(/\/MediaBox\s*\[0 0 792 612\]/)
  }
})

test('migrates legacy content without deleting or changing the original records', async ({ page }) => {
  await openEditor(page)
  await page.evaluate(async pixel => {
    const { default: wh } = await import('/src/lib/C137/index.js')
    const { documentStore } = await import('/src/lib/documentStore.js')
    const id = await wh.session.hash('wei')
    const imageId = await wh.session.hash('legacy-image')
    await wh.set(['item', 'public', imageId], await wh.session.pack({ id: imageId, data: pixel }, 'public'))
    const data = await wh.session.pack({ id, data: { ops: [{ insert: 'Legacy note\n' }, { insert: { image: imageId } }, { insert: '\n' }] } }, 'public')
    await wh.set(['item', 'public', id], data)
    sessionStorage.setItem('legacy-test-record', data)
    await documentStore.delete()
  }, pixel)
  await page.reload()
  await expect(page.getByRole('status')).toHaveText('Saved')
  await expect(page.locator('.ql-editor')).toContainText('Legacy note')
  await expect(page.locator('.ql-editor img')).toHaveAttribute('src', pixel)
  expect(await page.evaluate(async () => {
    const { default: wh } = await import('/src/lib/C137/index.js')
    return await wh.get(['item', 'public', await wh.session.hash('wei')]) === sessionStorage.getItem('legacy-test-record')
  })).toBe(true)
})

test('missing legacy images block migration and leave original records untouched', async ({ page }) => {
  await openEditor(page)
  await page.evaluate(async () => {
    const { default: wh } = await import('/src/lib/C137/index.js')
    const { documentStore } = await import('/src/lib/documentStore.js')
    const id = await wh.session.hash('wei')
    const data = await wh.session.pack({ id, data: { ops: [{ insert: 'Keep the source\n' }, { insert: { image: 'missing-image' } }, { insert: '\n' }] } }, 'public')
    await wh.set(['item', 'public', id], data)
    sessionStorage.setItem('legacy-test-record', data)
    await documentStore.delete()
  })
  await page.reload()
  await expect(page.getByRole('alert')).toContainText('image in the previous document is missing')
  await expect(page.locator('.ql-editor')).toHaveAttribute('contenteditable', 'false')
  expect(await page.evaluate(async () => {
    const { default: wh } = await import('/src/lib/C137/index.js')
    const { documentStore } = await import('/src/lib/documentStore.js')
    return { original: await wh.get(['item', 'public', await wh.session.hash('wei')]) === sessionStorage.getItem('legacy-test-record'), current: await documentStore.documents.count() }
  })).toEqual({ original: true, current: 0 })
})
