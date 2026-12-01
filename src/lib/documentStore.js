import Dexie from 'dexie'
import { DEFAULT_LAYOUT, hasContent, validateDocument } from './document'
import { exportLegacyData, readLegacyDocument } from './legacyDocument'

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

async function writeRevision(db, metadata, document, previous) {
  if (previous) await db.revisions.add({ documentId: metadata.documentId, document: previous.document, savedAt: previous.savedAt, revision: previous.revision })
  const record = { ...metadata, revision: (previous?.revision ?? 0) + 1, savedAt: new Date().toISOString(), document }
  await db.documents.put(record)
  if (hasContent(document)) await db.lastNonempty.put({ documentId: record.documentId, document, revision: record.revision, savedAt: record.savedAt })
  const oldEntries = await documentHistory(db, record.documentId).reverse().offset(HISTORY_LIMIT).primaryKeys()
  await db.revisions.bulkDelete(oldEntries)
  return record
}

async function insertDocument(db, id, name, document) {
  const metadata = { documentId: id, ...normalizedName(name) }
  if (await db.documents.where('nameKey').equals(metadata.nameKey).count()) throw new Error('A document with that name already exists.')
  return writeRevision(db, metadata, validateDocument(document), null)
}

export async function initializeDocuments(db = documentStore, readInitialDocument = readLegacyDocument) {
  if (await db.settings.get(initializedKey)) return
  const initial = await readInitialDocument()
  await db.transaction('rw', db.documents, db.revisions, db.lastNonempty, db.settings, async () => {
    if (await db.settings.get(initializedKey)) return
    await insertDocument(db, DEFAULT_DOCUMENT_ID, 'default', initial || emptyDocument())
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

export async function saveDocument(documentId, document, expectedRevision, db = documentStore) {
  const validated = validateDocument(document)
  return db.transaction('rw', db.documents, db.revisions, db.lastNonempty, async () => {
    const previous = await getDocument(documentId, db)
    if (previous.revision !== expectedRevision) {
      throw new Error('Another tab saved a newer version of this document. Export your changes, then reload before saving again.')
    }
    if (JSON.stringify(previous.document) === JSON.stringify(validated)) return previous
    return writeRevision(db, { documentId: previous.documentId, name: previous.name, nameKey: previous.nameKey }, validated, previous)
  })
}

export async function listRecoveryVersions(documentId, db = documentStore) {
  return db.transaction('r', db.revisions, db.lastNonempty, async () => {
    const history = await documentHistory(db, documentId).reverse().toArray()
    const nonempty = await db.lastNonempty.get(documentId)
    return nonempty ? [{ ...nonempty, id: 'last-nonempty', label: 'Last nonempty save' }, ...history] : history
  })
}

export async function exportStoredData(documentId, db = documentStore) {
  const data = await db.transaction('r', db.documents, db.revisions, db.lastNonempty, async () => ({
    format: 'epigrams-recovery-data', version: 2, documentId,
    documents: await db.documents.where('documentId').equals(documentId).toArray(),
    history: await documentHistory(db, documentId).toArray(),
    lastNonempty: await db.lastNonempty.where('documentId').equals(documentId).toArray(),
  }))
  // Original records are diagnostic-only when the initial import could not complete.
  if (!await db.settings.get(initializedKey)) data.legacy = await exportLegacyData()
  return data
}
