import Dexie from 'dexie'
import { webcrypto } from 'node:crypto'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createProtection, encryptValue, decryptValue, exportBackup, importBackup } from './encryption'
import { createDocumentStore, initializeDocuments, getDocument, saveDocument, changeProtection, finishLegacyProtection, listRecoveryVersions, exportStoredData, createDocument } from './documentStore'
import { DEFAULT_LAYOUT } from './document'

const content = text => ({ delta: { ops: [{ insert: `${text}\n` }] }, layout: DEFAULT_LAYOUT })
const passphrase = 'violet rain morning lantern'
let db
beforeEach(async () => {
  vi.stubGlobal('crypto', webcrypto)
  db = createDocumentStore(`encrypted-${crypto.randomUUID()}`)
  await initializeDocuments(db, async () => content('Secret first draft'))
})
afterEach(async () => { await db.delete(); await Dexie.delete('c137'); localStorage.clear(); vi.unstubAllGlobals(); vi.restoreAllMocks() })

it('uses authenticated encryption, random nonces, non-extractable keys and bounded parameters', async () => {
  const protection = await createProtection(passphrase)
  expect(protection.key.extractable).toBe(false)
  const one = await encryptValue(content('Private writing'), protection)
  const two = await encryptValue(content('Private writing'), protection)
  expect(one.iv).not.toEqual(two.iv)
  expect(one.data).not.toEqual(two.data)
  expect(JSON.stringify(one)).not.toContain('Private writing')
  expect(await decryptValue(one, protection)).toEqual(content('Private writing'))
  const wrong = await createProtection('wrong passphrase', one)
  await expect(decryptValue(one, wrong)).rejects.toThrow('incorrect or')
  const damaged = { ...one, data: (one.data[0] === 'A' ? 'B' : 'A') + one.data.slice(1) }
  await expect(decryptValue(damaged, protection)).rejects.toThrow('incorrect or')
  await expect(createProtection(passphrase, { ...one, iterations: 1 })).rejects.toThrow('Unsupported')
  await expect(createProtection('short')).rejects.toThrow('12')
})

it('encrypts all snapshots atomically, enforces unlock and isolates plaintext documents', async () => {
  await saveDocument('default', content('Secret second draft'), 1, db)
  const other = await createDocument('Plain', db)
  const protection = await createProtection(passphrase)
  let record = await changeProtection('default', 2, null, protection, db)
  await finishLegacyProtection('default', protection, db)
  const raw = JSON.stringify(await exportStoredData('default', db))
  expect(raw).not.toContain('Secret')
  expect(raw).not.toContain('ops')
  expect(raw).not.toContain(passphrase)
  await expect(saveDocument('default', content('Oops'), record.revision, db)).rejects.toThrow('Unlock')
  record = await saveDocument('default', content('Secret third draft'), record.revision, db, protection)
  const history = await listRecoveryVersions('default', db, protection)
  expect(history.some(row => row.document.delta?.ops[0].insert === 'Secret first draft\n')).toBe(true)
  expect((await getDocument(other.documentId, db)).document).toEqual(content(''))
  const next = await createProtection('replacement phrase with four words')
  record = await changeProtection('default', record.revision, protection, next, db)
  await finishLegacyProtection('default', next, db)
  await expect(decryptValue(record.document, protection)).rejects.toThrow('Unlock')
  expect(await decryptValue(record.document, next)).toEqual(content('Secret third draft'))
  await expect(saveDocument('default', content('Stale'), record.revision - 1, db, protection)).rejects.toThrow()
  record = await changeProtection('default', record.revision, next, null, db)
  expect(record.document).toEqual(content('Secret third draft'))
  expect((await listRecoveryVersions('default', db)).every(row => row.document.delta)).toBe(true)
})

it('round trips protected backups and still reads v1 plaintext without persisting secrets', async () => {
  const protection = await createProtection(passphrase)
  const document = { ...content('Portable private words'), layout: { paper: 'letter', margin: 'wide', orientation: 'landscape' } }
  const exported = await exportBackup(document, protection)
  expect(JSON.stringify(exported)).not.toContain('Portable')
  expect((await importBackup(JSON.stringify(exported), passphrase)).document).toEqual(document)
  await expect(importBackup(JSON.stringify(exported), 'incorrect')).rejects.toThrow('incorrect or')
  expect((await importBackup(JSON.stringify(await exportBackup(document)))).document).toEqual(document)
})

