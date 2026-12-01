import Dexie from 'dexie'
import { DEFAULT_LAYOUT, hasContent, validateDocument } from './document'
import { exportLegacyData, readLegacyDocument, retireLegacyData } from './legacyDocument'
import { decryptValue, encryptValue, isEncrypted, isProtected, verifyProtection, requireProtection } from './encryption'

export const HISTORY_LIMIT = 20
export const DEFAULT_DOCUMENT_ID = 'default'
const initializedKey = 'library-initialized'

async function migrateSingleDocument(transaction) {
  const documents = transaction.table('documents')
  const history = transaction.table('history')
  const keys = await documents.toCollection().primaryKeys()
  if (keys.some(key => !['current', 'last-nonempty'].includes(key))) throw new Error('Unexpected document records prevented migration. The original database has been kept.')
  const current = await documents.get('current')
  const nonempty = await documents.get('last-nonempty')
  if (!current && !nonempty && !await history.count()) return
  // Preserve malformed content too: migration must not discard recovery evidence.
  await transaction.table('migratingDocuments').add({ documentId: DEFAULT_DOCUMENT_ID, name: 'default', nameKey: 'default', revision: current?.revision ?? 0, savedAt: current?.savedAt, document: current?.document })
  if (nonempty) {
    await transaction.table('lastNonempty').put({ documentId: DEFAULT_DOCUMENT_ID, document: nonempty.document, revision: nonempty.revision, savedAt: nonempty.savedAt })
  }
  const previousVersions = await history.toArray()
  await transaction.table('revisions').bulkAdd(previousVersions.map(version => ({ ...version, documentId: DEFAULT_DOCUMENT_ID })))
  await transaction.table('settings').put({ key: initializedKey, value: true })
}

export function createDocumentStore(name = 'epigrams-documents') {
  const db = new Dexie(name)
  db.version(1).stores({ documents: 'id', history: '++id' })
  db.version(2).stores({
    migratingDocuments: 'documentId,&nameKey,name', revisions: '++id,documentId,[documentId+id]',
    lastNonempty: 'documentId', settings: 'key',
  }).upgrade(migrateSingleDocument)
  // Recreate the primary key atomically: old bundles cannot write their singleton-shaped records.
  db.version(3).stores({ documents: null, history: null })
  db.version(4).stores({ documents: 'documentId,&nameKey,name' }).upgrade(async transaction => {
    await transaction.table('documents').bulkAdd(await transaction.table('migratingDocuments').toArray())
  })
  db.version(5).stores({ migratingDocuments: null })
  db.version(6).stores({ migratingDocuments: 'recordId,&nameKey,name', legacyArchive: 'sourceId,documentId' }).upgrade(async transaction => {
    const records = await transaction.table('documents').toArray()
    await transaction.table('migratingDocuments').bulkAdd(records.map(record => ({ ...record, recordId: record.documentId })))
  })
  db.version(7).stores({ documents: null })
  db.version(8).stores({ documents: 'recordId,&nameKey,name,documentId' }).upgrade(async transaction => {
    await transaction.table('documents').bulkAdd(await transaction.table('migratingDocuments').toArray())
  })
  db.version(9).stores({ migratingDocuments: null })
  return db
}

export const documentStore = createDocumentStore()

function normalizedName(value) {
  const name = typeof value === 'string' ? value.trim() : ''
  const hasControlCharacters = Array.from(name).some(character => character.charCodeAt(0) < 32 || character.charCodeAt(0) === 127)
  if (!name || name.length > 80 || hasControlCharacters) throw new Error('Use a document name between 1 and 80 characters.')
  return { name, nameKey: name.toLowerCase() }
}

function documentHistory(db, documentId) {
  return db.revisions.where('[documentId+id]').between([documentId, Dexie.minKey], [documentId, Dexie.maxKey])
}

async function writeRevision(db, metadata, document, previous, nonempty = hasContent(document)) {
  if (previous) await db.revisions.add({ documentId: metadata.documentId, document: previous.document, savedAt: previous.savedAt, revision: previous.revision })
  const record = { ...metadata, revision: (previous?.revision ?? 0) + 1, savedAt: new Date().toISOString(), document }
  await db.documents.put(record)
  if (nonempty) await db.lastNonempty.put({ documentId: record.documentId, document, revision: record.revision, savedAt: record.savedAt })
  const oldEntries = await documentHistory(db, record.documentId).reverse().offset(HISTORY_LIMIT).primaryKeys()
  await db.revisions.bulkDelete(oldEntries)
  return record
}

