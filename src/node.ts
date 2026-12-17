import {
  closeSync,
  fchmodSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
  type BigIntStats,
} from 'node:fs'
import { resolve } from 'node:path'
import { Buffer } from 'node:buffer'

function revision(stat: BigIntStats) {
  return [stat.dev, stat.ino, stat.size, stat.mtimeNs, stat.mode, stat.uid, stat.gid].join('/')
}

/** Existing regular UTF-8 file in a trusted directory. Use one handle per session. */
export function textFile(filename: string) {
  const path = resolve(filename)
  const pending = path + '.editor-sdk.lock'
  function inspect() {
    const stat = lstatSync(path, { bigint: true })
    if (!stat.isFile() || stat.nlink !== 1n)
      throw Error('Expected a regular file with one link: ' + path)
    return stat
  }
  let expected = revision(inspect())
  const bytes = readFileSync(path)
  const text = bytes.toString('utf8')
  if (!Buffer.from(text).equals(bytes)) throw Error('Invalid UTF-8: ' + path)
  function check(before: string) {
    const stat = inspect()
    if (revision(stat) !== expected || !readFileSync(path).equals(Buffer.from(before)))
      throw Error('File conflict: ' + path)
    return stat
  }
  check(text)
  function replace(before: string, after: string) {
    const output = Buffer.from(after)
    if (output.toString('utf8') !== after) throw Error('Invalid Unicode: ' + path)
    // An exclusive sibling doubles as the writer lock. Rename publishes and releases it.
    const fd = openSync(pending, 'wx', 0o600)
    try {
      let next: string
      try {
        const stat = check(before)
        if ((stat.mode & 0o222n) === 0n) throw Error('Read-only file: ' + path)
        writeFileSync(fd, output)
        fchmodSync(fd, Number(stat.mode & 0o777n))
        fsyncSync(fd)
        next = revision(fstatSync(fd, { bigint: true }))
      } finally {
        closeSync(fd)
      }
      check(before)
      renameSync(pending, path)
      expected = next
      return true
    } catch (error) {
      unlinkSync(pending)
      throw error
    }
  }
  return { text, replace }
}
