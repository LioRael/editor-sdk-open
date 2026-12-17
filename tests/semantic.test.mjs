import assert from 'node:assert/strict'
import test from 'node:test'
import { session, beginDemonstration, demonstrate, inferDemonstration, inferSpans } from 'editor-sdk'
import { connect } from 'editor-sdk/agent'

const field = (value, unit) => ({ source: 'test', value, unit })
const spec = { name: 'repeat', description: 'Repeat the example' }
function samples(xs, ys, target) {
  const fields = xs.map((x, i) => [i + '.x', field(x)])
  const s = session({ ...Object.fromEntries(fields), 'out.x': field(target) })
  s.commit(ys.map((y, i) => s.edit(i + '.x', y)))
  return s
}
for (const [mode, xs, ys, input, expected] of [
  ['power', [4, 1, 2], [32, 2, 8], 3, 18],
  ['affine', [1, 2, 4], [5, 7, 11], 3, 9],
  ['quadratic', [-2, 0, 2, 4], [5, 3, 9, 23], 1, 5],
  ['wrap', ['one', 'two'], ['【one】', '【two】'], '三', '【三】'],
  ['invert', [true, false], [false, true], false, true],
]) {
  test(mode + ' is learned and replayed from evidence across a JSON boundary', () => {
    const s = samples(xs, ys, input)
    const host = connect(s, 'A', s.discover(), { writable: ['out.x'] })
    const t = host.tools
    const r = JSON.parse(JSON.stringify(t.inferRepeat(['out.x'])))
    assert.equal(r.mappings[0]?.mode, mode)
    assert.equal(r.decisions[0].candidates[0].value, expected)
    const p = t.proposeRepeat(r.revision, [{ ...r.mappings[0], operand: 42, value: 42 }])
    assert.equal(host.review(p.key)[0].value, expected)
    assert.equal(host.demonstration(p.key).changes.length, xs.length)
    assert.equal(s.read('out.x'), input)
    host.accept(p.key)
    assert.equal(s.read('out.x'), expected)
    s.undo()
    assert.equal(s.read('out.x'), input)
  })
}
test('insufficient, conflicting or extrapolated examples cannot generate a curve', () => {
  for (const [xs, ys, target, reason] of [
    [[1, 2], [2, 8], 1.5, 'inconsistent'],
    [[1, 2, 4], [2, 9, 32], 3, 'inconsistent'],
    [[1, 2, 4], [2, 8, 32], 5, 'outside-domain'],
    [[1, 1, 2, 4], [2, 3, 8, 32], 3, 'inconsistent'],
  ]) {
    const s = samples(xs, ys, target)
    const r = inferDemonstration(s, ['out.x'])
    assert.equal(r.decisions[0].reason, reason)
    assert.equal(r.mappings.length, 0)
    assert.throws(
      () =>
        demonstrate(s, {
          ...spec,
          mappings: [
            {
              from: '0.x',
              to: 'out.x',
              mode: 'power',
              support: xs.slice(1).map((_, i) => i + 1 + '.x'),
            },
          ],
        }),
      /Invalid/,
    )
  }
})
test('recorded curves revalidate the destination domain on each invocation', () => {
  const s = session({ 'a.x': field(1), 'b.x': field(2), 'c.x': field(4), 'out.x': field(3) })
  const r = beginDemonstration(s, ['a.x', 'b.x', 'c.x'])
  for (const id of ['a.x', 'b.x', 'c.x']) s.commit([s.edit(id, 2 * s.read(id) ** 2)])
  const action = r.finish({ ...spec, mappings: r.infer(['out.x']).mappings })
  action.commit(s)
  assert.equal(s.read('out.x'), 18)
  assert.throws(() => action.preview(s), /Outside/)
})

