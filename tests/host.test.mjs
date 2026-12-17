import test from 'node:test'
import assert from 'node:assert/strict'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { session, view } from 'editor-sdk'
import { assign, expose } from 'editor-sdk/agent'
import { federate, sourceText } from 'editor-sdk/engines'
import { actionTools, singleReview } from 'editor-sdk/tools'
import { servePalette } from '../examples/mcp.mjs'
import { openStylesheet } from '../examples/stylesheet.ts'
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'

test('derive read dependencies, keep raw writes disabled and pin mandatory context through approval', () => {
  const editor = session({
    width: { source: 'canvas', value: 10 },
    height: { source: 'canvas', value: 20 },
    notes: { source: 'notes', value: 'Review' },
    secret: { source: 'other', value: 'Private' },
  })
  const targets = ['width', 'height']
  const square = assign('square', 'Set both sides', {
    side: { value: 10, min: 1, to: targets, source: 'not public' },
  })
  targets.push('secret')
  const notes = view(
    { name: 'brief', description: 'brief', mediaType: 'text/plain', targets: ['notes'] },
    (read) => read('notes'),
  )
  const host = expose(editor, 'artist', [square], notes)
  const api = actionTools(host.tools)
  assert.deepEqual(host.tools.discover(), ['width', 'height', 'notes'])
  assert.throws(() => host.tools.inspect('secret'), /denied/)
  const info = api.discover()
  for (const id of host.tools.discover())
    assert.throws(() => host.tools.propose([editor.edit(id, editor.read(id))], info.context), /denied/)
  assert.doesNotMatch(JSON.stringify(info), /width|height|not public|Private/)
  assert.equal(info.context.content, 'Review')
  const { key } = api.propose(info.actions[0].ref, { side: 42 })
  editor.commit([editor.edit('notes', 'Changed')])
  assert.throws(() => host.accept(key), /View conflict/)
  assert.equal(editor.read('width'), 10)
  assert.equal(editor.read('height'), 20)
})

test('assignment rejects empty, ambiguous or unknown targets and invalid scalar values', () => {
  const editor = session({ x: { source: 'panel', value: 1 } })
  for (const fields of [
    {},
    { x: { value: 1, to: [] } },
    { x: { value: 1, to: ['x', 'x'] } },
    { x: { value: 1 }, y: { value: 2, to: 'x' } },
  ])
    assert.throws(() => assign('edit', 'Edit', fields))
  assert.throws(() => expose(editor, 'agent', [assign('missing', 'Missing', { y: { value: 1 } })]))
  const host = expose(editor, 'agent', [assign('edit', 'Edit', { x: { value: 2, min: 1, max: 5 } })])
  const api = actionTools(host.tools)
  for (const input of [{ x: 6 }, { x: '3' }, { unknown: true }])
    assert.throws(() => api.propose(api.discover().actions[0].ref, input))
  host.accept(api.propose(api.discover().actions[0].ref, {}).key)
  assert.equal(editor.read('x'), 2)
})

test('queued MCP decisions retain file conflict checks and undo on a native stylesheet', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'host-css-'))
  const path = join(dir, 'theme.css')
  const original = '/* #123456 */\r\n:root { --ink: #123456; }\r\n'
  const read = () => readFileSync(path, 'utf8')
  writeFileSync(path, original)
  const { editor } = openStylesheet(path)
  const pending = []
  const [a, b] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'test', version: '1' })
  const { host, server } = await servePalette(
    editor,
    (req) => {
      pending.push(req)
    },
    b,
  )
  try {
    await client.connect(a)
    const call = async (name, args = {}) => {
      const r = await client.callTool({ name, arguments: args })
      assert(!r.isError)
      return JSON.parse(r.content[0].text)
    }
    const request = async (color) => {
      const {
        actions: [{ ref }],
      } = await call('editor_actions')
      const { key, status } = await call('editor_propose', { ref, input: { color } })
      assert.equal(status, 'pending')
      const review = pending.shift()
      assert.equal(review.key, key)
      assert.equal(review.changes[0].value, color)
      return review
    }
    const rejected = await request('#999999')
    rejected.reject()
    assert.equal((await call('editor_result', { key: rejected.key })).status, 'rejected')
    const first = await request('#fedcba')
    assert.equal(read(), original)
    first.accept()
    assert.equal(read(), original.replace('--ink: #123456', '--ink: #fedcba'))
    assert((await call('editor_result', { key: first.key })).verification[0].unchanged)
    editor.undo()
    assert.equal(read(), original)
    const stale = await request('#aaaaaa')
    writeFileSync(path, original + '/* external */')
    assert.throws(stale.accept, /File conflict/)
    assert.equal(read(), original + '/* external */')
    host.revoke()
    assert.throws(stale.accept)
  } finally {
    await client.close()
    await server.close()
    rmSync(dir, { recursive: true, force: true })
  }
})

test('single review owns one decision, rejects stale versions and stops retained calls', () => {
  const editor = session({
    a: { value: 'A', source: 'test' },
    b: { value: 'A', source: 'test' },
    note: { value: '', source: 'test' },
  })
  const operation = assign('pair', 'Update both', {
    name: { to: ['a', 'b'], value: 'Public', required: true, valid: (v) => !!v.trim() },
  })
  const review = singleReview(expose(editor, 'writer', [operation]))
  const call = review.call
  const inspect = () => call('editor_actions', {}).actions[0]
  const propose = (input) => call('editor_propose', { ref: inspect().ref, input })
  const result = (key) => call('editor_result', { key })
  assert.equal(inspect().parameters.name.required, true)
  assert.throws(() => propose({}), /Missing input/)
  assert.throws(() => propose({ name: ' ' }), /Invalid/)
  assert.throws(() => operation.commit(editor, {}), /Missing input/)
  assert.throws(() => assign('bad', 'Bad', { a: { value: 'A', required: 1 } }), /required/)
  const first = propose({ name: 'First' })
  assert.deepEqual(
    review.pending.changes.map((c) => c.value),
    ['First', 'First'],
  )
  assert.throws(() => propose({ name: 'Blocked' }), /pending/)
  operation.commit(editor, { name: 'Human' })
  editor.undo()
  assert.throws(() => review.accept(), /Conflict/)
  assert.equal(review.pending, undefined)
  assert.equal(result(first.key).status, 'rejected')
  const second = propose({ name: 'Second' })
  editor.commit([editor.edit('note', 'private')])
  assert(review.accept())
  assert(result(second.key).verification.every((c) => c.unchanged))
  assert.equal(editor.read('a'), 'Second')
  assert(!review.accept())
  const third = propose({ name: 'Third' })
  assert(review.reject())
  assert.equal(result(third.key).status, 'rejected')
  propose({ name: 'Discard' })
  review.revoke()
  assert.throws(() => call('editor_actions', {}), /denied/)
  assert.equal(review.pending, undefined)
  assert(!review.accept())
})

test('a failed storage commit remains pending until the host resolves it', () => {
  let ready = false
  const editor = federate({ doc: sourceText('file', 'old', { body: [0, 3] }) }, { persist: () => ready })
  const change = assign('change', 'Edit body', { body: { value: 'content', to: 'doc.body' } })
  const review = singleReview(expose(editor, 'writer', [change]))
  const { ref } = review.call('editor_actions', {}).actions[0]
  const { key } = review.call('editor_propose', { ref, input: { body: 'new' } })
  assert.throws(() => review.accept())
  assert.equal(review.pending.key, key)
  assert.equal(editor.read('doc.body'), 'old')
  ready = true
  assert(review.accept())
  assert.equal(editor.read('doc.body'), 'new')
})
