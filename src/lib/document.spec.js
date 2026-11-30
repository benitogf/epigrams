import { describe, it, expect } from 'vitest'
import { createBackup, parseBackup, DEFAULT_LAYOUT, validateDocument } from './document'

const document = { delta: { ops: [{ insert: 'Notes', attributes: { bold: true, color: '#f00' } },
  { insert: { image: 'data:image/png;base64,aGVsbG8=' } }, { insert: '\n' }] }, layout: { paper: 'letter', orientation: 'landscape', margin: 'narrow' } }

describe('portable backups', () => {
  it('round trips formatting, embedded images, and layout without mutating the input', () => {
    const before = JSON.stringify(document)
    expect(parseBackup(JSON.stringify(createBackup(document)))).toEqual(document)
    expect(JSON.stringify(document)).toBe(before)
  })

  it.each([
    { delta: { ops: [{ delete: 2 }] } },
    { delta: { ops: [{ insert: { image: 'missing-image-id' } }, { insert: '\n' }] } },
    { delta: { ops: [{ insert: 'text\n', attributes: { link: 'javascript:alert(1)' } }] } },
    { delta: { ops: [{ insert: 'text\n' }] }, layout: { ...DEFAULT_LAYOUT, paper: 'unknown' } },
    { delta: { ops: [{ insert: 'incomplete' }] } },
  ])('rejects damaged or unsupported documents before import: %j', invalid => {
    expect(() => validateDocument(invalid)).toThrow()
  })

  it('rejects unknown formats and future versions', () => {
    expect(() => parseBackup('not json')).toThrow('valid JSON')
    expect(() => parseBackup(JSON.stringify({ ...createBackup(document), version: 2 }))).toThrow('version 1')
  })

  it('preserves image dimensions and alt text emitted by Quill when pasting HTML', () => {
    const withImage = structuredClone(document)
    withImage.delta.ops[1].attributes = { width: '250px', height: '250px', alt: 'A useful diagram' }
    expect(parseBackup(JSON.stringify(createBackup(withImage)))).toEqual(withImage)
  })
})
