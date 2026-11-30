import Dexie from 'dexie'
import { hasContent, validateDocument } from './document'

export const HISTORY_LIMIT = 20

export function createDocumentStore(name = 'epigrams-documents') {
  const db = new Dexie(name)
  db.version(1).stores({ documents: 'id', history: '++id' })
  return db
}

export const documentStore = createDocumentStore()

export async function saveDocument(document, expectedRevision, db = documentStore) {
  const validated = validateDocument(document)
  return db.transaction('rw', db.documents, db.history, async () => {
    const previous = await db.documents.get('current')
    if ((previous?.revision ?? null) !== expectedRevision) {
      throw new Error('Another tab saved a newer version. Export your changes, then reload before saving again.')
    }
    if (previous && JSON.stringify(previous.document) === JSON.stringify(validated)) return previous
    if (previous) await db.history.add({ document: previous.document, savedAt: previous.savedAt, revision: previous.revision })
    const record = { id: 'current', revision: (previous?.revision ?? 0) + 1, savedAt: new Date().toISOString(), document: validated }
    await db.documents.put(record)
    if (hasContent(validated)) await db.documents.put({ ...record, id: 'last-nonempty' })
    const oldEntries = await db.history.orderBy('id').reverse().offset(HISTORY_LIMIT).primaryKeys()
    await db.history.bulkDelete(oldEntries)
    return record
  })
}

export async function listRecoveryVersions(db = documentStore) {
  const history = await db.history.orderBy('id').reverse().toArray()
  const nonempty = await db.documents.get('last-nonempty')
  return nonempty ? [{ ...nonempty, label: 'Last nonempty save' }, ...history] : history
}

export async function exportStoredData(db = documentStore) {
  return db.transaction('r', db.documents, db.history, async () => ({
    format: 'epigrams-recovery-data', version: 1,
    documents: await db.documents.toArray(), history: await db.history.toArray(),
  }))
}
