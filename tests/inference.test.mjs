import test from 'node:test'
import assert from 'node:assert/strict'
import { session, demonstrate, beginDemonstration, inferDemonstration } from 'editor-sdk'
import { connect } from 'editor-sdk/agent'

const field = (value, extra = {}) => ({ source: 'deck', value, ...extra })
function deck() {
  return session({
    'a.size': field(20),
    'b.size': field(16),
    'c.size': field(24),
    'd.size': field(10),
    'a.ink': field('red'),
    'c.ink': field('blue'),
  })
}
const spec = (mappings) => ({ name: 'style', description: 'Transfer', mappings })
test('one edit gives competing previews, a second distinguishes the ratio and pins both sources', () => {
  const s = deck()
  const r = beginDemonstration(s, ['a.size', 'b.size'])
  s.commit([s.edit('a.size', 30)])
  const initial = r.infer(['c.size'])
  assert.deepEqual(initial.mappings, [])
  assert.equal(initial.decisions[0].reason, 'ambiguous')
  assert.deepEqual(
    initial.decisions[0].candidates.map((a) => a.value),
    [30, 34, 36],
  )
  s.commit([s.edit('b.size', 24)])
  const report = r.infer(['c.size', 'd.size'])
  assert.deepEqual(
    report.mappings.map((m) => m.mode),
    ['ratio', 'ratio'],
  )
  const action = r.finish(spec(report.mappings))
  assert.deepEqual(
    action.preview(s).map((c) => c.value),
    [36, 15],
  )
  assert.equal(s.read('c.size'), 24)
  s.lock('b.size')
  assert.throws(() => action.commit(s), /Stale/)
})
test('a single object can establish a coordinated change without grouping unrelated properties', () => {
  const timing = { unit: 'ms', intentGroup: 'timing' }
  const s = session({
    'a.duration': field(200, timing),
    'a.delay': field(40, timing),
    'b.delay': field(20, timing),
    'b.duration': field(600, timing),
    'b.other': field(30, timing),
    'a.x': field(20),
  })
  s.commit([s.edit('a.duration', 100), s.edit('a.delay', 20), s.edit('a.x', 50)])
  const report = inferDemonstration(s, ['b.delay', 'b.duration', 'b.other'])
  assert.deepEqual(
    report.decisions.map((d) => d.reason),
    ['matched', 'matched', 'unmatched'],
  )
  const repeat = demonstrate(s, spec(report.mappings))
  assert.deepEqual(
    repeat.preview(s).map((c) => c.value),
    [10, 300],
  )
  assert.equal(repeat.targets.includes('a.x'), false)
})
test('role aliases across adapters require matching units and types, and reject protected or invalid copies', () => {
  const role = { role: 'ink' }
  const s = session({
    'a.color': field('red', role),
    tint: field('grey', { ...role, source: 'other' }),
    bad: field('grey', { ...role, choices: ['grey'] }),
    n: field(2, role),
    locked: field('black', role),
    unchanged: field('blue', role),
    units: field('red', { ...role, unit: 'rgb' }),
    readonly: field('red', { ...role, readonly: true }),
  })
  s.lock('locked')
  s.commit([s.edit('a.color', 'blue')])
  const r = inferDemonstration(s, s.discover())
  assert.deepEqual(
    r.decisions.map((d) => d.reason),
    ['protected', 'matched', 'invalid', 'unmatched', 'protected', 'unchanged', 'unmatched', 'protected'],
  )
  assert.deepEqual(
    r.mappings.map((m) => m.to),
    ['tint'],
  )
})
test('competing numeric explanations stay ambiguous even when bounds favor one outcome', () => {
  const s = session({ 'a.x': field(0), 'b.x': field(8, { max: 10 }) })
  s.commit([s.edit('a.x', 5)])
  const r = inferDemonstration(s, ['b.x'])
  assert.deepEqual(r.decisions[0].candidates, [
    { mode: 'copy', operand: 5, value: 5, valid: true },
    { mode: 'delta', operand: 5, value: 13, valid: false },
  ])
  assert.equal(r.mappings.length, 0)
})
test('common offsets, numeric copies and contradictory examples', () => {
  for (const [a, b, mode, result] of [
    [24, 20, 'delta', 28],
    [25, 25, 'copy', 25],
    [23, 22, null, null],
  ]) {
    const s = deck()
    s.commit([s.edit('a.size', a), s.edit('b.size', b)])
    const r = inferDemonstration(s, ['c.size'])
    if (mode) {
      assert.equal(r.mappings[0].mode, mode)
      assert.equal(demonstrate(s, spec(r.mappings)).preview(s)[0].value, result)
    } else assert.equal(r.decisions[0].reason, 'inconsistent')
  }
})
test('inference cannot read hidden examples, evade grants, or survive a contract replacement', () => {
  const s = deck()
  const host = connect(s, 'A', ['a.size', 'c.size', 'd.size'], { writable: ['c.size'] })
  const t = host.tools
  s.commit([s.edit('a.size', 30), s.edit('b.size', 24)])
  t.select(['c.size', 'd.size'])
  const first = t.inferRepeat()
  assert.deepEqual(
    first.decisions.map((d) => d.reason),
    ['ambiguous', 'protected'],
  )
  assert.ok(!JSON.stringify(first).includes('b.size'))
  assert.throws(() => t.inferRepeat(['b.size']), /denied/)
  assert.throws(
    () =>
      t.proposeRepeat(first.revision, [
        { from: 'a.size', to: 'c.size', mode: 'copy', version: 0, support: ['b.size'] },
      ]),
    /denied/,
  )
  host.setScope(s.discover())
  const r = JSON.parse(JSON.stringify(t.inferRepeat()))
  const p = t.proposeRepeat(r.revision, r.mappings)
  assert.equal(host.review(p.key)[0].value, 36)
  assert.deepEqual(
    host.demonstration(p.key).changes.map((c) => c.id),
    ['a.size', 'b.size'],
  )
  host.setContract({ writable: ['c.size'] })
  assert.throws(() => t.proposeRepeat(r.revision, r.mappings), /contract/)
  assert.equal(t.decision(p.key).status, 'rejected')
  host.pause()
  assert.throws(() => t.inferRepeat(), /denied/)
})
test('stale evidence, destination versions and recorder changes invalidate suggestions', () => {
  const s = deck()
  const r = beginDemonstration(s, ['a.size', 'b.size'])
  s.commit([s.edit('a.size', 30), s.edit('b.size', 24)])
  const t = connect(s, 'A', s.discover())
  const report = t.tools.inferRepeat(['c.size'])
  const p = t.tools.proposeRepeat(report.revision, report.mappings)
  s.lock('c.size')
  s.lock('c.size', false)
  assert.throws(() => demonstrate(s, spec(report.mappings)), /Conflict/)
  const p2 = t.tools.proposeRepeat(report.revision, t.tools.inferRepeat(['c.size']).mappings)
  const local = r.infer(['c.size'])
  s.commit([s.edit('b.size', 25)])
  assert.throws(() => t.accept(p.key), /Stale/)
  assert.throws(() => t.accept(p2.key), /Stale/)
  assert.throws(() => r.finish(spec(local.mappings)), /Stale inference/)
})
test('agent receipts, oversized or duplicate requests and cross-field violations cannot be applied', () => {
  const s = session({ 'a.ink': field('red'), 'b.ink': field('grey') }, (read) => {
    if (read('b.ink') === 'blue') throw Error('contrast')
  })
  s.commit([s.edit('a.ink', 'blue')], 'agent/a')
  assert.throws(() => inferDemonstration(s, ['b.ink']), /human/)
  s.commit([s.edit('a.ink', 'black')])
  s.commit([s.edit('a.ink', 'blue')])
  for (const ids of [[], ['b.ink', 'b.ink'], Array(101).fill('a.ink')])
    assert.throws(() => inferDemonstration(s, ids), /targets/)
  const t = connect(s, 'test', s.discover()).tools
  const r = t.inferRepeat(['b.ink'])
  assert.throws(() => t.proposeRepeat(r.revision, r.mappings), /contrast/)
  assert.equal(s.read('b.ink'), 'grey')
})

test('overflow cannot turn a competing rule into a silent copy', () => {
  const s = session({ 'a.size': field(1), 'b.size': field(Number.MAX_VALUE) })
  s.commit([s.edit('a.size', Number.MAX_VALUE)])
  const r = inferDemonstration(s, ['b.size'])
  assert.equal(r.decisions[0].reason, 'invalid')
  assert.equal(r.mappings.length, 0)
  assert.deepEqual(JSON.parse(JSON.stringify(r)), r)
})