it('rolls back encryption on failed writes and rejects concurrent edits or wrong keys', async () => {
  const protection = await createProtection(passphrase)
  const before = await exportStoredData('default', db)
  const original = db.revisions.bulkPut.bind(db.revisions)
  vi.spyOn(db.revisions, 'bulkPut').mockRejectedValueOnce(new Error('Disk full'))
  await expect(changeProtection('default', 1, null, protection, db)).rejects.toThrow('Disk full')
  expect(await exportStoredData('default', db)).toEqual(before)
  db.revisions.bulkPut = original
  await saveDocument('default', content('Newer'), 1, db)
  await expect(changeProtection('default', 1, null, protection, db)).rejects.toThrow('Another tab')
  const encrypted = await changeProtection('default', 2, null, protection, db)
  await finishLegacyProtection('default', protection, db)
  const wrong = await createProtection('wrong passphrase', encrypted.document)
  await expect(changeProtection('default', encrypted.revision, wrong, null, db)).rejects.toThrow('incorrect or')
  expect((await getDocument('default', db)).document).toEqual(encrypted.document)
})

it('archives original public-key data before removal and resumes interrupted cleanup', async () => {
  const legacy = new Dexie('c137')
  legacy.version(1).stores({ items: 'id' })
  const rows = [{ id: 'item:public:old', data: 'old publicly decryptable data' }, { id: 'index:old', data: 'old readable index' }]
  await legacy.items.bulkPut(rows)
  localStorage.setItem('item:public:fallback', 'old fallback content')
  localStorage.setItem('unrelated-preference', 'preserve')
  const protection = await createProtection(passphrase)
  await changeProtection('default', 1, null, protection, db)
  vi.spyOn(db.legacyArchive, 'put').mockRejectedValueOnce(new Error('Disk full'))
  await expect(finishLegacyProtection('default', protection, db)).rejects.toThrow('Disk full')
  expect(await legacy.items.count()).toBe(2)
  expect((await getDocument('default', db)).legacyCleanupPending).toBe(true)
  await expect(changeProtection('default', 2, protection, null, db)).rejects.toThrow('Finish protecting')
  await finishLegacyProtection('default', protection, db)
  expect(await legacy.items.count()).toBe(0)
  expect(localStorage.getItem('item:public:fallback')).toBeNull()
  expect(localStorage.getItem('unrelated-preference')).toBe('preserve')
  expect((await getDocument('default', db)).legacyCleanupPending).toBe(false)
  const archive = (await exportStoredData('default', db)).legacyArchive
  expect(await Promise.all(archive.map(row => decryptValue(row.data, protection)))).toEqual(expect.arrayContaining(rows))
  expect(JSON.stringify(archive)).not.toContain('readable')
  legacy.close()
})

it('fences cached multi-document writers and migrates v5 records without content changes', async () => {
  await db.delete()
  const old = new Dexie(db.name)
  old.version(5).stores({ documents: 'documentId,&nameKey,name', revisions: '++id,documentId,[documentId+id]', lastNonempty: 'documentId', settings: 'key' })
  await old.documents.put({ documentId: 'default', name: 'default', nameKey: 'default', revision: 3, document: content('Migrated private content') })
  await old.settings.put({ key: 'library-initialized', value: true })
  old.close()
  await db.open()
  const protection = await createProtection(passphrase)
  await changeProtection('default', 3, null, protection, db)
  await finishLegacyProtection('default', protection, db)
  const before = await exportStoredData('default', db)
  await expect(old.transaction('rw', old.documents, old.revisions, old.lastNonempty, async () => {
    const current = await old.documents.get('default')
    await old.revisions.add({ documentId: 'default', document: current.document })
    await old.documents.put({ documentId: 'default', name: 'default', nameKey: 'default', revision: current.revision + 1, document: content('Unencrypted stale import') })
  })).rejects.toThrow()
  expect(await exportStoredData('default', db)).toEqual(before)
  old.close()
})

it('initializes from a protected recovery backup without a transient plaintext write', async () => {
  await db.delete()
  await db.open()
  const protection = await createProtection(passphrase)
  const writes = []
  db.documents.hook('creating', (key, record) => { writes.push(structuredClone(record)) })
  await initializeDocuments(db, async () => content('Recovered private import'), protection)
  expect(writes).toHaveLength(1)
  expect(JSON.stringify(writes)).not.toContain('Recovered private import')
  const record = await getDocument('default', db)
  expect(await decryptValue(record.document, protection)).toEqual(content('Recovered private import'))
  expect(record.legacyCleanupPending).toBe(true)
})

it('does not rotate encrypted recovery history for duplicate queued saves', async () => {
  const protection = await createProtection(passphrase)
  const protectedRecord = await changeProtection('default', 1, null, protection, db)
  await finishLegacyProtection('default', protection, db)
  const saved = await saveDocument('default', content('Same encrypted draft'), protectedRecord.revision, db, protection)
  const before = await exportStoredData('default', db)
  for (let i = 0; i < 22; i++) {
    const duplicate = await saveDocument('default', content('Same encrypted draft'), saved.revision, db, protection)
    expect(duplicate).toEqual(saved)
  }
  expect(await exportStoredData('default', db)).toEqual(before)
  await expect(saveDocument('default', content('Same encrypted draft'), saved.revision - 1, db, protection)).rejects.toThrow('Another tab')
})
