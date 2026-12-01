import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest'
import { createDocumentStore, initializeDocuments, saveDocument, listRecoveryVersions, HISTORY_LIMIT, exportStoredData } from './documentStore'
import { DEFAULT_LAYOUT } from './document'

const document = text => ({ delta: { ops: [{ insert: `${text}\n` }] }, layout: DEFAULT_LAYOUT })
let db
beforeEach(() => { db = createDocumentStore(`test-${crypto.randomUUID()}`) })
afterEach(async () => { vi.restoreAllMocks(); await db.delete() })

describe('recoverable saves', () => {
  it('atomically preserves history and refuses stale-tab overwrites', async () => {
    await initializeDocuments(db, async () => document('first'))
    await saveDocument('default', document('second'), 1, db)
    await expect(saveDocument('default', document('stale tab'), 1, db)).rejects.toThrow('Another tab')
    expect((await db.documents.get('default')).document).toEqual(document('second'))
    expect((await db.revisions.toArray())[0].document).toEqual(document('first'))
  })

  it('rolls back current and history together when a write fails', async () => {
    await initializeDocuments(db, async () => document('safe'))
    vi.spyOn(db.documents, 'put').mockRejectedValueOnce(new Error('Quota exceeded'))
    await expect(saveDocument('default', document('new'), 1, db)).rejects.toThrow('Quota exceeded')
    expect((await db.documents.get('default')).document).toEqual(document('safe'))
    expect(await db.revisions.count()).toBe(0)
  })

  it('keeps the last nonempty save even after empty layout saves rotate history', async () => {
    await initializeDocuments(db, async () => document('do not lose this'))
    for (let revision = 1; revision <= HISTORY_LIMIT + 5; revision++) {
      await saveDocument('default', { ...document(''), layout: { ...DEFAULT_LAYOUT, margin: revision % 2 ? 'wide' : 'narrow' } }, revision, db)
    }
    expect(await db.revisions.count()).toBe(HISTORY_LIMIT)
    expect((await listRecoveryVersions('default', db))[0].document).toEqual(document('do not lose this'))
  })

  it('does not save invalid input or duplicate unchanged snapshots', async () => {
    await initializeDocuments(db, async () => document('safe'))
    await saveDocument('default', document('safe'), 1, db)
    await expect(saveDocument('default', { delta: { ops: [] } }, 1, db)).rejects.toThrow()
    expect((await db.documents.get('default')).revision).toBe(1)
    expect(await db.revisions.count()).toBe(0)
  })

  it('keeps damaged current data in recovery export when restoring a valid snapshot', async () => {
    await db.documents.put({ recordId: 'default', documentId: 'default', name: 'default', nameKey: 'default', revision: 3, savedAt: new Date().toISOString(), document: { broken: true } })
    await saveDocument('default', document('restored'), 3, db)
    expect((await exportStoredData('default', db)).history[0].document).toEqual({ broken: true })
  })
})
