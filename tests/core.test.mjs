import test from 'node:test'
import assert from 'node:assert/strict'
import { session } from 'editor-sdk'
import { connect } from 'editor-sdk/agent'
function setup() {
  const f = { value: 0, source: 'clip', min: 0, max: 100 }
  const s = session({ a: f, b: f, c: f }, (read) => {
    if (read('a') + read('b') > 100) throw Error('Budget')
  })
  return { s, h: connect(s, 'external', ['a', 'b']) }
}
test('atomic check, scope, local delivery and history', () => {
  const { s, h } = setup()
  const log = []
  s.subscribe((r) => log.push([r.origin, s.read('b')]), 'a')
  assert.throws(() => s.commit([s.edit('a', 2), s.edit('b', NaN)]))
  assert.throws(() => s.commit([s.edit('a', 70), s.edit('b', 40)]))
  assert.throws(() => h.tools.propose([s.edit('c', 1)]))
  assert.throws(() => s.commit([s.edit('a', 1), s.edit('a', 3)]))
  assert.equal(s.revision, 0)
  s.commit([s.edit('a', 5), s.edit('b', 7)])
  assert.equal(h.tools.demonstration()[0].before, 0)
  s.undo()
  s.redo()
  assert.deepEqual(log, [
    ['human', 7],
    ['undo', 0],
    ['redo', 7],
  ])
})
test('independent drafts, partial decisions, pause and immutable inspection', () => {
  const { s, h } = setup()
  const x = s.edit('a', 7),
    p = h.tools.propose([x, s.edit('b', 4)]),
    q = h.tools.propose([s.edit('a', 8)])
  x.value = 60
  h.pause()
  assert.throws(() => h.accept(p.key))
  h.pause(false)
  h.accept(p.key, ['a'])
  assert.equal(s.read('a'), 7)
  assert.equal(s.read('b'), 0)
  assert.throws(() => h.accept(q.key))
  assert.throws(() => h.accept(p.key))
  assert(h.tools.verify(s.edit('a', 7)).matches)
})
test('stale writes including ABA and lock cycles never overwrite edits', () => {
  const { s, h } = setup()
  for (let i = 0; i < 1000; i++) {
    const { key } = h.tools.propose([s.edit('a', 1), s.edit('b', 50)])
    if (i % 2) {
      s.lock('a')
      s.lock('a', false)
    } else {
      s.commit([s.edit('a', 2)])
      s.undo()
    }
    assert.throws(() => h.accept(key), /Conflict/)
    h.reject(key)
    assert.equal(s.read('b'), 0)
  }
})

test('a binding replacement and its dependent edits share one undo boundary', () => {
  const { s, h } = setup()
  const old = h.tools.propose([s.edit('b', 15)])
  const f = { value: 4, source: 'test' }
  const notifications = []
  s.subscribe((r) => notifications.push([r.origin, s.has('c')]), 'c')
  s.lock('c')
  assert.throws(() => s.rebind({ remove: ['c'], add: { d: f }, edits: [s.edit('a', 2)] }), /Protected/)
  assert.equal(s.has('d'), false)
  s.lock('c', false)
  s.rebind({ remove: ['c'], add: { d: f }, edits: [s.edit('a', 20)] })
  assert.equal(s.read('d'), 4)
  s.commit([s.edit('d', 6)])
  s.undo()
  s.undo()
  assert.equal(s.read('a'), 0)
  assert.equal(s.has('d'), false)
  s.redo()
  assert.equal(s.read('d'), 4)
  s.redo()
  assert.equal(s.read('d'), 6)
  assert.deepEqual(notifications, [
    ['human', false],
    ['undo', true],
    ['redo', false],
  ])
  h.accept(old.key)
  assert.equal(s.read('b'), 15)
})
test('review rechecks permissions, selected constraints and target lifetimes', () => {
  const { s, h } = setup()
  s.commit([s.edit('a', 80)])
  const p = h.tools.propose([s.edit('a', 1), s.edit('b', 50)])
  assert.throws(() => h.review(p.key, ['b']), /Budget/)
  h.setScope(['a'])
  assert.throws(() => h.accept(p.key), /Access/)
  const q = h.tools.propose([s.edit('a', 2)])
  assert.throws(() => s.rebind({ remove: ['a'] }), /Removed/)
  assert.equal(s.has('a'), true)
  h.setScope(['c'])
  const stale = h.tools.propose([s.edit('c', 3)])
  s.rebind({ remove: ['c'] })
  assert.throws(() => h.accept(stale.key))
  s.undo()
  assert.throws(() => h.accept(stale.key), /Conflict/)
  assert.equal(s.read('c'), 0)
  assert.equal(s.read('a'), 80)
  h.reject(q.key)
})

test('scoped decisions and permanent takeover', () => {
  const { s, h } = setup()
  const tools = h.tools
  const { key } = tools.propose([s.edit('a', 20), s.edit('b', 5)])
  assert.equal(tools.decision(key).status, 'pending')
  h.accept(key, ['a'])
  assert.deepEqual(tools.decision(key), { status: 'accepted', revision: 1, accepted: ['a'] })
  const rejected = tools.propose([s.edit('b', 9)])
  h.reject(rejected.key)
  assert.equal(tools.decision(rejected.key).status, 'rejected')
  const pending = tools.propose([s.edit('a', 10)])
  h.revoke()
  assert.throws(() => tools.decision(key))
  assert.throws(() => h.pause(false))
  assert.throws(() => h.accept(pending.key))
  assert.throws(() => tools.inspect('a'))
  assert.deepEqual(tools.discover(), [])
})

test('scoped observation returns current changes including locks, removal and undo', () => {
  const { s, h } = setup()
  const { observe } = h.tools
  const initial = observe([{ id: 'a' }, { id: 'b' }])
  const watch = initial.changed.map(({ id, version }) => ({ id, version }))
  s.commit([s.edit('c', 9)])
  assert.deepEqual(observe(watch), { changed: [], removed: [] })
  s.lock('a')
  const delta = observe(watch)
  assert.deepEqual(
    delta.changed.map((c) => [c.id, c.value, c.direct]),
    [['a', 0, false]],
  )
  s.lock('a', false)
  assert.equal(observe(watch).changed[0].direct, true)
  h.setScope(['c'])
  assert.throws(() => observe(watch), /Access denied/)
  assert.throws(() => observe([{ id: 'c' }, { id: 'unknown' }]), /Access denied/)
  assert.throws(() => observe([{ id: 'c', version: NaN }]), /Invalid/)
  assert.throws(() => observe([{ id: 'c' }, { id: 'c' }]), /Invalid/)
  assert.throws(() => observe(Array(101).fill({ id: 'c' })), /size/)
  const [c] = observe([{ id: 'c' }]).changed
  s.rebind({ remove: ['c'] })
  assert.deepEqual(observe([c]), { changed: [], removed: ['c'] })
  s.undo()
  assert.ok(observe([c]).changed[0].version > c.version)
  h.pause()
  assert.throws(() => observe([c]), /Access denied/)
  h.pause(false)
  h.revoke()
  assert.throws(() => observe([c]), /Access denied/)
})