async function insertDocument(db, id, name, document) {
  const metadata = { recordId: id, documentId: id, ...normalizedName(name) }
  if (await db.documents.where('nameKey').equals(metadata.nameKey).count()) throw new Error('A document with that name already exists.')
  return writeRevision(db, metadata, validateDocument(document), null)
}

export async function initializeDocuments(db = documentStore, readInitialDocument = readLegacyDocument, protection = null) {
  if (await db.settings.get(initializedKey)) return
  const initial = validateDocument(await readInitialDocument() || emptyDocument())
  const encrypted = protection ? await encryptValue(initial, protection) : null
  const keyCheck = protection ? await encryptValue('epigrams-key-check-v1', protection) : null
  await db.transaction('rw', db.documents, db.revisions, db.lastNonempty, db.settings, async () => {
    if (await db.settings.get(initializedKey)) return
    if (encrypted) await writeRevision(db, { recordId: DEFAULT_DOCUMENT_ID, documentId: DEFAULT_DOCUMENT_ID, name: 'default', nameKey: 'default', keyCheck, legacyCleanupPending: true }, encrypted, null, hasContent(initial))
    else await insertDocument(db, DEFAULT_DOCUMENT_ID, 'default', initial)
    await db.settings.put({ key: initializedKey, value: true })
  })
}

function emptyDocument() {
  return { delta: { ops: [{ insert: '\n' }] }, layout: DEFAULT_LAYOUT }
}

export async function createDocument(name, db = documentStore) {
  return db.transaction('rw', db.documents, db.revisions, db.lastNonempty, async () => insertDocument(db, crypto.randomUUID(), name, emptyDocument()))
}

export async function listDocuments(db = documentStore) {
  const documents = []
  await db.documents.orderBy('name').eachKey((name, cursor) => documents.push({ id: cursor.primaryKey, name }))
  return documents.sort((a, b) => a.name.localeCompare(b.name))
}

export async function getDocument(documentId, db = documentStore) {
  const record = await db.documents.get(documentId)
  if (!record) throw new Error('This document is no longer available. Open another document from Documents.')
  return record
}

export async function renameDocument(documentId, name, db = documentStore) {
  const metadata = normalizedName(name)
  return db.transaction('rw', db.documents, async () => {
    const record = await getDocument(documentId, db)
    const existing = await db.documents.where('nameKey').equals(metadata.nameKey).first()
    if (existing && existing.documentId !== documentId) throw new Error('A document with that name already exists.')
    const renamed = { ...record, ...metadata }
    await db.documents.put(renamed)
    return renamed
  })
}

export async function saveDocument(documentId, document, expectedRevision, db = documentStore, protection = null) {
  const validated = validateDocument(document)
  const observed = await getDocument(documentId, db)
  if (isProtected(observed)) await verifyProtection(observed, protection)
  else if (protection) throw new Error('Encryption settings changed. Reload before saving.')
  let previousContent = observed.document
  if (protection) {
    try { previousContent = await decryptValue(observed.document, protection) } catch { previousContent = null /* A valid recovery save can replace damaged ciphertext. */ }
  }
  const unchanged = JSON.stringify(previousContent) === JSON.stringify(validated)
  const stored = unchanged ? observed.document : protection ? await encryptValue(validated, protection) : validated
  return db.transaction('rw', db.documents, db.revisions, db.lastNonempty, async () => {
    const previous = await getDocument(documentId, db)
    assertRevision(previous, expectedRevision)
    assertRevision(previous, observed.revision)
    if (unchanged) return previous
    const { recordId, name, nameKey, legacyCleanupPending, keyCheck } = previous
    return writeRevision(db, { recordId, documentId, name, nameKey, legacyCleanupPending, keyCheck }, stored, previous, hasContent(validated))
  })
}

function assertRevision(record, expectedRevision) {
  if (record.revision !== expectedRevision) throw new Error('Another tab saved a newer version of this document. Export your changes, then reload before saving again.')
}

