import assert from 'node:assert/strict'
import test from 'node:test'
import { action, demonstrate, session, view } from 'editor-sdk'
import { connect } from 'editor-sdk/agent'
import { collaborate } from 'editor-sdk/collaboration'
import { engine, federate } from 'editor-sdk/engines'

function setup() {
  const number = { source: 'sheet', value: 10, min: 0, max: 100 }
  const s = session({
    sample: number,
    x: { ...number, value: 30 },
    y: { ...number, value: 40 },
    z: { ...number, value: 0 },
    private: number,
    caption: { source: 'sheet', value: 'text' },
  })
  const scope = ['sample', 'x', 'y', 'z', 'caption']
  const host = connect(s, 'helper', scope, { writable: ['x', 'y', 'caption'] })
  s.commit([s.edit('sample', 15), s.edit('private', 99)])
  const mappings = [
    { from: 'sample', to: 'x', mode: 'delta' },
    { from: 'sample', to: 'y', mode: 'ratio' },
  ]
  const repeat = demonstrate(s, { name: 'resize', description: 'Match size', mappings })
  return { s, host, t: host.tools, scope, mappings, repeat }
}
test('human, inspector and named agent operation share a pinned demonstration and one undo step', () => {
  const { s, host, t, repeat, mappings } = setup()
  mappings[0].to = 'private'
  host.setContract({ actions: [repeat] })
  s.commit([s.edit('caption', 'unrelated')])
  const spec = t.inspectAction('resize')
  assert.deepEqual(
    spec.demonstration.changes.map((c) => [c.id, c.before, c.value]),
    [['sample', 10, 15]],
  )
  assert.deepEqual(
    t.demonstration('resize').map((c) => c.current.max),
    [100],
  )
  assert.equal(t.inspect('x').direct, false)
  assert.throws(() => t.propose([s.edit('x', 35)]), /denied/)
  const p = t.proposeAction('resize', {}, spec.targets)
  assert.deepEqual(host.review(p.key), repeat.preview(s))
  assert.equal(host.demonstration(p.key).mappings[0].to, 'x')
  assert.throws(() => host.accept(p.key, ['x']), /complete/)
  host.accept(p.key)
  assert.deepEqual([s.read('x'), s.read('y')], [35, 60])
  s.undo()
  assert.deepEqual([s.read('x'), s.read('y')], [30, 40])
  repeat.commit(s)
  assert.deepEqual([s.read('x'), s.read('y')], [35, 60])
  assert.throws(() => repeat.preview(setup().s), /Stale/)
})
test('scoped direct transfer derives values from the receipt and allows partial approval', () => {
  const { s, t, host, mappings } = setup()
  const [sample] = t.demonstration()
  assert.equal(t.demonstration().length, 1)
  const input = mappings.map((m) => ({ ...m, version: t.inspect(m.to).version, value: 99 }))
  const p = t.proposeRepeat(sample.current.version, input)
  assert.equal(s.read('x'), 30)
  input[0].mode = 'ratio'
  assert.equal(host.demonstration(p.key).mappings[0].mode, 'delta')
  s.commit([s.edit('y', 44)])
  assert.throws(() => host.review(p.key), /Conflict/)
  host.accept(p.key, ['x'])
  assert.deepEqual([s.read('x'), s.read('y')], [35, 44])
  assert.deepEqual(t.decision(p.key).accepted, ['x'])
  assert.throws(() => demonstrate(s, { mappings }), /human/)
})
test('invalid sources, duplicate destinations, stale versions and zero baselines cannot transfer', () => {
  const { s, t, mappings } = setup()
  const run = (patch) => t.proposeRepeat(1, [{ ...mappings[0], version: 0, ...patch }])
  assert.throws(() => run({ from: 'private' }), /Access/)
  assert.throws(() => run({ to: 'z' }), /denied/)
  assert.throws(() => run({ mode: 'custom' }), /Invalid/)
  assert.throws(() => run({ to: 'caption' }), /Incompatible/)
  assert.throws(() => run({ version: 77 }), /Conflict/)
  assert.throws(() => demonstrate(s, { mappings: [mappings[0], mappings[0]] }), /destination/)
  s.commit([s.edit('z', 50)])
  assert.throws(() => demonstrate(s, { mappings: [{ from: 'z', to: 'x', mode: 'ratio' }] }), /zero/)
  s.commit([s.edit('sample', 100)])
  assert.throws(() => t.proposeRepeat(s.revision, [{ ...mappings[0], version: 0 }]), /Invalid value/)
  s.lock('x')
  assert.throws(
    () => t.proposeRepeat(s.version('sample'), [{ ...mappings[0], version: s.version('x') }]),
    /Protected/,
  )
  assert.equal(s.read('x'), 30)
})
test('source ABA and scope cycles invalidate existing proposals even if destination is unchanged', () => {
  const { s, host, t, repeat, scope, mappings } = setup()
  const direct = t.proposeRepeat(1, [{ ...mappings[0], version: 0 }])
  host.setScope(['x'])
  host.setScope(scope)
  assert.throws(() => host.accept(direct.key), /denied/)
  host.setContract({ actions: [repeat] })
  const p = t.proposeAction('resize', {}, t.inspectAction('resize').targets)
  s.commit([s.edit('sample', 11)])
  s.undo()
  assert.deepEqual(t.actions(), [])
  assert.throws(() => host.accept(p.key), /Stale/)
  assert.throws(() => repeat.commit(s), /Stale/)
  assert.throws(() => demonstrate(s, { mappings }), /source/)
  assert.equal(s.read('x'), 30)
})
test('native-only changes cannot be mistaken for transferable scalar edits', () => {
  const s = federate({
    doc: engine(
      { a: 'a', b: 'b', mark: false },
      {
        a: { source: 'a', read: (s) => s.a, track: (s) => s.mark },
        b: { source: 'b', read: (s) => s.b },
      },
      (s) => s,
    ),
  })
  const base = s.snapshot('doc')
  s.adopt(base, { ...base.state, mark: true })
  assert.throws(
    () => demonstrate(s, { mappings: [{ from: 'doc.a', to: 'doc.b', mode: 'copy' }] }),
    /source/,
  )
})
test('contract replacement is atomic, versioned and cannot revive approvals or expand scope', async () => {
  const { s, scope, repeat } = setup()
  const room = collaborate(s)
  const h = await room.agent('designer', scope, { actions: [repeat], writable: ['x'] })
  const t = h.tools
  const previous = t.inspectAction('resize')
  const pending = t.proposeAction('resize', {}, previous.targets)
  const raw = t.propose([s.edit('x', 44)])
  const v = view(
    { name: 'size', description: 'Size', mediaType: 'text/plain', targets: ['x'] },
    (read) => read('x'),
  )
  const generation = t.contract().version
  assert.throws(() => h.setContract({ actions: [repeat, repeat] }), /Duplicate/)
  assert.throws(() => h.setContract({ views: [v, v] }), /Duplicate/)
  assert.throws(() => h.setContract({ requiredView: 'absent' }), /Missing/)
  assert.equal(t.contract().version, generation)
  assert.equal(t.decision(pending.key).status, 'pending')
  const replacement = action(
    { name: 'resize', description: 'Reset', targets: repeat.targets, parameters: {} },
    () => ({ x: 1 }),
  )
  h.setContract({ actions: [replacement], views: [v], requiredView: 'size', writable: ['private'] })
  assert.equal('setContract' in t, false)
  for (const key of [pending.key, raw.key]) {
    assert.equal(t.decision(key).status, 'rejected')
    assert.throws(() => h.accept(key), /Unknown/)
  }
  const data = t.readView('size')
  assert.throws(() => t.proposeAction('resize', {}, previous.targets, data), /Conflict/)
  assert.throws(() => t.propose([s.edit('private', 1)], data), /Access/)
  assert.throws(() => t.propose([s.edit('x', 1)], data), /denied/)
  const next = t.inspectAction('resize')
  assert.throws(() => t.proposeAction('resize', {}, next.targets), /Required/)
  h.accept(t.proposeAction('resize', {}, next.targets, data).key)
  assert.equal(s.read('x'), 1)
  h.pause()
  h.setContract({})
  assert.throws(() => t.contract(), /Access/)
  h.pause(false)
  assert.deepEqual(t.views(), [])
  assert.deepEqual(t.actions(), [])
  assert.equal(t.inspect('x').direct, false)
  room.close()
})
test('multi-commit recording folds repeated gestures and ignores unrelated edits', async () => {
  const { beginDemonstration } = await import('editor-sdk')
  const { s, host, t } = setup()
  const recording = beginDemonstration(s, ['sample', 'caption'])
  s.commit([s.edit('sample', 17)])
  s.commit([s.edit('sample', 20)])
  s.commit([s.edit('private', 3)], 'agent/other')
  s.commit([s.edit('caption', 'label')])
  const spec = {
    name: 'apply',
    description: 'Apply',
    mappings: [
      { from: 'sample', to: 'x', mode: 'delta' },
      { from: 'caption', to: 'label', mode: 'copy' },
    ],
  }
  s.rebind({ add: { label: { value: 'old', source: 'sheet' } } })
  host.setScope(['sample', 'caption', 'x', 'label'])
  const action = recording.finish(spec)
  assert.throws(() => recording.finish(spec), /closed/)
  host.setContract({ actions: [action] })
  const definition = t.inspectAction('apply')
  assert.deepEqual(
    definition.demonstration.changes.map((c) => [c.before, c.value]),
    [
      [15, 20],
      ['text', 'label'],
    ],
  )
  const p = t.proposeAction('apply', {}, definition.targets)
  host.accept(p.key)
  assert.equal(s.read('x'), 35)
  assert.equal(s.read('label'), 'label')
  s.undo()
  assert.equal(s.read('label'), 'old')
  assert.equal(s.read('x'), 30)
})
test('recording cannot silently absorb another agent, ABA locks, removed fields or empty gestures', async () => {
  const { beginDemonstration } = await import('editor-sdk')
  for (const change of [
    (s) => s.commit([s.edit('sample', 22)], 'agent/other'),
    (s) => {
      s.lock('sample')
      s.lock('sample', false)
    },
    (s) => {
      s.rebind({ remove: ['sample'] })
      s.undo()
    },
    (s) => s.commit([s.edit('sample', 15)]),
  ]) {
    const { s, mappings } = setup()
    const recording = beginDemonstration(s, ['sample'])
    s.commit([s.edit('sample', 20)])
    change(s)
    assert.throws(() => recording.finish({ name: 'x', description: 'X', mappings }), /conflict|source/)
  }
})

test('redo permits a fresh human demonstration without reviving old proposals or misattributing agent edits', () => {
  const { s, host, t, repeat, mappings } = setup()
  const old = t.proposeRepeat(1, [{ ...mappings[0], version: 0 }])
  s.undo()
  s.redo()
  assert.equal(t.demonstration()[0].current.version, 3)
  assert.throws(() => host.accept(old.key), /Stale/)
  assert.throws(() => repeat.preview(s), /Stale/)
  const fresh = t.proposeRepeat(3, [{ ...mappings[0], version: 0 }])
  host.accept(fresh.key)
  s.undo()
  s.redo()
  assert.equal(s.read('x'), 35)
  assert.equal(s.last.origin, 'agent/helper')
  assert.deepEqual(t.demonstration(), [])
})
