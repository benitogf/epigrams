import Dexie from 'dexie'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createDocumentStore, initializeDocuments, createDocument, getDocument, listDocuments, renameDocument, saveDocument, listRecoveryVersions, exportStoredData, HISTORY_LIMIT } from './documentStore'
import { DEFAULT_LAYOUT } from './document'

const content = text => ({ delta: { ops: [{ insert: `${text}\n` }] }, layout: DEFAULT_LAYOUT })
let db
beforeEach(() => { db = createDocumentStore(`library-${crypto.randomUUID()}`) })
afterEach(async () => { vi.restoreAllMocks(); await db.delete() })

async function seedVersionOne(current = content('Existing writing')) {
  const old = new Dexie(db.name)
  old.version(1).stores({ documents: 'id', history: '++id' })
  await old.documents.bulkPut([
    { id: 'current', revision: 8, savedAt: '2026-01-02T00:00:00Z', document: current },
    { id: 'last-nonempty', revision: 7, savedAt: '2026-01-01T00:00:00Z', document: content('Last nonempty') },
  ])
  await old.history.add({ revision: 6, savedAt: '2025-12-31T00:00:00Z', document: content('Earlier writing') })
  old.close()
}

it('migrates the single document, layout, embedded images, revisions and all recovery data exactly once', async () => {
  const original = { delta: { ops: [{ insert: 'Formatted', attributes: { bold: true } }, { insert: { image: 'data:image/png;base64,aGVsbG8=' } }, { insert: '\n' }] }, layout: { paper: 'letter', orientation: 'landscape', margin: 'wide' } }
  await seedVersionOne(original)
  const legacyRead = vi.fn().mockRejectedValue(new Error('Must not consult old storage again'))
  await initializeDocuments(db, legacyRead)
  expect(legacyRead).not.toHaveBeenCalled()
  expect(await getDocument('default', db)).toMatchObject({ name: 'default', revision: 8, savedAt: '2026-01-02T00:00:00Z', document: original })
  expect(await db.documents.count()).toBe(1)
  expect((await listRecoveryVersions('default', db)).map(record => record.document)).toEqual([content('Last nonempty'), content('Earlier writing')])
  db.close()
  await db.open()
  await initializeDocuments(db, legacyRead)
  expect(await db.documents.count()).toBe(1)
  expect(await db.revisions.count()).toBe(1)
  expect(await db.documents.get('current')).toBeUndefined()
  expect(await db.documents.get('last-nonempty')).toBeUndefined()
  await saveDocument('default', content('New writing'), 8, db)
  expect((await getDocument('default', db)).revision).toBe(9)
})

it('preserves damaged current data and valid recovery evidence through migration', async () => {
  await seedVersionOne({ broken: true })
  await initializeDocuments(db)
  expect((await getDocument('default', db)).document).toEqual({ broken: true })
  const recovered = (await listRecoveryVersions('default', db))[0]
  await saveDocument('default', recovered.document, 8, db)
  expect((await exportStoredData('default', db)).history.some(row => row.document.broken)).toBe(true)
})

it('retries a failed initial import without blank data, and concurrent initialization creates one default', async () => {
  await expect(initializeDocuments(db, async () => { throw new Error('Cannot decode original') })).rejects.toThrow('Cannot decode')
  expect(await db.documents.count()).toBe(0)
  expect(await db.settings.count()).toBe(0)
  await Promise.all([initializeDocuments(db, async () => content('Original')), initializeDocuments(db, async () => content('Original'))])
  expect(await db.documents.count()).toBe(1)
  expect((await getDocument('default', db)).document).toEqual(content('Original'))
  await initializeDocuments(db, async () => { throw new Error('Should not read legacy') })
})

it('isolates saves, revisions, history limits, last-nonempty snapshots and diagnostic exports', async () => {
  await initializeDocuments(db, async () => content('Default private note'))
  const other = await createDocument('Travel', db)
  await saveDocument(other.documentId, content('Travel private note'), 1, db)
  await saveDocument('default', content('Default edited'), 1, db)
  await expect(saveDocument('default', content('Stale'), 1, db)).rejects.toThrow('Another tab')
  for (let revision = 2; revision <= HISTORY_LIMIT + 4; revision++) {
    await saveDocument(other.documentId, { ...content(''), layout: { ...DEFAULT_LAYOUT, margin: revision % 2 ? 'wide' : 'narrow' } }, revision, db)
  }
  expect(await db.revisions.where('documentId').equals(other.documentId).count()).toBe(HISTORY_LIMIT)
  expect(await db.revisions.where('documentId').equals('default').count()).toBe(1)
  expect((await listRecoveryVersions(other.documentId, db))[0].document).toEqual(content('Travel private note'))
  expect((await getDocument('default', db)).document).toEqual(content('Default edited'))
  const exported = await exportStoredData(other.documentId, db)
  expect(JSON.stringify(exported)).not.toContain('Default private')
  expect(exported.documents.map(row => row.documentId)).toEqual([other.documentId])
  expect(exported.history.every(row => row.documentId === other.documentId)).toBe(true)
  expect(exported.lastNonempty.every(row => row.documentId === other.documentId)).toBe(true)
  expect(exported.legacy).toBeUndefined()
})