// Transform outside IndexedDB transactions; commit only if every source record is unchanged.
export async function changeProtection(documentId, expectedRevision, currentProtection, nextProtection, db = documentStore) {
  const snapshot = await exportStoredData(documentId, db, false)
  const current = snapshot.documents[0]
  assertRevision(current, expectedRevision)
  if (current.legacyCleanupPending) throw new Error('Finish protecting older copies before changing encryption settings.')
  if (isProtected(current)) {
    await verifyProtection(current, currentProtection)
  } else if (currentProtection) throw new Error('Encryption settings changed. Reload before saving.')
  const convert = async value => {
    const plain = currentProtection ? await decryptValue(value, currentProtection) : value
    return nextProtection ? encryptValue(plain, nextProtection) : plain
  }
  const documents = []
  const history = []
  const lastNonempty = []
  const legacyArchive = []
  for (const row of snapshot.documents) documents.push({ ...row, document: await convert(row.document), keyCheck: nextProtection ? await encryptValue('epigrams-key-check-v1', nextProtection) : null, revision: row.revision + 1, legacyCleanupPending: !!nextProtection && documentId === DEFAULT_DOCUMENT_ID })
  for (const row of snapshot.history) history.push({ ...row, document: await convert(row.document) })
  for (const row of snapshot.lastNonempty) lastNonempty.push({ ...row, document: await convert(row.document) })
  for (const row of snapshot.legacyArchive) legacyArchive.push({ ...row, data: await convert(row.data) })
  await db.transaction('rw', db.documents, db.revisions, db.lastNonempty, db.legacyArchive, async () => {
    const latest = await exportStoredData(documentId, db, false)
    if (JSON.stringify(latest) !== JSON.stringify(snapshot)) throw new Error('The document changed in another tab. Reload before changing encryption settings.')
    await db.documents.bulkPut(documents)
    await db.revisions.bulkPut(history)
    await db.lastNonempty.bulkPut(lastNonempty)
    await db.legacyArchive.bulkPut(legacyArchive)
  })
  return documents[0]
}

export async function finishLegacyProtection(documentId, protection, db = documentStore) {
  if (documentId !== DEFAULT_DOCUMENT_ID) return
  const current = await getDocument(documentId, db)
  await verifyProtection(current, protection)
  await retireLegacyData(async row => {
    const encrypted = await encryptValue(row, protection)
    await db.transaction('rw', db.documents, db.legacyArchive, async () => {
      const latest = await getDocument(documentId, db)
      requireProtection(latest.keyCheck || latest.document, protection)
      if (!latest.legacyCleanupPending) throw new Error('Legacy cleanup must be restarted from Document security.')
      await db.legacyArchive.put({ sourceId: crypto.randomUUID(), documentId, data: encrypted })
    })
  })
  await db.transaction('rw', db.documents, async () => {
    const latest = await getDocument(documentId, db)
    requireProtection(latest.keyCheck || latest.document, protection)
    await db.documents.put({ ...latest, legacyCleanupPending: false })
  })
}

export async function listRecoveryVersions(documentId, db = documentStore, protection = null) {
  const versions = await db.transaction('r', db.revisions, db.lastNonempty, async () => {
    const history = await documentHistory(db, documentId).reverse().toArray()
    const nonempty = await db.lastNonempty.get(documentId)
    return nonempty ? [{ ...nonempty, id: 'last-nonempty', label: 'Last nonempty save' }, ...history] : history
  })
  for (const version of versions) {
    if (!isEncrypted(version.document)) continue
    try { version.document = await decryptValue(version.document, protection) } catch { /* Preserve damaged ciphertext in raw exports. */ }
  }
  return versions
}

export async function exportStoredData(documentId, db = documentStore, includeLegacy = true) {
  const data = await db.transaction('r', db.documents, db.revisions, db.lastNonempty, db.legacyArchive, async () => ({
    format: 'epigrams-recovery-data', version: 3, documentId,
    documents: await db.documents.where('documentId').equals(documentId).toArray(),
    history: await documentHistory(db, documentId).toArray(),
    lastNonempty: await db.lastNonempty.where('documentId').equals(documentId).toArray(),
    legacyArchive: await db.legacyArchive.where('documentId').equals(documentId).toArray(),
  }))
  // Original records are diagnostic-only when the initial import could not complete.
  if (includeLegacy && !await db.settings.get(initializedKey)) data.legacy = await exportLegacyData()
  return data
}
