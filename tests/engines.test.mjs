import test from 'node:test'
import assert from 'node:assert/strict'
import { action } from 'editor-sdk'
import { engine, sourceText, federate } from 'editor-sdk/engines'
import { connect } from 'editor-sdk/agent'

function project() {
  const text = sourceText('manifest', 'a=red\r\nb=blue', { left: [2, 5], right: [9, 13] })
  const graph = engine(
    new Map([
      ['label', 'red'],
      ['prefix', 'v1'],
    ]),
    {
      label: { source: 'outline', read: (m) => m.get('label') },
      prefix: { source: 'outline', read: (m) => m.get('prefix') },
    },
    (state, changes) => {
      const next = new Map(state)
      for (const { id, value } of changes) {
        if (value === 'throw') throw Error('Rejected by engine')
        if (value === 'corrupt') next.set('prefix', 'unreviewed')
        next.set(id, value)
      }
      return next
    },
  )
  return federate({ text, graph })
}
const rename = action(
  {
    name: 'rename',
    description: 'Rename both projections',
    targets: ['graph.label', 'graph.prefix', 'text.left'],
    parameters: { name: { value: 'red', valid: (v) => typeof v === 'string' && v.length < 12 } },
  },
  ({ name }, read) => ({ 'graph.label': name, 'text.left': read('graph.prefix') + name }),
)

test('second engine failure leaves first snapshot, redo and observers untouched', () => {
  const s = project()
  const before = s.snapshot('text')
  s.commit([s.edit('text.left', 'ok')])
  s.undo()
  const revision = s.revision
  const notifications = []
  s.subscribe((r) =>
    notifications.push([
      r.revision,
      s.snapshot('text').state.text,
      s.snapshot('graph').state.get('label'),
    ]),
  )
  for (const bad of ['corrupt', 'throw']) {
    const edits = [s.edit('text.left', 'changed'), s.edit('graph.label', bad)]
    assert.throws(() => s.preview(edits))
    assert.throws(() => s.commit(edits))
    assert.equal(s.snapshot('text').state, before.state)
    assert.equal(s.revision, revision)
    assert.equal(s.canRedo, true)
  }
  assert.deepEqual(notifications, [])
  s.commit([s.edit('text.left', 'new'), s.edit('graph.label', 'new')])
  assert.deepEqual(notifications, [[revision + 1, 'a=new\r\nb=blue', 'new']])
  s.undo()
  assert.equal(s.snapshot('text').state, before.state)
  s.redo()
  assert.equal(s.snapshot('graph').state.get('label'), 'new')
})
test('source spans follow length changes, adjacent UTF-16 ranges and exact undo', () => {
  const s = project()
  s.commit([s.edit('text.left', '🪶🪶'), s.edit('text.right', '二')])
  s.commit([s.edit('text.right', 'other')])
  assert.equal(s.snapshot('text').state.text, 'a=🪶🪶\r\nb=other')
  s.undo()
  s.undo()
  assert.equal(s.snapshot('text').state.text, 'a=red\r\nb=blue')
  assert.throws(() => sourceText('doc', 'abcdef', { x: [1, 4], y: [3, 4] }))
  assert.throws(() => s.rebind({ remove: ['text.left'] }))
  assert.throws(() => s.rebind({ add: { 'text.unknown': { source: 'x', value: 2 } } }))
})
test('native fast path requires the current engine snapshot and respects locks', () => {
  const s = project()
  const base = s.snapshot('graph')
  const next = new Map(base.state).set('label', 'B')
  s.commit([s.edit('text.left', 'unrelated')])
  s.adopt(base, next)
  assert.equal(s.snapshot('graph').state, next)
  s.undo()
  assert.equal(s.snapshot('graph').state, base.state)
  assert.throws(() => s.adopt(base, next), /Stale/)
  s.lock('graph.label')
  assert.throws(() => s.adopt(s.snapshot('graph'), next), /Protected/)
  assert.equal(s.snapshot('graph').state, base.state)
})
test('action-only grant enforces stale inputs, dependency versions and indivisible approval', () => {
  const s = project()
  const h = connect(s, 'editor', rename.targets, { actions: [rename], writable: [] })
  const t = h.tools
  assert.equal(t.inspect('graph.label').direct, false)
  assert.throws(() => t.propose([s.edit('graph.label', 'b')]), /denied/)
  assert.deepEqual(t.actions(), ['rename'])
  const { targets } = t.inspectAction('rename')
  assert.throws(() => t.proposeAction('rename', { name: 4 }, targets))
  assert.throws(() => t.proposeAction('rename', { extra: true }, targets))
  const { key, changes } = t.proposeAction('rename', { name: 'B' }, targets)
  assert.deepEqual(changes, rename.preview(s, { name: 'B' }))
  assert.throws(() => h.accept(key, ['graph.label']), /complete/)
  s.commit([s.edit('graph.prefix', 'v2')])
  assert.throws(() => h.review(key), /Conflict/)
  assert.throws(() => h.accept(key), /Conflict/)
  assert.throws(() => t.proposeAction('rename', { name: 'old' }, targets), /Conflict/)
  assert.equal(s.read('graph.label'), 'red')
  const fresh = t.proposeAction('rename', { name: 'ok' }, t.inspectAction('rename').targets)
  h.setScope(['graph.label', 'text.left'])
  assert.deepEqual(t.actions(), [])
  assert.throws(() => h.accept(fresh.key), /denied/)
  assert.throws(() => t.inspectAction('rename'))
})

