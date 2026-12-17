import test from 'node:test'
import assert from 'node:assert/strict'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { treeSession } from 'editor-sdk'
import { treeReview } from 'editor-sdk/tools'
import { serveTree } from 'editor-sdk/mcp'

function setup(allow = () => true) {
  const tree = treeSession(
    {
      id: 'root',
      props: { private: 'outside' },
      children: [
        {
          id: 'public',
          props: { title: 'Book' },
          children: [
            { id: 'a', props: { x: 5, text: 'One' } },
            { id: 'b', props: { x: 8, text: 'Two' } },
          ],
        },
        { id: 'secret', props: { text: 'Confidential' } },
      ],
    },
    (_, k) => (k === 'x' ? { min: 0 } : undefined),
  )
  const review = treeReview(tree, { root: 'public', description: 'Only this chapter', allow })
  const { call } = review
  const propose = (operations, ref = call('editor_tree').ref) =>
    call('editor_propose_tree', { ref, operations })
  return { tree, review, call, propose }
}
const batch = [
  { type: 'remove', id: 'a' },
  { type: 'insert', parent: 'public', node: { id: 'new', props: { x: 9, text: 'New' } } },
  { type: 'move', id: 'b', parent: 'new' },
  { type: 'set', id: 'b', props: { x: 12 } },
]
test('review computes a detached net diff and commits once with author identity', () => {
  const { tree, review, call, propose } = setup()
  const old = tree.read()
  const args = structuredClone(batch)
  const { key } = propose(args)
  args[3].props.x = 999
  const diff = review.inspect()
  assert.deepEqual(
    diff.changes.map((c) => c.type),
    ['remove', 'move', 'set', 'insert'],
  )
  assert.deepEqual(diff.changes[2].values.x, { before: 8, value: 12 })
  assert.deepEqual(diff.changes[1].to, { parent: 'new', index: 0 })
  diff.after.children.length = 0
  assert.deepEqual(tree.read(), old)
  tree.patch('public', { title: 'New title' })
  const before = tree.read()
  assert.equal(review.inspect().after.props.title, 'New title')
  let calls = 0
  tree.editor.subscribe(() => {
    calls++
    review.reject()
  })
  assert(review.accept())
  assert.equal(calls, 1)
  assert.equal(tree.editor.last.origin, 'agent/tree')
  assert.equal(tree.read('new').children[0].props.x, 12)
  assert.equal(call('editor_result', { key }).status, 'accepted')
  tree.editor.undo()
  assert.deepEqual(tree.read(), before)
  tree.editor.redo()
  assert.equal(tree.read('b').props.x, 12)
})
test('only the granted subtree is exposed and policy, schema, locks and current references are enforced', () => {
  let granted = true
  const { tree, review, call, propose } = setup(() => granted)
  const doc = call('editor_tree')
  assert.doesNotMatch(JSON.stringify(doc), /secret|outside|Confidential/)
  tree.patch('a', { text: 'Changed' })
  assert.throws(() => propose(batch, doc.ref))
  for (const op of [
    { type: 'remove', id: 'secret' },
    { type: 'remove', id: 'public' },
    { type: 'move', id: 'a', parent: 'secret' },
    { type: 'insert', parent: 'public', node: { id: 'secret', props: {} } },
    { type: 'set', id: 'a', props: { x: -1 } },
    { type: 'set', id: 'a', props: { x: 3 }, hidden: true },
    {
      type: 'insert',
      parent: 'public',
      node: { id: 'section', props: {}, children: [{ id: 'x', props: {} }] },
    },
  ])
    assert.throws(() => propose([op]))
  assert.throws(() => propose(Array(101).fill(batch[0])))
  tree.editor.lock(tree.field('a', 'text'))
  assert.throws(() => propose(batch), /Protected/)
  tree.editor.lock(tree.field('a', 'text'), false)
  const { key } = propose(batch)
  granted = false
  assert.throws(() => review.accept(), /denied/)
  assert.equal(call('editor_result', { key }).status, 'rejected')
  assert.throws(() => propose(batch))
  assert.equal(tree.read('a').props.text, 'Changed')
})
test('same value after undo cannot revive stale structural edits', () => {
  for (const change of [
    (t) => t.patch('a', { text: 'Removed content' }),
    (t) => t.patch('b', { text: 'Moved content' }),
    (t) => t.transact([{ type: 'move', id: 'a', parent: 'public' }]),
  ]) {
    const { tree, review, call, propose } = setup()
    const { key } = propose(batch)
    change(tree)
    tree.editor.undo()
    assert(review.stale())
    assert.throws(() => review.accept(), /Conflict/)
    assert.equal(call('editor_result', { key }).status, 'rejected')
  }
})
test('one pending tree per controller and permanent takeover for retained handles', () => {
  const { call, propose, review, tree } = setup()
  const { ref } = call('editor_tree')
  propose(batch, ref)
  assert.throws(() => propose(batch))
  review.reject()
  assert.throws(() => propose(batch, ref))
  const { key } = propose(batch)
  review.revoke()
  assert.throws(() => call('editor_tree'))
  assert.throws(() => call('editor_result', { key }))
  assert(!review.accept())
  assert.equal(tree.editor.revision, 0)
})
test('MCP structure transport keeps approval on the host and masks failures', async () => {
  const { call, review } = setup()
  const [a, b] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'tree-test', version: '1' })
  const server = await serveTree(call, b)
  try {
    await client.connect(a)
    assert.deepEqual(
      (await client.listTools()).tools.map((t) => t.name),
      ['editor_tree', 'editor_propose_tree', 'editor_result'],
    )
    const invoke = (name, args = {}) => client.callTool({ name, arguments: args })
    const ok = async (...args) => {
      const r = await invoke(...args)
      assert(!r.isError)
      return JSON.parse(r.content[0].text)
    }
    const { ref } = await ok('editor_tree')
    const { key } = await ok('editor_propose_tree', { ref, operations: batch })
    assert((await invoke('accept', { key })).isError)
    assert.equal((await ok('editor_result', { key })).status, 'pending')
    review.accept()
    assert.equal((await ok('editor_result', { key })).status, 'accepted')
    const error = await invoke('editor_propose_tree', {
      ref: (await ok('editor_tree')).ref,
      operations: [{ type: 'remove', id: 'secret' }],
    })
    assert(error.isError)
    assert.doesNotMatch(JSON.stringify(error), /secret/)
  } finally {
    await client.close()
    await server.close()
  }
})
