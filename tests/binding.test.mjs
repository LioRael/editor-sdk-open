import assert from 'node:assert/strict'
import test from 'node:test'
import { session } from 'editor-sdk'
import { connect } from 'editor-sdk/agent'
import { bindGraph, bindObjects, graphIntent, preferences } from 'editor-sdk/intent'

const field = (value, extra = {}) => ({ source: 'test', value, ...extra })
function resize(p, task, unit = 'px') {
  const s = session({
    'page.heading.fontSize': field(20, { unit }),
    'page.heading.colour': field('black'),
    'card/title/text_size': field(16, { unit }),
    'card/title/color': field('red'),
  })
  const examples = s.discover('page'),
    targets = s.discover('card')
  const h = connect(s, 'layout', s.discover(), { writable: targets })
  s.commit([s.edit(examples[0], 30), s.edit(examples[1], 'blue')])
  const job = graphIntent(h, { examples, targets, preferences: p, task })
  const feedback = (mode = 'ratio', accept = true) => {
    const { key } = job.propose([{ to: targets[0], mode }])
    if (accept) h.accept(key)
    else h.reject(key)
  }
  return { job, feedback, h, s, targets }
}
test('field paths bind without node declarations and leave unrelated fields untouched', () => {
  const { job, h, s, targets } = resize()
  assert.deepEqual(
    job.decisions.map((d) => d.reason),
    ['ambiguous', 'matched'],
  )
  assert.deepEqual(job.bindings.examples.at(-1).fields, {
    'font-size': 'page.heading.fontSize',
    color: 'page.heading.colour',
  })
  const p = job.propose()
  h.accept(p.key)
  assert.equal(s.read(targets[0]), 16)
  assert.equal(s.read(targets[1]), 'blue')
})
test('automatic paths reject collisions and scope violations and respect explicit field roles', () => {
  const s = session({
    'a.color': field('red'),
    'a.colour': field('blue'),
    secret: field(0),
    'layers[0].pigment': field('a', { role: 'color' }),
    'layers[1].color': field('b'),
    'out.color': field('x'),
  })
  const h = connect(
    s,
    'test',
    s.discover().filter((id) => id !== 'secret'),
  )
  assert.throws(() => bindGraph(h, ['a.color', 'a.colour']), /Ambiguous/)
  assert.throws(() => bindGraph(h, ['secret']), /denied/)
  assert.throws(() => bindGraph(h, ['a.color', 'a.color']), /Ambiguous/)
  const selected = bindGraph(h, s.discover('layers'))
  assert.equal(selected[2].fields.color, 'layers[0].pigment')
  assert.equal(selected[2].role, selected[3].role)
})
test('native records automatically bind cyclic and shared references, skip getters and private subtrees', () => {
  const s = session({ 'a.colour': field('black'), 'b.textColor': field('grey') })
  const h = connect(s, 'test', s.discover())
  const parent = { id: 'group', type: 'page' }
  const a = {
    id: 'a',
    kind: 'heading',
    colour: 'navy',
    parent,
    secret: { foo: 'hidden' },
    get trap() {
      throw Error('accessor')
    },
  }
  parent.children = [a, a]
  const b = { key: 'b', type: 'title', textColor: 'grey' }
  s.commit([s.edit('a.colour', 'navy')])
  const examples = bindObjects(h, [parent, a], ['a.colour'])
  assert.equal(examples[0].links.length, 2)
  assert.doesNotMatch(JSON.stringify(examples), /secret|hidden|trap/)
  const targets = bindObjects(h, [b], ['b.textColor'])
  const req = graphIntent(h, { examples, targets }).propose()
  h.accept(req.key)
  assert.equal(s.read('b.textColor'), 'navy')
  assert.throws(() => bindObjects(h, [b], ['b.textColor']), /stale/)
  assert.throws(() => bindObjects(h, [a, a], ['a.colour']), /duplicate/)
})
test('task consensus requires distinct task families, respects local vetoes and survives transport', () => {
  const p = preferences()
  for (let i = 0; i < 4; i++) resize(p, 'slides').feedback()
  assert.equal(resize(p, 'card').job.decisions[0].preference, undefined)
  resize(p, 'poster').feedback()
  const restored = preferences(JSON.parse(JSON.stringify(p.snapshot())))
  const d = resize(restored, 'card').job.decisions[0]
  assert.deepEqual(d.preference, {
    mode: 'ratio',
    scope: 'transfer',
    tasks: 2,
    accepted: 5,
    rejected: 0,
  })
  assert.equal(resize(restored, 'card', 'pt').job.decisions[0].preference, undefined)
  assert.equal(resize(restored).job.decisions[0].preference, undefined)
  resize(restored, 'card').feedback('ratio', false)
  assert.equal(resize(restored, 'card').job.decisions[0].preference, undefined)
  resize(restored, 'card').feedback('delta')
  resize(restored, 'card').feedback('delta')
  assert.equal(resize(restored, 'card').job.decisions[0].preference.mode, 'delta')
  assert.equal(resize(restored, 'card').job.decisions[0].preference.scope, 'task')
  assert.equal(resize(restored, 'book').job.decisions[0].preference, undefined)
  assert.throws(() => resize(restored, '  '), /task label/)
})
test('composition uses a selected preference, sends one field at a time and commits atomically', async () => {
  const p = preferences()
  for (const task of ['sheet', 'poster']) resize(p, task).feedback()
  const { s, h, job, targets } = resize(p, 'cover')
  let calls = 0
  const req = await job.compose(
    targets.map((to) => ({ to, usePreference: true })),
    async (part) => {
      calls++
      assert.equal(part.field.id, targets[1])
      assert.equal(part.example.id, 'page.heading.colour')
      assert.doesNotMatch(JSON.stringify(part), /fontSize|text_size/)
      return { value: 'cyan', reason: 'Adapt the hue' }
    },
  )
  assert.equal(calls, 1)
  assert.equal(s.read(targets[0]), 16)
  assert.throws(() => h.accept(req.key, [targets[0]]), /complete/)
  h.accept(req.key)
  assert.deepEqual(targets.map(s.read), [24, 'cyan'])
  s.undo()
  assert.deepEqual(targets.map(s.read), [16, 'red'])
})
test('late revocation aborts generation before another part can be sent', async () => {
  const { s, h, job, targets } = resize()
  let calls = 0
  await assert.rejects(
    job.compose(
      targets.map((to) => ({ to })),
      async () => {
        calls++
        h.setContract({})
        return { value: 18, reason: 'Adjusted' }
      },
    ),
    /Stale/,
  )
  assert.equal(calls, 1)
  assert.deepEqual(targets.map(s.read), [16, 'red'])
})
test('transferred presets resolve through the destination vocabulary, never replay the original value', async () => {
  const author = preferences()
  function create(task, warm, base = 'grey') {
    const s = session({
      'a.title.color': field('black'),
      'b.title.color': field(base, { choices: ['grey', warm] }),
    })
    s.commit([s.edit('a.title.color', 'orange')])
    const h = connect(s, 'layout', s.discover())
    const job = graphIntent(h, {
      task,
      preferences: author,
      examples: ['a.title.color'],
      targets: ['b.title.color'],
      styles: { 'b.title.color': { warm } },
    })
    return { s, h, job }
  }
  const parts = [{ to: 'b.title.color', usePreference: true }]
  for (const task of ['mail', 'print']) {
    const { h, job } = create(task, '#ff9944')
    h.accept((await job.compose(parts, async () => ({ value: '#ff9944', reason: 'warm tone' }))).key)
  }
  assert.doesNotMatch(JSON.stringify(author.snapshot()), /ff9944/)
  const { job, h } = create('catalog', 'peach')
  assert.equal(job.decisions[0].style.scope, 'transfer')
  const p = await job.compose(parts, async () => assert.fail('unexpected generation'))
  assert.equal(h.review(p.key)[0].value, 'peach')
  h.reject(p.key)
  assert.equal(create('catalog', 'peach').job.decisions[0].style, undefined)
  await assert.rejects(
    create('banner', 'peach', 'peach').job.compose(parts, async () => assert.fail('already set')),
    /count/,
  )
})
test('a protected later field prevents every model call before composition starts', async () => {
  const { s, h, targets } = resize()
  s.lock(targets[1])
  const job = graphIntent(h, { examples: s.discover('page.'), targets })
  await assert.rejects(
    job.compose(
      targets.map((to) => ({ to })),
      async () => assert.fail('unexpected generation'),
    ),
    /writable/,
  )
})
