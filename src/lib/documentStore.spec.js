import { beforeEach, afterEach, describe, it, expect, vi } from 'vitest'
import { createDocumentStore, saveDocument, listRecoveryVersions, HISTORY_LIMIT, exportStoredData } from './documentStore'
import { DEFAULT_LAYOUT } from './document'

const document = text => ({ delta: { ops: [{ insert: `${text}\n` }] }, layout: DEFAULT_LAYOUT })
let db
beforeEach(() => { db = createDocumentStore(`test-${crypto.randomUUID()}`) })
afterEach(async () => { vi.restoreAllMocks(); await db.delete() })

describe('recoverable saves', () => {
  it('atomically preserves history and refuses stale-tab overwrites', async () => {
    await saveDocument(document('first'), null, db)
    await saveDocument(document('second'), 1, db)
    await expect(saveDocument(document('stale tab'), 1, db)).rejects.toThrow('Another tab')
    expect((await db.documents.get('current')).document).toEqual(document('second'))
    expect((await db.history.toArray())[0].document).toEqual(document('first'))
  })

  it('rolls back current and history together when a write fails', async () => {
    await saveDocument(document('safe'), null, db)
    vi.spyOn(db.documents, 'put').mockRejectedValueOnce(new Error('Quota exceeded'))
    await expect(saveDocument(document('new'), 1, db)).rejects.toThrow('Quota exceeded')
    expect((await db.documents.get('current')).document).toEqual(document('safe'))
    expect(await db.history.count()).toBe(0)
  })

  it('keeps the last nonempty save even after empty layout saves rotate history', async () => {
    await saveDocument(document('do not lose this'), null, db)
    for (let revision = 1; revision <= HISTORY_LIMIT + 5; revision++) {
      await saveDocument({ ...document(''), layout: { ...DEFAULT_LAYOUT, margin: revision % 2 ? 'wide' : 'narrow' } }, revision, db)
    }
    expect(await db.history.count()).toBe(HISTORY_LIMIT)
    expect((await listRecoveryVersions(db))[0].document).toEqual(document('do not lose this'))
  })

  it('does not save invalid input or duplicate unchanged snapshots', async () => {
    await saveDocument(document('safe'), null, db)
    await saveDocument(document('safe'), 1, db)
    await expect(saveDocument({ delta: { ops: [] } }, 1, db)).rejects.toThrow()
    expect((await db.documents.get('current')).revision).toBe(1)
    expect(await db.history.count()).toBe(0)
  })

  it('keeps damaged current data in recovery export when restoring a valid snapshot', async () => {
    await db.documents.put({ id: 'current', revision: 3, savedAt: new Date().toISOString(), document: { broken: true } })
    await saveDocument(document('restored'), 3, db)
    expect((await exportStoredData(db)).history[0].document).toEqual({ broken: true })
  })
})
