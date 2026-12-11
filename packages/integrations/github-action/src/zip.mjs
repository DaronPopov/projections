// Reads a ZIP archive, as GitHub serves an Actions artifact, into memory: stored and deflated entries, with each name
// kept inside the archive and the total size bounded, so an artifact from a pull request's run can't write outside
// its directory or exhaust the runner. No dependencies; Node 20 or later.
import {mkdirSync, writeFileSync} from 'node:fs'
import path from 'node:path'
import {inflateRawSync} from 'node:zlib'

/** ZIP record signatures. */
const endOfDirectory = 0x06054b50
const directoryEntry = 0x02014b50
const localHeader = 0x04034b50
/** Where an end-of-central-directory record may start: its fixed part, then a comment of at most 65,535 bytes. */
const endRecordBytes = 22
const maxCommentBytes = 0xffff
/** Compression methods: stored and deflated, the two Actions artifacts use. */
const stored = 0
const deflated = 8
/** The most entries one archive may hold: a projections artifact has a few per projection, at most 60 of them. */
export const maxEntries = 1000

/** A safe relative path for an entry name, or undefined for a directory, an absolute name or one that leaves. */
export function entryPath(name) {
  if (name.endsWith('/')) return undefined
  if (name.includes('\\') || name.includes('\0') || name.startsWith('/') || /^[A-Za-z]:/u.test(name)) {
    throw new Error(`The archive has an unsafe entry name ${JSON.stringify(name)}`)
  }
  const parts = name.split('/')
  if (parts.some(part => part === '' || part === '.' || part === '..')) {
    throw new Error(`The archive has an unsafe entry name ${JSON.stringify(name)}`)
  }
  return parts.join('/')
}

/**
 * The files in a ZIP archive, `[[name, bytes], …]`, whose sizes add up to at most `limit` bytes. Encrypted entries,
 * ZIP64 archives and other compression methods are refused.
 * @param {Buffer} archive
 * @param {number} limit
 * @returns {[string, Buffer][]}
 */
export function unzip(archive, limit) {
  let end = -1
  for (let offset = archive.length - endRecordBytes; offset >= Math.max(0, archive.length - endRecordBytes - maxCommentBytes); offset--) {
    if (archive.readUInt32LE(offset) === endOfDirectory) {
      end = offset
      break
    }
  }
  if (end < 0) throw new Error('Not a ZIP archive')
  const count = archive.readUInt16LE(end + 10)
  let offset = archive.readUInt32LE(end + 16)
  if (count > maxEntries) throw new Error(`The archive has ${count} entries; at most ${maxEntries} are read`)
  const files = []
  const names = new Set()
  let total = 0
  for (let index = 0; index < count; index++) {
    if (archive.readUInt32LE(offset) !== directoryEntry) throw new Error('The archive has a damaged central directory')
    const flags = archive.readUInt16LE(offset + 8)
    const method = archive.readUInt16LE(offset + 10)
    const compressed = archive.readUInt32LE(offset + 20)
    const size = archive.readUInt32LE(offset + 24)
    const nameLength = archive.readUInt16LE(offset + 28)
    const extraLength = archive.readUInt16LE(offset + 30)
    const commentLength = archive.readUInt16LE(offset + 32)
    const local = archive.readUInt32LE(offset + 42)
    const name = archive.subarray(offset + 46, offset + 46 + nameLength).toString('utf8')
    offset += 46 + nameLength + extraLength + commentLength
    const relative = entryPath(name)
    if (!relative) continue
    if (flags & 1) throw new Error(`The archive's entry ${name} is encrypted`)
    if (compressed === 0xffffffff || size === 0xffffffff) throw new Error('ZIP64 archives are not read')
    if (names.has(relative)) throw new Error(`The archive has ${name} twice`)
    names.add(relative)
    total += size
    if (total > limit) throw new Error(`The archive's files exceed ${limit} bytes`)
    if (archive.readUInt32LE(local) !== localHeader) throw new Error(`The archive's entry ${name} is damaged`)
    const start = local + 30 + archive.readUInt16LE(local + 26) + archive.readUInt16LE(local + 28)
    const data = archive.subarray(start, start + compressed)
    let bytes
    if (method === stored) bytes = Buffer.from(data)
    else if (method === deflated) bytes = inflateRawSync(data, {maxOutputLength: Math.max(size, 1)})
    else throw new Error(`The archive's entry ${name} uses compression method ${method}`)
    if (bytes.length !== size) throw new Error(`The archive's entry ${name} isn't the size it records`)
    files.push([relative, bytes])
  }
  return files
}

/** Writes `files` (as `unzip` returns them) under `directory`. */
export function writeFiles(directory, files) {
  for (const [name, bytes] of files) {
    const file = path.join(directory, ...name.split('/'))
    mkdirSync(path.dirname(file), {recursive: true})
    writeFileSync(file, bytes)
  }
}
