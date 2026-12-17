import assert from 'node:assert/strict'
import test from 'node:test'
import { DatabaseSync } from 'node:sqlite'
import {
  mkdtempSync,
  readFileSync,
  writeFileSync,
  rmSync,
  readdirSync,
  symlinkSync,
  chmodSync,
  statSync,
  linkSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { textFile } from 'editor-sdk/node'
import { federate, sourceText, keyedMap } from 'editor-sdk/engines'
import { connect } from 'editor-sdk/agent'
import { draft } from 'editor-sdk'

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'editor-storage-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const path = join(dir, 'page.html')
  const original = '\ufeff<!-- 春 -->\r\n<title>春</title>\r\n'
  writeFileSync(path, original, { mode: 0o640 })
  function open() {
    const f = textFile(path)
    const start = f.text.lastIndexOf('春')
    return federate(
      { page: sourceText(path, f.text, { title: [start, start + 1] }) },
      {
        persist: ({ page }) => f.replace(page.before.text, page.after.text),
      },
    )
  }
  return { dir, path, original, open, read: () => readFileSync(path, 'utf8') }
}

test('preview never writes, failed storage retains approval, undo and redo obey external revisions', (t) => {
  const { dir, path, original, open, read } = fixture(t)
  const s = open(),
    stale = open()
  const host = connect(s, 'copy', ['page.title'])
  const events = []
  s.subscribe((r) => events.push([r.origin, read(), s.snapshot('page').state.text]))
  const { key } = host.tools.propose([s.edit('page.title', '夏🌱')])
  host.review(key)
  assert.equal(read(), original)
  const lock = path + '.editor-sdk.lock'
  writeFileSync(lock, 'another writer')
  assert.throws(() => host.accept(key), /EEXIST/)
  assert.equal(readFileSync(lock, 'utf8'), 'another writer')
  assert.equal(host.tools.decision(key).status, 'pending')
  assert.equal(s.revision, 0)
  assert.equal(s.canUndo, false)
  assert.deepEqual(events, [])
  rmSync(lock)
  host.accept(key)
  const changed = original.replace('>春<', '>夏🌱<')
  assert.equal(read(), changed)
  assert.equal(statSync(path).mode & 0o777, 0o640)
  s.undo()
  assert.equal(read(), original)
  // Same bytes, different file revision after commit and undo.
  assert.throws(() => stale.commit([stale.edit('page.title', '秋')]), /File conflict/)
  s.redo()
  assert.deepEqual(events, [
    ['agent/copy', changed, changed],
    ['undo', original, original],
    ['redo', changed, changed],
  ])
  writeFileSync(path, 'external')
  assert.throws(() => s.undo(), /File conflict/)
  assert.equal(s.revision, 3)
  assert.equal(s.canUndo, true)
  assert.equal(s.canRedo, false)
  assert.equal(read(), 'external')
  assert.deepEqual(readdirSync(dir), ['page.html'])
})

test('failed file checks preserve external edits, permissions and invalid bytes', (t) => {
  const { dir, path, open, original, read } = fixture(t)
  const s = open()
  assert.throws(() => s.commit([s.edit('page.title', '\ud800')]), /Unicode/)
  assert.equal(read(), original)
  chmodSync(path, 0o444)
  const ro = open()
  assert.throws(() => ro.commit([ro.edit('page.title', 'B')]), /Read-only/)
  chmodSync(path, 0o640)
  symlinkSync(path, join(dir, 'alias'))
  assert.throws(() => textFile(join(dir, 'alias')), /regular/)
  linkSync(path, join(dir, 'hard'))
  assert.throws(() => textFile(path), /regular/)
  rmSync(join(dir, 'hard'))
  writeFileSync(path, Buffer.from([255]))
  assert.throws(() => textFile(path), /UTF-8/)
  assert.deepEqual(readFileSync(path), Buffer.from([255]))
})

