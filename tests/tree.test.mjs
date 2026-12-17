import test from 'node:test'
import assert from 'node:assert/strict'
import { treeSession, action } from '../dist/index.js'
import { expose } from '../dist/agent.js'
import { singleReview } from '../dist/tools.js'

const item = (id) => ({ id, props: { x: 0, label: id } })
function fixture() {
  return treeSession(
    {
      id: 'root',
      props: {},
      children: [
        { id: 'left', props: {}, children: [item('a'), item('b')] },
        { id: 'right', props: {}, children: [item('c')] },
      ],
    },
    (_, key) => (key === 'x' ? { min: 0 } : undefined),
  )
}
const ids = (tree, id) => tree.read(id).children.map((c) => c.id)
test('one tree transaction moves, inserts, removes and patches with atomic history', () => {
  const tree = fixture()
  const { editor: s, field, order } = tree
  const old = tree.read()
  const seen = []
  s.subscribe(() => seen.push(tree.read()))
  const x = field('a', 'x')
  const receipt = tree.transact([
    { type: 'move', id: 'a', parent: 'right', index: 0 },
    { type: 'insert', node: { id: 'folder', props: {}, children: [item('d')] }, parent: 'left' },
    { type: 'set', id: 'd', props: { x: 8 } },
    { type: 'set', id: 'a', props: { x: 5 } },
    { type: 'remove', id: 'b' },
  ])
  const changed = tree.read()
  assert.deepEqual(seen, [changed])
  assert.deepEqual(ids(tree, 'left'), ['folder'])
  assert.deepEqual(ids(tree, 'right'), ['a', 'c'])
  assert.equal(tree.read('d').props.x, 8)
  assert.equal(s.read(x), 5)
  assert.equal(s.version(field('a', 'label')), 0)
  assert.deepEqual(
    new Set(receipt.changes.map((c) => c.id)),
    new Set([order('left'), order('right'), x]),
  )
  assert(!s.has(field('b', 'label')))
  s.undo()
  assert.deepEqual(tree.read(), old)
  assert(!s.has(field('d', 'x')))
  s.redo()
  assert.deepEqual(tree.read(), changed)
  assert.equal(seen.length, 3)
})
test('structural errors and locks leave no partial fields, notifications or history', () => {
  const tree = fixture(),
    s = tree.editor
  const old = tree.read()
  let calls = 0
  s.subscribe(() => calls++)
  s.lock(tree.field('c', 'x'))
  const rev = s.revision
  for (const op of [
    { type: 'move', id: 'left', parent: 'a' },
    { type: 'remove', id: 'root' },
    { type: 'remove', id: 'right' },
    { type: 'insert', node: item('b'), parent: 'left' },
    { type: 'insert', node: { id: 'new', props: {}, children: [item('a')] }, parent: 'right' },
    { type: 'move', id: 'b', parent: 'left', index: 2 },
    { type: 'set', id: 'a', props: { x: -1 } },
    { type: 'insert', node: { id: 'bad', props: { x: -1 } }, parent: 'right' },
    { type: 'set', id: 'b', props: { unknown: 4 } },
  ])
    assert.throws(() => tree.transact([{ type: 'insert', node: item('z'), parent: 'root' }, op]))
  assert.throws(() => s.rebind({ remove: [tree.order('left')] }))
  const forged = s.edit(tree.order('root'), '{}')
  assert.throws(() => s.commit([forged]))
  assert.throws(() => s.preview([forged]))
  assert.equal(s.has(tree.field('z', 'x')), false)
  assert.deepEqual(tree.read(), old)
  assert.equal(s.revision, rev)
  assert.equal(calls, 0)
  assert(!s.canUndo)
})
test('identity is independent of position, and order is an explicit dependency', () => {
  const tree = fixture(),
    s = tree.editor
  const x = tree.field('a', 'x')
  const old = s.edit(x, 9)
  const move = { type: 'move', id: 'a', parent: 'left', index: 1 }
  tree.transact([move])
  assert.deepEqual(ids(tree, 'left'), ['b', 'a'])
  assert.equal(s.version(tree.order('left')), 1)
  s.commit([old])
  assert.equal(tree.read('a').props.x, 9)
  assert.throws(() => tree.transact([move], 0), /Conflict/)
  const stale = s.edit(x, 10)
  tree.transact([{ type: 'remove', id: 'left' }])
  s.undo()
  assert.throws(() => s.commit([stale]), /Conflict/)
  assert.equal(tree.read('a').props.x, 9)
})
test('stable escaped field names and detached reads', () => {
  const t = treeSession({
    id: 'a.b',
    props: { c: false },
    children: [{ id: 'a', props: { 'b.c': 'xyz', '@': 2 } }],
  })
  const first = t.field('a.b', 'c'),
    second = t.field('a', 'b.c')
  assert.notEqual(first, second)
  assert.notEqual(t.order('a'), t.field('@a', '@'))
  const copy = t.read()
  copy.children[0].props['b.c'] = 'other'
  assert.equal(t.editor.read(second), 'xyz')
  assert.throws(() => t.patch('a', { 'b.c': false }))
  assert.throws(() => treeSession({ id: 'a', props: {}, children: [item('a')] }))
})
test('review overlays only declared properties and checks read-only order dependencies after undo', () => {
  const t = fixture(),
    s = t.editor,
    x = t.field('a', 'x')
  const shift = action(
    { name: 'shift', description: 'Move first item', parameters: {}, targets: [x, t.order('left')] },
    () => ({ [x]: 25 }),
  )
  const r = singleReview(expose(s, 'agent', [shift]))
  function stage() {
    const ref = r.call('editor_actions', {}).actions[0].ref
    return r.call('editor_propose', { ref, input: {} })
  }
  stage()
  t.patch('a', { label: 'Edited' })
  assert.deepEqual(t.read('a', r.pending.changes).props, { label: 'Edited', x: 25 })
  assert.equal(s.read(x), 0)
  r.accept()
  assert.equal(s.read(x), 25)
  s.undo()
  assert.equal(t.read('a').props.label, 'Edited')
  const { key } = stage()
  t.transact([{ type: 'move', id: 'b', parent: 'left', index: 0 }])
  s.undo()
  assert.throws(() => r.accept(), /Conflict/)
  assert.equal(r.call('editor_result', { key }).status, 'rejected')
})