it('renames stable IDs without affecting pending content saves and rejects ambiguous names', async () => {
  await initializeDocuments(db, async () => content('Original'))
  const other = await createDocument('  Ideas  ', db)
  await expect(createDocument('IDEAS', db)).rejects.toThrow('already exists')
  await expect(renameDocument(other.documentId, ' default ', db)).rejects.toThrow('already exists')
  await expect(createDocument(' ', db)).rejects.toThrow('between 1 and 80')
  await renameDocument(other.documentId, 'Projects', db)
  await saveDocument(other.documentId, content('Written before rename'), 1, db)
  expect((await getDocument(other.documentId, db)).name).toBe('Projects')
  expect(await listDocuments(db)).toEqual([{ id: 'default', name: 'default' }, { id: other.documentId, name: 'Projects' }])
  await expect(saveDocument('missing', content('No implicit recreation'), null, db)).rejects.toThrow('no longer available')
})

it('rolls back the entire schema migration on failure and leaves version one recoverable', async () => {
  await seedVersionOne()
  const old = new Dexie(db.name)
  old.version(1).stores({ documents: 'id', history: '++id' })
  // An unexpected conflicting record makes the new default insertion fail.
  await old.documents.put({ id: 'default', document: content('Unexpected existing data') })
  old.close()
  await expect(db.open()).rejects.toThrow()
  const unchanged = new Dexie(db.name)
  await unchanged.open()
  expect(unchanged.verno).toBe(1)
  expect((await unchanged.table('documents').get('current')).document).toEqual(content('Existing writing'))
  expect(await unchanged.table('history').count()).toBe(1)
  unchanged.close()
})

it.each([true, false])('fences old cached clients from recreating current or pruning recovery (migrated: %s)', async migrated => {
  if (migrated) await seedVersionOne()
  await initializeDocuments(db, async () => content('Original writing'))
  const other = await createDocument('Private notes', db)
  await saveDocument(other.documentId, content('Separate writing'), 1, db)
  const before = { documents: await db.documents.toArray(), revisions: await db.revisions.toArray(), nonempty: await db.lastNonempty.toArray() }
  const stale = new Dexie(db.name)
  stale.version(1).stores({ documents: 'id', history: '++id' })
  try {
    // Dexie can reopen a newer native schema, so version numbers alone are not a write fence.
    await expect((async () => {
      await stale.documents.get('current')
      await stale.transaction('rw', stale.documents, stale.history, async () => {
        await stale.documents.put({ id: 'current', revision: 1, document: content('Stale app bootstrap') })
        await stale.history.clear()
      })
    })()).rejects.toThrow()
    expect({ documents: await db.documents.toArray(), revisions: await db.revisions.toArray(), nonempty: await db.lastNonempty.toArray() }).toEqual(before)
    expect(db.tables.map(table => table.name).sort()).toEqual(['documents', 'lastNonempty', 'legacyArchive', 'revisions', 'settings'])
    expect(db.documents.schema.primKey.keyPath).toBe('recordId')
  } finally { stale.close() }
})

it('rolls back old-store retirement if a later upgrade step fails', async () => {
  await seedVersionOne()
  db.version(10).stores({}).upgrade(() => { throw new Error('Late migration failure') })
  await expect(db.open()).rejects.toThrow('Late migration failure')
  const original = new Dexie(db.name)
  try {
    await original.open()
    expect(original.verno).toBe(1)
    expect(original.tables.map(table => table.name).sort()).toEqual(['documents', 'history'])
    expect((await original.table('documents').get('current')).document).toEqual(content('Existing writing'))
    expect((await original.table('documents').get('last-nonempty')).document).toEqual(content('Last nonempty'))
    expect(await original.table('history').count()).toBe(1)
  } finally { original.close() }
})
