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
