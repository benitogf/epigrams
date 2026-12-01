import Dexie from 'dexie'
import { DEFAULT_LAYOUT, validateDocument } from './document'

export async function readLegacyDocument() {
  if (!await Dexie.exists('c137')) return null
  const { default: wh } = await import('./C137')
  const db = await wh.db.open()
  const id = await wh.session.hash('wei')
  const record = await db.items.get(`item:public:${id}`)
  if (!record) {
    if (await db.items.where('id').startsWith('item:public:').count()) {
      throw new Error('The previous document is missing, but stored items remain. Export recovery data before starting over.')
    }
    return null
  }
  const content = await wh.session.unpack(record.data, 'public')
  if (!content?.data?.ops) throw new Error('The previous document could not be decoded. Its original data has been kept.')
  for (const op of content.data.ops) {
    const image = op.insert?.image
    if (!image || /^(data:image\/|https?:\/\/)/i.test(image)) continue
    const storedImage = await db.items.get(`item:public:${image}`)
    if (!storedImage) throw new Error('An image in the previous document is missing. Its original data has been kept.')
    const decoded = await wh.session.unpack(storedImage.data, 'public')
    if (!decoded?.data) throw new Error('An image in the previous document could not be decoded.')
    op.insert.image = decoded.data
  }
  return validateDocument({ delta: content.data, layout: DEFAULT_LAYOUT })
}

export async function exportLegacyData() {
  if (!await Dexie.exists('c137')) return []
  const db = new Dexie('c137')
  try {
    await db.open()
    return await db.table('items').toArray()
  } finally { db.close() }
}

// Archive each original before deleting it. A crash leaves either the source, its
// encrypted archive, or both. Process one row at a time for image-heavy databases.
export async function retireLegacyData(archive) {
  const legacyKeys = Object.keys(localStorage).filter(key => /^(item|hub):/.test(key))
  for (const id of legacyKeys) {
    const data = localStorage.getItem(id)
    if (data === null) continue
    await archive({ id, data, source: 'localStorage' })
    if (localStorage.getItem(id) !== data) throw new Error('An older tab changed legacy data. Close it and retry protecting older copies.')
    localStorage.removeItem(id)
  }
  const legacySession = sessionStorage.getItem('hub')
  if (legacySession !== null) {
    await archive({ id: 'hub', data: legacySession, source: 'sessionStorage' })
    sessionStorage.removeItem('hub')
  }
  if (!await Dexie.exists('c137')) return
  const db = new Dexie('c137')
  try {
    await db.open()
    const items = db.table('items')
    const keys = await items.toCollection().primaryKeys()
    for (const key of keys) {
      const row = await items.get(key)
      if (!row) continue
      await archive(row)
      await db.transaction('rw', items, async () => {
        if (JSON.stringify(await items.get(key)) !== JSON.stringify(row)) throw new Error('An older tab changed legacy data. Close other Epigrams tabs, then retry protecting older copies.')
        await items.delete(key)
      })
    }
    if (await items.count()) throw new Error('Older data remains. Close other Epigrams tabs, then retry protecting older copies.')
  } finally { db.close() }
}