test('one SQLite transaction rolls back two engines on a stale second row and survives reopen', (t) => {
  const { dir } = fixture(t)
  const path = join(dir, 'artifact.db')
  let db = new DatabaseSync(path)
  t.after(() => db.close())
  db.exec(
    "CREATE TABLE docs(id TEXT PRIMARY KEY, body TEXT); INSERT INTO docs VALUES ('a','A'),('b','B')",
  )
  const rows = () =>
    db
      .prepare('SELECT body FROM docs ORDER BY id')
      .all()
      .map((r) => r.body)
  let attempts = 0
  const s = federate(
    { a: sourceText('a', 'A', { title: [0, 1] }), b: sourceText('b', 'B', { title: [0, 1] }) },
    {
      persist(writes) {
        attempts++
        db.exec('BEGIN IMMEDIATE')
        try {
          for (const [id, { before, after }] of Object.entries(writes)) {
            const result = db
              .prepare('UPDATE docs SET body=? WHERE id=? AND body=?')
              .run(after.text, id, before.text)
            if (!result.changes) throw Error('Storage conflict: ' + id)
          }
          db.exec('COMMIT')
          return true
        } catch (error) {
          db.exec('ROLLBACK')
          throw error
        }
      },
    },
  )
  const candidate = draft(s, ['a.title', 'b.title'])
  candidate.set('a.title', 'first')
  candidate.set('b.title', 'second')
  candidate.preview()
  assert.equal(attempts, 0)
  const external = new DatabaseSync(path)
  external.exec("UPDATE docs SET body='human' WHERE id='b'")
  assert.throws(() => candidate.commit(), /Storage conflict: b/)
  assert.deepEqual(rows(), ['A', 'human'])
  assert.equal(s.revision, 0)
  assert.equal(s.snapshot('a').state.text, 'A')
  external.exec("UPDATE docs SET body='B' WHERE id='b'")
  external.close()
  candidate.commit()
  s.undo()
  assert.deepEqual(rows(), ['A', 'B'])
  s.redo()
  db.close()
  db = new DatabaseSync(path)
  assert.deepEqual(rows(), ['first', 'second'])
  assert.equal(attempts, 4)
})

test('failed adoption and redo retain snapshots and history, observer errors cannot reopen approval', () => {
  let ok = false
  const s = federate({ data: keyedMap('a', new Map([['n', 0]])) }, { persist: () => ok })
  const base = s.snapshot('data')
  const next = new Map([['n', 1]])
  assert.throws(() => s.adopt(base, next), /Storage rejected/)
  assert.deepEqual(s.snapshot('data'), base)
  ok = true
  s.adopt(base, next)
  s.undo()
  ok = false
  assert.throws(() => s.redo(), /Storage rejected/)
  assert.equal(s.canRedo, true)
  assert.equal(s.revision, 2)
  ok = true
  s.redo()
  const h = connect(s, 'agent', ['data.n'])
  const { key } = h.tools.propose([s.edit('data.n', 2)])
  s.subscribe(() => {
    throw Error('observer')
  })
  s.onError(() => {
    throw Error('logger')
  })
  h.accept(key)
  assert.equal(h.tools.decision(key).status, 'accepted')
  assert.equal(s.read('data.n'), 2)
})

test(
  'two processes with the same base publish exactly one complete file',
  { timeout: 10000 },
  async (t) => {
    const { dir, path, read, original } = fixture(t)
    const { spawn } = await import('node:child_process')
    const { once } = await import('node:events')
    const childSource = `
    import {textFile} from 'editor-sdk/node'
    const file=textFile(process.argv[1])
    process.once('message', value=>{
      try {
        file.replace(file.text,value)
        process.send('saved')
      } catch(error) {
        if(error.code!=='EEXIST' && !error.message.startsWith('File conflict:')) throw error
        process.send('conflict')
      } finally {process.disconnect()}
    })
    process.send(file.text)
  `
    const candidates = ['A'.repeat(131072), 'B'.repeat(131072)]
    const writers = candidates.map(() => {
      const child = spawn(process.execPath, ['--input-type=module', '-e', childSource, path], {
        stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
      })
      t.after(() => {
        if (child.exitCode === null) child.kill()
      })
      return { child, ready: once(child, 'message'), exit: once(child, 'exit') }
    })
    for (const writer of writers) assert.equal((await writer.ready)[0], original)
    const result = await Promise.all(
      writers.map(async ({ child, exit }, i) => {
        const message = once(child, 'message')
        child.send(candidates[i])
        assert.deepEqual(await exit, [0, null])
        return (await message)[0]
      }),
    )
    assert.deepEqual([...result].sort(), ['conflict', 'saved'])
    assert.equal(read(), candidates[result.indexOf('saved')])
    assert.deepEqual(readdirSync(dir), ['page.html'])
  },
)
