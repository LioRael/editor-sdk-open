import assert from 'node:assert/strict'
import test from 'node:test'
import { session } from 'editor-sdk'
import { connect } from 'editor-sdk/agent'
import { autosave } from 'editor-sdk/storage'
import { federate, sourceText } from 'editor-sdk/engines'

function setup(write) {
  const editor = session({ body: { source: 'note', value: 'start' } })
  const saves = autosave(editor, { version: 'v0', capture: () => editor.read('body'), write })
  const edit = (value) => editor.commit([editor.edit('body', value)])
  return { editor, saves, edit }
}

test('one write in flight, newer edits coalesce and flush waits for the newest snapshot', async () => {
  const calls = []
  const first = Promise.withResolvers()
  const second = Promise.withResolvers()
  const { editor, saves, edit } = setup((value, version) => {
    calls.push([value, version])
    return calls.length === 1 ? first.promise : second.promise
  })
  const phases = []
  saves.subscribe((s) => phases.push([s.phase, s.revision, s.savedRevision]))
  saves.subscribe(() => {
    throw Error('failed view')
  })
  const host = connect(editor, 'copy', ['body'])
  const { key } = host.tools.propose([editor.edit('body', 'first')])
  host.review(key)
  await saves.flush()
  assert.equal(calls.length, 0)
  host.accept(key)
  assert.equal(host.tools.decision(key).status, 'accepted')
  assert.equal(saves.status().phase, 'queued')
  const done = saves.flush()
  await Promise.resolve()
  assert.deepEqual(calls, [['first', 'v0']])
  for (let i = 0; i < 1000; i++) edit(String(i))
  editor.undo()
  assert.equal(saves.status().revision, 1002)
  assert.throws(() => saves.close({ discardPending: true }), /flush/)
  first.resolve('v1')
  await Promise.resolve()
  assert.deepEqual(calls, [
    ['first', 'v0'],
    ['998', 'v1'],
  ])
  assert.equal(saves.status().savedRevision, 1)
  second.resolve('v2')
  assert.equal((await done).savedRevision, 1002)
  assert.deepEqual(phases, [
    ['queued', 1, 0],
    ['saving', 1, 0],
    ['saving', 1002, 1],
    ['saved', 1002, 1002],
  ])
  saves.close()
  editor.redo()
  assert.equal(calls.length, 2)
  await assert.rejects(saves.flush(), /closed/)
})

test('offline failure retains later edits, retries the latest state and stops on ambiguous acknowledgement', async () => {
  const attempts = []
  const { edit, saves, editor } = setup(async (text, expected) => {
    attempts.push([text, expected])
    if (attempts.length === 1) throw Error('offline')
    if (attempts.length === 2) return 'v1'
    if (attempts.length === 3) throw Error('lost acknowledgement')
    return false
  })
  edit('A')
  await assert.rejects(saves.flush(), /offline/)
  edit('B')
  assert.equal(saves.status().phase, 'failed')
  assert.throws(() => saves.close(), /Unsaved/)
  await saves.retry()
  edit('C')
  await assert.rejects(saves.flush(), /lost acknowledgement/)
  edit('D')
  await assert.rejects(saves.retry(), /conflict/)
  edit('E')
  await assert.rejects(saves.retry(), /Only failed/)
  await assert.rejects(saves.flush(), /conflict/)
  assert.deepEqual(attempts, [
    ['A', 'v0'],
    ['B', 'v0'],
    ['C', 'v1'],
    ['D', 'v1'],
  ])
  assert.equal(editor.read('body'), 'E')
  assert.equal(saves.status().savedRevision, 2)
  assert.equal(saves.status().phase, 'conflict')
  saves.close({ discardPending: true })
  assert.equal(editor.read('body'), 'E')
})

test('capture failure, invalid acknowledgements and same-turn edits across two sources', async () => {
  const s = federate({ a: sourceText('a', 'a', { x: [0, 1] }), b: sourceText('b', 'b', { x: [0, 1] }) })
  let captures = 0
  const writes = []
  const saver = autosave(s, {
    version: 'start',
    capture() {
      if (++captures === 1) throw Error('encode')
      return [s.snapshot('a').state.text, s.snapshot('b').state.text]
    },
    async write(value) {
      writes.push(value)
      return writes.length === 1 ? 'start' : 'v1'
    },
  })
  s.commit([s.edit('a.x', 'A'), s.edit('b.x', 'B')])
  s.undo()
  s.redo()
  await assert.rejects(saver.flush(), /encode/)
  await assert.rejects(saver.retry(), /version/)
  assert.equal(saver.status().savedRevision, 0)
  s.commit([s.edit('b.x', 'updated')])
  await saver.retry()
  assert.deepEqual(writes, [
    ['A', 'B'],
    ['A', 'updated'],
  ])
  assert.equal(captures, 3)
  saver.close()
})

test('bounded save window coalesces separate turns and flush bypasses the timer', async () => {
  const s = session({ x: { value: 0, source: 'data' } })
  let flushed
  s.subscribe(() => {
    if (s.read('x') === 2) flushed = saves.flush()
  })
  const saved = []
  const saves = autosave(s, {
    version: 'a',
    delayMs: 60000,
    capture: () => s.read('x'),
    async write(snapshot) {
      saved.push(snapshot)
      return 'b'
    },
  })
  s.commit([s.edit('x', 1)])
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(saves.status().phase, 'queued')
  assert.deepEqual(saved, [])
  s.commit([s.edit('x', 2)])
  assert.equal((await flushed).savedRevision, 2)
  assert.deepEqual(saved, [2])
  s.commit([s.edit('x', 3)])
  assert.throws(() => saves.close(), /Unsaved/)
  saves.close({ discardPending: true })
  assert.deepEqual(saved, [2])
})

test('scheduled save runs automatically without a flush', { timeout: 2000 }, async () => {
  const s = session({ x: { value: 0, source: 'data' } })
  const done = Promise.withResolvers()
  const saves = autosave(s, {
    version: 'a',
    delayMs: 5,
    capture: () => s.read('x'),
    write: async (x) => String(x),
  })
  saves.subscribe((status) => {
    if (status.phase === 'saved') done.resolve(status)
  })
  s.commit([s.edit('x', 4)])
  assert.equal((await done.promise).version, '4')
  saves.close()
})
