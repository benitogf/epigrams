import { createBackup, parseBackup } from './document'

const ITERATIONS = 600000
const FORMAT = 'epigrams-encrypted'
const encoder = new TextEncoder()

function encode(bytes) {
  let binary = ''
  for (let offset = 0; offset < bytes.length; offset += 8192) binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192))
  return btoa(binary)
}

function decode(value, length) {
  if (typeof value !== 'string' || !/^[A-Za-z0-9+/]*={0,2}$/.test(value)) throw new Error('Invalid encrypted data.')
  const bytes = Uint8Array.from(atob(value), character => character.charCodeAt(0))
  if (encode(bytes) !== value || (length && bytes.length !== length)) throw new Error('Invalid encrypted data.')
  return bytes
}

export function isEncrypted(value) { return value?.format === FORMAT }
export function isProtected(record) { return !!record.keyCheck || isEncrypted(record.document) }

export async function verifyProtection(record, protection) {
  requireProtection(record.keyCheck || record.document, protection)
  await decryptValue(record.keyCheck || record.document, protection)
}

function parameters(envelope) {
  if (!isEncrypted(envelope) || envelope.version !== 1 || envelope.kdf !== 'PBKDF2-SHA256' || envelope.iterations !== ITERATIONS) throw new Error('Unsupported encryption format or key derivation settings.')
  decode(envelope.salt, 16)
  return { format: FORMAT, version: 1, kdf: 'PBKDF2-SHA256', iterations: ITERATIONS, salt: envelope.salt }
}

export async function createProtection(passphrase, envelope) {
  if (typeof passphrase !== 'string' || (!envelope && passphrase.length < 12) || passphrase.length > 1024) throw new Error('Use a passphrase between 12 and 1024 characters.')
  const header = envelope ? parameters(envelope) : { format: FORMAT, version: 1, kdf: 'PBKDF2-SHA256', iterations: ITERATIONS, salt: encode(crypto.getRandomValues(new Uint8Array(16))) }
  const material = await crypto.subtle.importKey('raw', encoder.encode(passphrase), 'PBKDF2', false, ['deriveKey'])
  const key = await crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', iterations: ITERATIONS, salt: decode(header.salt, 16) }, material, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'])
  return { key, header }
}

export function requireProtection(envelope, protection) {
  const header = parameters(envelope)
  if (!protection || JSON.stringify(header) !== JSON.stringify(protection.header)) throw new Error('Unlock this document again before saving. Its encryption settings may have changed in another tab.')
}

export async function encryptValue(value, protection) {
  const iv = crypto.getRandomValues(new Uint8Array(12))
  const data = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: encoder.encode(JSON.stringify(protection.header)) }, protection.key, encoder.encode(JSON.stringify(value)))
  return { ...protection.header, iv: encode(iv), data: encode(new Uint8Array(data)) }
}

export async function decryptValue(envelope, protection) {
  requireProtection(envelope, protection)
  try {
    const bytes = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: decode(envelope.iv, 12), additionalData: encoder.encode(JSON.stringify(protection.header)) }, protection.key, decode(envelope.data))
    return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))
  } catch { throw new Error('Unable to decrypt. The passphrase is incorrect or the encrypted data is damaged.') }
}

export async function exportBackup(document, protection) {
  const backup = createBackup(document)
  return protection ? encryptValue(backup, protection) : backup
}

export function readBackupEnvelope(text) {
  try { return JSON.parse(text) } catch { throw new Error('This file is not valid JSON.') }
}

export async function importBackup(text, passphrase) {
  const value = readBackupEnvelope(text)
  if (!isEncrypted(value)) return { document: parseBackup(text), protection: null }
  const protection = await createProtection(passphrase, value)
  const backup = await decryptValue(value, protection)
  return { document: parseBackup(JSON.stringify(backup)), protection }
}
