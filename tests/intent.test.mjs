import assert from 'node:assert/strict'
import test from 'node:test'
import { session, view } from 'editor-sdk'
import { connect } from 'editor-sdk/agent'
import { collaborate } from 'editor-sdk/collaboration'
import { graphIntent, preferences } from 'editor-sdk/intent'
const field = (value) => ({ value, source: 'native' })
const leaf = (id, role = 'title', property = 'size') => ({ id, role, fields: { [property]: id } })
const link = (relation, to) => ({ relation, to })
const choice = [{ to: 'b', mode: 'ratio' }]
const base = { examples: [leaf('a')], targets: [leaf('b')] }
function setup(profile, options = {}) {
  const s = session({
    a: field(20),
    b: { ...field(16), max: 55 },
    secret: field('private'),
    body: field('hello'),
  })
  const h = connect(s, 'agent', ['a', 'b', 'body'], { writable: ['b', 'body'], ...options })
  s.commit([s.edit('a', 30), s.edit('secret', 'hidden')])
  return { s, h, run: () => graphIntent(h, { ...base, preferences: profile }) }
}
const output = (value = 22, other = {}) =>
  JSON.stringify({ edits: [{ from: 'a', to: 'b', value, reason: 'Fit', ...other }] })
test('two-hop relationships disambiguate reordered cycles and a shared reference', () => {
  const s = session({ a: field('a'), b: field('b'), c: field('c'), d: field('d') })
  const h = connect(s, 'test', s.discover())
  s.commit([s.edit('a', 'red'), s.edit('b', 'blue')])
  function graph(a, b) {
    return [
      { id: 'root', role: 'root', links: [link('hero', 'one'), link('aside', 'two')] },
      { id: 'one', role: 'block', links: [link('text', a), link('style', 'shared')] },
      { id: 'two', role: 'block', links: [link('text', b), link('style', 'shared')] },
      { id: 'shared', role: 'style', links: [link('owner', 'root')] },
      leaf(a, 'heading', 'ink'),
      leaf(b, 'heading', 'ink'),
    ]
  }
  const intent = graphIntent(h, { examples: graph('a', 'b'), targets: graph('c', 'd').reverse() })
  assert.deepEqual(
    intent.decisions.map((d) => d.from),
    ['b', 'a'],
  )
  const p = intent.propose()
  assert.throws(() => h.accept(p.key, ['c']), /complete/)
  assert.equal(h.demonstration(p.key).graph.origin, 'rules')
  h.accept(p.key)
  assert.deepEqual([s.read('c'), s.read('d')], ['red', 'blue'])
  s.undo()
  assert.equal(s.read('c'), 'c')
})
test('ambiguous siblings stay unresolved and malformed or hidden graph inputs fail', () => {
  const { h } = setup()
  const s = session({ a: field('a'), b: field('b'), c: field('c') })
  s.commit([s.edit('a', 'red'), s.edit('b', 'blue')])
  const task = graphIntent(connect(s, 'x', s.discover()), {
    examples: [leaf('a'), leaf('b')],
    targets: [leaf('c')],
  })
  assert.equal(task.decisions[0].reason, 'ambiguous')
  assert.throws(() => task.propose(), /count/)
  assert.throws(() => graphIntent(h, { ...base, targets: [leaf('secret')] }), /denied/)
  assert.throws(() => graphIntent(h, { ...base, targets: [leaf('b'), leaf('b')] }), /Duplicate/)
  assert.throws(
    () => graphIntent(h, { ...base, targets: [{ ...leaf('b'), links: [link('x', 'missing')] }] }),
    /Dangling/,
  )
})
test('explicit human decisions personalize by semantic role, without automatically choosing', () => {
  const p = preferences()
  for (let i = 0; i < 2; i++) {
    const { h, run } = setup(p)
    const req = run().propose(choice)
    assert.equal(p.snapshot()[0]?.accepted ?? 0, i)
    h.accept(req.key)
  }
  assert.equal(JSON.stringify(p.snapshot()).includes('private'), false)
  const restored = preferences(JSON.parse(JSON.stringify(p.snapshot())))
  const { h, run } = setup(restored)
  assert.equal(run().decisions[0].preference.mode, 'ratio')
  assert.throws(() => run().propose(), /count/)
  assert.equal(
    graphIntent(h, {
      examples: [leaf('a', 'caption')],
      targets: [leaf('b', 'caption')],
      preferences: restored,
    }).decisions[0].preference,
    undefined,
  )
  h.reject(run().propose(choice).key)
  assert.equal(run().decisions[0].preference, undefined)
  const request = run().propose(choice)
  h.setContract({})
  assert.equal(h.tools.decision(request.key).status, 'rejected')
  assert.equal(restored.snapshot()[0].rejected, 1)
  restored.clear()
  assert.deepEqual(restored.snapshot(), [])
})
test('model receives a bounded copy, can propose novel content across roles, and cannot commit', async () => {
  const { h, s } = setup()
  const intent = graphIntent(h, { ...base, targets: [leaf('body', 'note', 'line')] })
  const request = await intent.reason(async (input) => {
    assert.doesNotMatch(JSON.stringify(input), /secret|hidden|private/)
    input.fields[0].id = 'secret'
    return output('An original headline', { to: 'body' })
  })
  assert.equal(s.read('body'), 'hello')
  assert.equal(h.demonstration(request.key).graph.origin, 'model')
  assert.equal(h.review(request.key)[0].value, 'An original headline')
  h.accept(request.key)
  assert.equal(s.read('body'), 'An original headline')
})
test('invalid outputs, protected targets, unsupported source IDs and ungranted writes fail closed', async () => {
  const { run, s } = setup()
  const task = run()
  for (const response of [
    output(1, { to: 'secret' }),
    output(20, { from: 'body' }),
    output(22, { code: 'run' }),
    output('text'),
    output(99),
    output(16),
    '[]',
    'bad json',
    'x'.repeat(65537),
  ]) {
    await assert.rejects(task.reason(async () => response))
  }
  const blocked = setup(undefined, { writable: [] }).run()
  await assert.rejects(
    blocked.reason(async () => output()),
    /Invalid/,
  )
  s.lock('b')
  await assert.rejects(
    task.reason(async () => output()),
    /Conflict/,
  )
})
test('stale model completions and revoked access never create proposals', async () => {
  for (const mutate of [
    ({ s }) => {
      s.lock('a')
      s.lock('a', false)
    },
    ({ h }) => {
      h.setScope(['a'])
      h.setScope(['a', 'b'])
    },
    ({ h }) => {
      h.pause()
      h.pause(false)
    },
    ({ h }) => h.setContract({ writable: ['b'] }),
    ({ h }) => h.revoke(),
  ]) {
    const env = setup()
    await assert.rejects(
      env.run().reason(async () => {
        mutate(env)
        return output()
      }),
      /Stale|Conflict/,
    )
    assert.equal(env.s.read('b'), 16)
  }
  const abort = new AbortController()
  await assert.rejects(
    setup()
      .run()
      .reason(
        async () => {
          abort.abort()
          return output()
        },
        '',
        abort.signal,
      ),
    /cancelled/,
  )
})
test('read dependencies, scope and required view remain pinned through approval', async () => {
  const basis = view(
    { name: 'v', targets: ['body'], mediaType: 'text/plain', description: 'v' },
    (read) => read('body'),
  )
  const { h, s, run } = setup(undefined, { views: [basis], requiredView: 'v' })
  assert.throws(run, /Required/)
  const job = graphIntent(h, { ...base, basedOn: h.tools.readView('v') })
  const p = await job.reason(async () => output())
  s.commit([s.edit('body', 'other')])
  assert.throws(() => h.accept(p.key), /View conflict/)
})
test('collaboration closes a model request with its participant', async () => {
  const { s } = setup()
  const room = collaborate(s)
  const host = await room.agent('guest', ['a', 'b'])
  const job = graphIntent(host, base)
  await assert.rejects(
    job.reason(async () => {
      room.close()
      return output()
    }),
  )
  assert.equal(s.read('b'), 16)
})
test('identity traversal visits a shared object once and ignores undeclared native data', async () => {
  const { projectGraph } = await import('editor-sdk/intent')
  const a = { title: 'x', private: 'hidden' },
    b = { title: 'y', owner: a }
  a.items = [b, b]
  const graph = projectGraph([a], (n) => ({
    role: n.title,
    links: n.items
      ? n.items.map((to) => ({ relation: 'item', to }))
      : [{ relation: 'owner', to: n.owner }],
  }))
  assert.equal(graph.length, 2)
  assert.equal(graph[0].links[0].to, graph[0].links[1].to)
  assert.equal(graph[1].links[0].to, graph[0].id)
  assert.doesNotMatch(JSON.stringify(graph), /hidden/)
})
test('preset preferences learn only named allowed styles and clearing prevents pending feedback', async () => {
  const profile = preferences()
  function example() {
    const s = session({ a: field('winter'), b: { ...field('#222'), choices: ['#222', '#f55'] } })
    s.commit([s.edit('a', 'spring')])
    const h = connect(s, 'model', s.discover())
    const job = graphIntent(h, {
      examples: [leaf('a', 'copy', 'season')],
      targets: [leaf('b', 'poster', 'ink')],
      preferences: profile,
      styles: { b: { coral: '#f55' } },
    })
    return { job, h }
  }
  for (let i = 0; i < 2; i++) {
    const { h, job } = example()
    h.accept((await job.reason(async () => output('#f55'))).key)
  }
  assert.doesNotMatch(JSON.stringify(profile.snapshot()), /winter|spring|#f55/)
  const { h, job } = example()
  assert.equal(job.decisions[0].style.name, 'coral')
  const pending = await job.reason(async () => output('#f55'))
  profile.clear()
  h.accept(pending.key)
  assert.deepEqual(profile.snapshot(), [])
  await assert.rejects(
    job.reason(async () => output('#f55')),
    /cancelled/,
  )
})
test('unchanged sibling context prevents copying to the wrong branch', () => {
  const s = session({
    hero: field('black'),
    note: field('grey'),
    target: field('blue'),
    other: field('green'),
  })
  const h = connect(s, 'layout', s.discover())
  const pair = (one, two) => [
    { id: 'doc', role: 'root', links: [link('hero', one), link('note', two)] },
    leaf(one),
    leaf(two),
  ]
  s.commit([s.edit('hero', 'navy')])
  const result = graphIntent(h, { examples: pair('hero', 'note'), targets: pair('target', 'other') })
  assert.deepEqual(
    result.decisions.map((d) => d.reason),
    ['matched', 'unmatched'],
  )
  assert.deepEqual(
    result.propose().changes.map((c) => c.id),
    ['target'],
  )
})
