export const DEFAULT_LAYOUT = { paper: 'a4', orientation: 'portrait', margin: 'normal' }
export const PAPER_SIZES = { a4: [210, 297], letter: [215.9, 279.4], legal: [215.9, 355.6] }
export const MARGINS = { normal: 20, narrow: 10, wide: 30 }

export function validateLayout(layout = DEFAULT_LAYOUT) {
  if (!layout || !Object.hasOwn(PAPER_SIZES, layout.paper) ||
      !['portrait', 'landscape'].includes(layout.orientation) || !Object.hasOwn(MARGINS, layout.margin)) {
    throw new Error('The document has an unsupported page layout.')
  }
  return { paper: layout.paper, orientation: layout.orientation, margin: layout.margin }
}

function validateAttributes(attributes) {
  if (attributes === undefined) return undefined
  if (!attributes || typeof attributes !== 'object' || Array.isArray(attributes)) throw new Error('Invalid text formatting.')
  const validators = {
    bold: value => typeof value === 'boolean', italic: value => typeof value === 'boolean',
    underline: value => typeof value === 'boolean', strike: value => typeof value === 'boolean',
    code: value => typeof value === 'boolean',
    blockquote: value => typeof value === 'boolean',
    color: value => typeof value === 'string' && /^(#[\da-f]{3,8}|[a-z]+|rgba?\([\d., %]+\))$/i.test(value),
    background: value => typeof value === 'string' && /^(#[\da-f]{3,8}|[a-z]+|rgba?\([\d., %]+\))$/i.test(value),
    align: value => ['center', 'right', 'justify'].includes(value),
    list: value => ['ordered', 'bullet', 'checked', 'unchecked'].includes(value),
    indent: value => Number.isInteger(value) && value >= 0 && value <= 8,
    header: value => Number.isInteger(value) && value >= 1 && value <= 6,
    link: value => typeof value === 'string' && /^(https?:|mailto:|tel:)/i.test(value),
    script: value => ['sub', 'super'].includes(value),
    font: value => ['serif', 'monospace'].includes(value),
    size: value => ['small', 'large', 'huge'].includes(value),
    'code-block': value => typeof value === 'boolean' || typeof value === 'string',
    direction: value => value === 'rtl',
    table: value => typeof value === 'string',
    alt: value => typeof value === 'string',
    width: value => typeof value === 'string' && /^(auto|\d+(\.\d+)?(px|em|rem|%|vw|vh)?)$/.test(value),
    height: value => typeof value === 'string' && /^(auto|\d+(\.\d+)?(px|em|rem|%|vw|vh)?)$/.test(value),
  }
  for (const [name, value] of Object.entries(attributes)) {
    if (!Object.hasOwn(validators, name) || !validators[name](value)) throw new Error(`Unsupported formatting: ${name}`)
  }
  return { ...attributes }
}

export function validateDocument(document) {
  const ops = document?.delta?.ops
  if (!Array.isArray(ops) || !ops.length || ops.length > 100000) throw new Error('The document does not contain valid text operations.')
  const delta = { ops: ops.map(op => {
    if (!op || typeof op !== 'object' || Object.keys(op).some(key => !['insert', 'attributes'].includes(key))) {
      throw new Error('Only complete documents can be imported, not editing operations.')
    }
    let insert = op.insert
    if (typeof insert !== 'string') {
      if (!insert || Object.keys(insert).length !== 1 || typeof insert.image !== 'string' ||
          !/^(data:image\/(png|jpeg|gif|webp|bmp|apng|svg\+xml|vnd\.microsoft\.icon);base64,|https?:\/\/)/i.test(insert.image)) {
        throw new Error('The document contains an invalid or missing image.')
      }
      insert = { image: insert.image }
    }
    const attributes = validateAttributes(op.attributes)
    return attributes ? { insert, attributes } : { insert }
  }) }
  if (typeof delta.ops.at(-1).insert !== 'string' || !delta.ops.at(-1).insert.endsWith('\n')) {
    throw new Error('The document must end with a newline.')
  }
  return { delta, layout: validateLayout(document.layout) }
}

export function createBackup(document) {
  return { format: 'epigrams', version: 1, exportedAt: new Date().toISOString(), document: validateDocument(document) }
}

export function parseBackup(text) {
  let backup
  try { backup = JSON.parse(text) } catch { throw new Error('This file is not valid JSON.') }
  if (backup.format !== 'epigrams' || backup.version !== 1) throw new Error('Choose an epigrams JSON backup (version 1).')
  return validateDocument(backup.document)
}

export function hasContent(document) {
  return document.delta.ops.some(op => typeof op.insert !== 'string' || op.insert.trim().length > 0)
}

export function pageDimensions(layout) {
  const [width, height] = PAPER_SIZES[layout.paper]
  return layout.orientation === 'portrait' ? [width, height] : [height, width]
}