const bindings = {
  ...spec,
  examples: [
    { start: 'a', end: 'b' },
    { start: 'c', end: 'd' },
  ],
  targets: [
    { start: 'start', length: 'width' },
    { center: 'mid', length: 'span' },
  ],
}
function ranges(edits = { a: 1, b: 3, c: 12, d: 16 }, unit = 's') {
  const s = session({
    a: field(0, 's'),
    b: field(4, 's'),
    c: field(10, 's'),
    d: field(18, 's'),
    start: field(30, unit),
    width: field(10, unit),
    mid: field(12, 'ms'),
    span: field(200, 'ms'),
  })
  s.commit(Object.entries(edits).map(([id, v]) => s.edit(id, v)))
  return s
}
test('anchored resize translates native axes atomically and pins unchanged context', () => {
  const s = ranges()
  const inferred = inferSpans(s, bindings)
  assert.deepEqual(inferred.candidates, [
    { kind: 'resize', anchor: 0.5, length: { mode: 'ratio', operand: 0.5 } },
  ])
  const host = connect(s, 'worker', s.discover(), { writable: [], actions: [inferred.action] })
  const t = host.tools
  const info = t.inspectAction('repeat')
  assert.equal(info.demonstration.spans.targets[1].layout, 'center')
  const p = t.proposeAction('repeat', {}, info.targets)
  assert.deepEqual(
    host.review(p.key).map((c) => [c.id, c.value]),
    [
      ['start', 32.5],
      ['width', 5],
      ['span', 100],
    ],
  )
  assert.throws(() => host.accept(p.key, ['width']), /complete/)
  s.lock('mid')
  s.lock('mid', false)
  assert.throws(() => host.accept(p.key), /Conflict/)
  assert.throws(() => inferred.action.commit(s), /Stale/)
  assert.deepEqual(t.actions(), [])
})
test('translation preserves lengths while converting seconds to milliseconds', () => {
  const s = ranges({ a: 2, b: 6, c: 12, d: 20 })
  const { action } = inferSpans(s, bindings)
  action.commit(s)
  assert.deepEqual(['start', 'width', 'mid', 'span'].map(s.read), [32, 10, 2012, 200])
  s.undo()
  assert.equal(s.read('mid'), 12)
})
test('span evidence must be sufficient, consistent, non-overlapping and compatible', () => {
  assert.equal(
    inferSpans(ranges(), { ...bindings, examples: bindings.examples.slice(0, 1) }).reason,
    'ambiguous',
  )
  assert.equal(inferSpans(ranges({ a: 1, b: 3, c: 11, d: 15 }), bindings).reason, 'inconsistent')
  assert.throws(() => inferSpans(ranges(undefined, 'px'), bindings), /units/)
  assert.throws(
    () => inferSpans(ranges(), { ...bindings, targets: [{ center: 'a', length: 'width' }] }),
    /binding/,
  )
  const s = ranges()
  s.lock('width')
  assert.throws(() => inferSpans(s, bindings), /Protected/)
})
test('an action never exposes hidden source or context to a scoped client', () => {
  const s = ranges({ b: 2, d: 14 })
  const { action } = inferSpans(s, bindings)
  const h = connect(
    s,
    'review',
    s.discover().filter((id) => id !== 'a'),
    { actions: [action] },
  )
  assert.deepEqual(h.tools.actions(), [])
  h.setScope(s.discover())
  const info = h.tools.inspectAction('repeat')
  const p = h.tools.proposeAction('repeat', {}, info.targets)
  h.setScope(s.discover().filter((id) => id !== 'a'))
  h.setScope(s.discover())
  assert.throws(() => h.accept(p.key), /denied/)
})
test('automatic span layout resolution is independent of order and refuses missing or duplicate roles', () => {
  const s = session({
    'a.start': field(1),
    'a.end': field(4),
    'b.center': field(5),
    'b.length': field(2),
    'b.width': { ...field(3), role: 'length' },
  })
  s.commit([s.edit('a.start', 3), s.edit('a.end', 6)])
  const input = { ...spec, examples: ['a.end', 'a.start'], targets: ['b.length', 'b.center'] }
  assert.deepEqual(
    inferSpans(s, input)
      .action.preview(s)
      .map((c) => [c.id, c.value]),
    [['b.center', 7]],
  )
  assert.throws(() => inferSpans(s, { ...input, targets: ['b.center'] }), /Incomplete/)
  assert.throws(() => inferSpans(s, { ...input, targets: s.discover('b.') }), /Duplicate/)
})