test('alternative drafts isolate intermediate edits and invalidate changed read dependencies', async () => {
  const { draft } = await import('editor-sdk')
  const s = project()
  const a = draft(s, ['text.left', 'graph.prefix'])
  a.set('text.left', 'candidate')
  const b = a.fork()
  b.set('text.left', 'second')
  assert.equal(a.read('text.left'), 'candidate')
  assert.equal(b.preview()[0].value, 'second')
  assert.equal(s.read('text.left'), 'red')
  assert.throws(() => b.set('text.right', 'other'), /Outside/)
  s.commit([s.edit('text.right', 'unrelated')])
  b.commit()
  assert.equal(s.snapshot('text').state.text, 'a=second\r\nb=unrelated')
  assert.throws(() => b.commit(), /closed/)
  assert.deepEqual(a.conflicts(), ['text.left'])
  assert.throws(() => a.commit(), /Conflict/)
  const c = draft(s, ['text.left', 'graph.prefix'])
  c.set('text.left', c.read('graph.prefix'))
  s.commit([s.edit('graph.prefix', 'new')])
  assert.deepEqual(c.conflicts(), ['graph.prefix'])
  assert.throws(() => c.preview(), /Conflict/)
  c.discard()
  assert.throws(() => c.read('text.left'), /closed/)
})

test('keyed maps batch independent entries and check the full native adoption', async () => {
  const { keyedMap } = await import('editor-sdk/engines')
  const initial = new Map([
    ['a', 1],
    ['b', 2],
  ])
  const editor = federate({ items: keyedMap('db', initial) })
  initial.set('a', 100)
  editor.commit([editor.edit('items.a', 3), editor.edit('items.b', 4)])
  const base = editor.snapshot('items')
  assert.deepEqual([...base.state.values()], [3, 4])
  editor.lock('items.b')
  assert.throws(
    () =>
      editor.adopt(
        base,
        new Map([
          ['a', 6],
          ['b', 9],
        ]),
      ),
    /Protected/,
  )
  assert.equal(editor.snapshot('items').state, base.state)
  editor.lock('items.b', false)
  editor.undo()
  assert.deepEqual([...editor.snapshot('items').state.values()], [1, 2])
})

test('native-only edits obey locks, invalidate drafts and restore mixed snapshots', async () => {
  const { draft } = await import('editor-sdk')
  const initial = { text: 'A', style: { bold: false }, page: 1 }
  const doc = engine(
    initial,
    {
      text: { source: 'doc', read: (s) => s.text, track: (s) => s.style },
      page: { source: 'doc', read: (s) => s.page },
    },
    (state, [change]) => ({ ...state, [change.id]: change.value, style: { bold: true } }),
  )
  const s = federate({ doc })
  const base = s.snapshot('doc')
  const edited = { ...initial, style: { bold: true }, page: 2 }
  const observed = []
  s.subscribe(
    (r) =>
      observed.push([
        r.origin,
        s.snapshot('doc').state,
        r.changes.find((c) => c.id === 'doc.text')?.nativeOnly,
      ]),
    'doc.text',
  )
  assert.equal(s.adopt(base, { ...initial, cursor: 1 }), undefined)
  assert.equal(s.commit([{ ...s.edit('doc.text', 'A'), nativeOnly: true }]), undefined)
  assert.throws(() => s.preview([s.edit('doc.page', 2)]), /Projection mismatch: doc.text/)
  assert.throws(() => s.commit([s.edit('doc.page', 2)]), /Projection mismatch: doc.text/)
  s.lock('doc.text')
  assert.throws(() => s.adopt(base, edited), /Protected/)
  assert.equal(s.read('doc.page'), 1)
  s.lock('doc.text', false)
  const branch = draft(s, ['doc.text'])
  const receipt = s.adopt(base, edited)
  assert.equal(receipt.changes.length, 2)
  assert.deepEqual(branch.conflicts(), ['doc.text'])
  s.lock('doc.text')
  assert.throws(() => s.undo(), /Protected/)
  assert.equal(s.snapshot('doc').state, edited)
  s.lock('doc.text', false)
  s.undo()
  s.redo()
  assert.deepEqual(observed, [
    ['human', edited, true],
    ['undo', initial, true],
    ['redo', edited, true],
  ])
  assert.equal(s.snapshot('doc').state, edited)
  assert.throws(() => s.adopt(base, initial), /Stale/)
})

test('dense validation catches distant writes, external mutation and stale adoption', () => {
  const values = new Map(Array.from({ length: 10000 }, (_, i) => [String(i), i]))
  const map = engine(
    values,
    Object.fromEntries([...values.keys()].map((k) => [k, { source: 'data', read: (m) => m.get(k) }])),
    (m, [change]) => new Map(m).set(change.id, change.value).set('9999', -1),
  )
  const s = federate({ map })
  const base = s.snapshot('map')
  assert.throws(() => s.commit([s.edit('map.0', 10)]), /Projection mismatch: map.9999/)
  values.set('9999', -1)
  assert.throws(() => s.adopt(base, new Map(values)), /Native state mutated: map.9999/)
  assert.throws(() => s.commit([s.edit('map.0', 10)]), /Native state mutated: map.9999/)
  assert.equal(s.revision, 0)
})
