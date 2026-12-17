import test from 'node:test'
import assert from 'node:assert/strict'
import { action, session, view } from 'editor-sdk'
import { connect } from 'editor-sdk/agent'
import { collaborate } from 'editor-sdk/collaboration'

function setup() {
  const fields = Object.fromEntries(
    Array.from({ length: 50 }, (_, i) => ['row.' + i, { source: 'sheet', value: i }]),
  )
  const s = session({
    ...fields,
    private: { source: 'private', value: 'secret' },
    title: { source: 'title', value: 'untitled' },
  })
  let renders = 0
  const summary = view(
    { name: 'sum', description: 'Total', mediaType: 'application/json', targets: ['row.0', 'row.1'] },
    (read) => {
      renders++
      return { total: read('row.0') + read('row.1') }
    },
  )
  const hidden = view(
    { name: 'hidden', description: 'secret', mediaType: 'text/plain', targets: ['row.0', 'private'] },
    (read) => read('private'),
  )
  const rename = action(
    {
      name: 'rename',
      description: 'Rename',
      targets: ['title'],
      parameters: { value: { value: 'new' } },
    },
    ({ value }) => ({ title: value }),
  )
  const scope = [...Object.keys(fields), 'title']
  const options = { actions: [rename], views: [summary, hidden], writable: ['title'] }
  return {
    s,
    scope,
    summary,
    options,
    get renders() {
      return renders
    },
    host: connect(s, 'agent', scope, options),
  }
}
test('discovery and conditional reads are lazy, paginated and permission filtered', () => {
  const fixture = setup()
  const { s, host, summary } = fixture
  const t = host.tools
  assert.deepEqual(t.discover(0, 'row.4'), [
    'row.4',
    ...Array.from({ length: 10 }, (_, i) => 'row.' + (40 + i)),
  ])
  assert.deepEqual(t.actions(0, 'title'), ['rename'])
  assert.deepEqual(t.actions(0, 'row.0'), [])
  assert.deepEqual(t.views(0, 'row.0'), [
    { name: 'sum', description: 'Total', mediaType: 'application/json', required: false },
  ])
  assert.deepEqual(t.views(0, 'row.2'), [])
  assert.throws(() => t.readView('hidden'), /Access/)
  assert.equal(fixture.renders, 0)
  const current = t.readView('sum')
  assert.deepEqual(current.content, { total: 1 })
  s.commit([s.edit('row.2', 9)])
  assert.equal(t.readView('sum', current.version).unchanged, true)
  assert.equal(fixture.renders, 1)
  s.lock('row.0')
  assert.equal(t.readView('sum', current.version).unchanged, false)
  assert.throws(() => host.setViews([summary, summary]), /Duplicate/)
  assert.equal(t.views().length, 1)
  host.setViews(Array.from({ length: 25 }, (_, i) => view({ ...summary, name: 'v' + i }, () => i)))
  assert.equal(t.views().length, 20)
  assert.equal(t.views(20).length, 5)
  const invalid = view({ ...summary, name: 'invalid' }, (read) => read('private'))
  host.setViews([invalid])
  assert.throws(() => t.readView('invalid'), /Undeclared/)
})
test('derived context protects direct and named proposals against ABA and stale reads', () => {
  const { s, host } = setup()
  const t = host.tools
  const ref = t.readView('sum')
  const pending = t.propose([s.edit('title', 'one')], ref)
  const action = t.proposeAction('rename', { value: 'one' }, t.inspectAction('rename').targets, ref)
  assert.deepEqual(host.context(action.key), ref)
  assert.throws(() => t.propose([s.edit('row.0', 9)], ref), /denied/)
  s.commit([s.edit('row.0', 9)])
  s.undo()
  assert.throws(() => t.propose([s.edit('title', 'old')], ref), /conflict/)
  ref.version = t.readView('sum').version
  for (const { key } of [pending, action]) {
    assert.throws(() => host.context(key), /conflict/)
    assert.throws(() => host.review(key), /conflict/)
    assert.throws(() => host.accept(key), /conflict/)
  }
  assert.equal(s.read('title'), 'untitled')
  const fresh = t.propose([s.edit('title', 'one')], ref)
  s.commit([s.edit('row.4', 44)])
  host.accept(fresh.key)
  assert.equal(t.verifyDecision(fresh.key)[0].unchanged, true)
  s.commit([s.edit('title', 'two')])
  s.undo()
  assert.equal(s.read('title'), 'one')
  assert.equal(t.verifyDecision(fresh.key)[0].unchanged, false)
  host.setScope(['row.1'])
  assert.deepEqual(t.verifyDecision(fresh.key), [])
})
test('scoped views in rooms are revoked on replacement, scope loss, pause and disconnection', async () => {
  const { s, scope, options, summary } = setup()
  const room = collaborate(s)
  const host = await room.agent('writer', scope, options)
  const t = host.tools
  const propose = () => t.propose([s.edit('title', 'one')], t.readView('sum'))
  const p = propose()
  host.setScope(['title'])
  assert.throws(() => host.context(p.key), /Access/)
  host.setScope(scope)
  assert.throws(() => host.accept(p.key), /conflict/)
  const q = propose()
  host.setViews([])
  host.setViews([summary])
  assert.throws(() => host.review(q.key), /conflict/)
  const prior = t.readView('sum')
  host.pause()
  assert.throws(() => t.readView('sum'), /Access/)
  host.leave()
  assert.throws(() => t.views(), /Disconnected/)
  const replacement = await room.agent('writer', scope, options)
  assert.throws(() => replacement.tools.propose([s.edit('title', 'old')], prior), /conflict/)
  room.close()
})
test('a host-required view cannot be skipped, guessed, substituted or used as a write grant', () => {
  const { s, scope, summary, options } = setup()
  const other = view({ ...summary, name: 'other' }, () => 0)
  const host = connect(s, 'writer', scope, { ...options, views: [summary, other], requiredView: 'sum' })
  const t = host.tools
  const spec = t.inspectAction('rename')
  assert.equal(spec.requiredView, 'sum')
  assert.equal(t.views()[0].required, true)
  assert.throws(() => t.proposeAction('rename', {}, spec.targets), /Required/)
  assert.throws(() => t.propose([s.edit('title', 'new')]), /Required/)
  assert.throws(() => t.propose([s.edit('title', 'new')], { name: 'sum', version: 1 }), /conflict/)
  assert.throws(() => t.proposeAction('rename', {}, spec.targets, t.readView('other')), /Required/)
  const ref = t.readView('sum')
  assert.throws(() => t.propose([s.edit('row.1', 6)], ref), /denied/)
  host.accept(t.proposeAction('rename', {}, spec.targets, ref).key)
  host.setViews([])
  assert.deepEqual(t.actions(), [])
  assert.throws(() => t.inspectAction('rename'), /Access/)
})
