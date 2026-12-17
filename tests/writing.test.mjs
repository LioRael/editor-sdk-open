import test from 'node:test'
import assert from 'node:assert/strict'
import { session } from 'editor-sdk'
import { connect } from 'editor-sdk/agent'
import { graphIntent, preferences } from 'editor-sdk/intent'

const brief = {
  brief: 'A museum opening',
  fields: {
    title: { to: 'banner.card.title', include: ['art'], maxChars: 28, minWords: 2 },
    body: { to: 'banner.card.body', include: ['Friday'], maxChars: 60 },
  },
  exclude: ['forest'],
  repair: true,
}
const valid = { title: 'Art at dusk', body: 'Join us on Friday.' }
function setup(profile, task = 'opening') {
  const props = {}
  for (const prefix of ['sample.card', 'banner.card']) {
    for (const key of ['title', 'body', 'tint', 'owner']) {
      props[prefix + '.' + key] = {
        source: 'private.doc',
        value: key === 'tint' ? 'grey' : 'private ' + key,
        choices: key === 'tint' ? ['grey', 'indigo'] : undefined,
        readonly: key === 'owner',
      }
    }
  }
  const s = session(props)
  const targets = s.discover('banner.card.')
  const h = connect(s, 'writer', s.discover(), { writable: targets })
  s.commit([
    s.edit('sample.card.title', 'Deep forest'),
    s.edit('sample.card.body', 'Look for the hidden trees.'),
    s.edit('sample.card.tint', 'indigo'),
  ])
  const job = graphIntent(h, {
    examples: s.discover('sample.card.'),
    targets,
    preferences: profile,
    task,
    styles: { 'banner.card.tint': { ink: 'indigo' } },
  })
  return { s, h, job }
}
test('only shape, aliases and the supplied brief enter a single batch', async () => {
  const { s, h, job } = setup()
  const calls = []
  const req = await job.composeText(brief, async (input) => {
    calls.push(input)
    return JSON.stringify(valid)
  })
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].keys, ['title', 'body'])
  assert.match(calls[0].prompt, /~2 words/)
  assert.doesNotMatch(JSON.stringify(calls), /forest|trees|private|banner|owner|grey|indigo|sample/i)
  assert.equal(s.read('banner.card.title'), 'private title')
  assert.throws(() => h.accept(req.key, ['banner.card.title']), /complete/)
  h.accept(req.key)
  assert.equal(s.read('banner.card.owner'), 'private owner')
  assert.equal(s.read('banner.card.body'), valid.body)
  s.undo()
  assert.equal(s.read('banner.card.body'), 'private body')
})
test('repair asks only for the failed key, preserving valid work and never echoing responses', async () => {
  const { h, job } = setup()
  const calls = []
  const req = await job.composeText(brief, async (input) => {
    calls.push(input)
    return JSON.stringify(
      input.attempt === 1 ? { ...valid, title: 'Earth and sky' } : { title: 'Art at night' },
    )
  })
  assert.deepEqual(
    calls.map((c) => c.keys),
    [['title', 'body'], ['title']],
  )
  assert.doesNotMatch(calls[1].prompt, /Earth|Friday|Join us/)
  assert.deepEqual(
    h.review(req.key).map((c) => c.value),
    ['Art at night', valid.body],
  )
})
test('rejects missing terms, duplicate strings, excluded content, copies and changed response shape', async () => {
  for (const bad of [
    { title: 'Party time' },
    { title: 'Forest art' },
    { title: 'Art' },
    { title: 'Art ' + 'a'.repeat(40) },
    { title: 'Friday art', body: 'FRIDAY ART' },
    { body: 'Look for the hidden trees.' },
    { title: 3 },
    { owner: 'changed' },
    { body: '' },
  ]) {
    const { job, s } = setup()
    let calls = 0
    await assert.rejects(
      job.composeText(brief, async () => {
        calls++
        return JSON.stringify({ ...valid, ...bad })
      }),
    )
    assert.ok(calls > 0 && calls <= 2)
    assert.equal(s.revision, 1)
  }
})
test('no repair by default, no overwriting a successful field during repair', async () => {
  const { job } = setup()
  let calls = 0
  await assert.rejects(
    job.composeText({ ...brief, repair: false }, async () => {
      calls++
      return '{}'
    }),
    /requirements/,
  )
  assert.equal(calls, 1)
  await assert.rejects(
    job.composeText(brief, async ({ attempt }) =>
      JSON.stringify(attempt === 1 ? { title: valid.title } : valid),
    ),
    /Unexpected/,
  )
})
test('eligibility, aliases and bounds fail before the provider can see any data', async () => {
  for (const spec of [
    { ...brief, fields: { a: { to: 'banner.card.owner' } } },
    { ...brief, fields: { a: { to: 'banner.card.body' }, b: { to: 'banner.card.body' } } },
    { ...brief, fields: { a: { to: 'banner.card.tint' } } },
    { ...brief, fields: { a: { to: 'banner.card.body', maxChars: -1 } } },
    { ...brief, fields: { 'a\nb': { to: 'banner.card.body' } } },
    { ...brief, preferences: ['banner.card.tint'] },
  ]) {
    let called = false
    await assert.rejects(
      setup().job.composeText(spec, async () => {
        called = true
        return '{}'
      }),
    )
    assert.equal(called, false)
  }
})
test('an intervening edit, cancellation, or a contract change discards all pending results', async () => {
  for (const stop of [
    ({ s }) => s.lock('banner.card.owner'),
    ({ h }) => h.setContract({}),
    (_, a) => a.abort(),
  ]) {
    const env = setup()
    const abort = new AbortController()
    let calls = 0
    await assert.rejects(
      env.job.composeText(
        brief,
        async () => {
          calls++
          stop(env, abort)
          return '{}'
        },
        abort.signal,
      ),
      /Conflict|cancelled|Stale/,
    )
    assert.equal(calls, 1)
    assert.equal(env.s.read('banner.card.body'), 'private body')
  }
})
test('cross-task presets stay local and share approval with generated fields', async () => {
  const profile = preferences()
  for (const task of ['deck', 'poster']) {
    const { h, job } = setup(profile, task)
    h.accept(job.propose([{ to: 'banner.card.tint', mode: 'copy' }]).key)
  }
  const { h, s, job } = setup(profile)
  const req = await job.composeText({ ...brief, preferences: ['banner.card.tint'] }, async (input) => {
    assert.doesNotMatch(JSON.stringify(input), /ink|tint|indigo/)
    return JSON.stringify(valid)
  })
  assert.equal(h.review(req.key).length, 3)
  h.accept(req.key)
  assert.equal(s.read('banner.card.tint'), 'indigo')
  s.undo()
  assert.equal(s.read('banner.card.tint'), 'grey')
})
test('snapshots terms before lazy loading and checks Unicode without splitting a code point', async () => {
  const { job, h } = setup()
  const include = ['星空']
  const spec = {
    brief: '寫展覽標題',
    fields: { title: { to: 'banner.card.title', include, maxChars: 3 } },
    exclude: ['花園'],
  }
  const req = job.composeText(spec, async ({ prompt }) => {
    assert.doesNotMatch(prompt, /secret/)
    return JSON.stringify({ title: '🌠星空' })
  })
  include[0] = 'secret'
  spec.exclude[0] = '星空'
  assert.equal(h.review((await req).key)[0].value, '🌠星空')
  for (const invalid of [
    { ...spec, exclude: 'art' },
    { ...spec, fields: { title: { to: 'banner.card.title', include: 'art' } } },
  ]) {
    await assert.rejects(
      job.composeText(invalid, async () => assert.fail()),
      /terms/,
    )
  }
})

test('a local cross-field check can request a rewrite without exposing the other fields', async () => {
  const { h, job } = setup()
  let checks = 0
  const req = await job.composeText(
    {
      ...brief,
      validate: (draft) => {
        assert(Object.isFrozen(draft))
        checks++
        return draft.title.includes('dusk') && draft.body.includes('morning') ? ['body'] : []
      },
    },
    async ({ attempt, keys, prompt }) => {
      if (attempt === 1) return JSON.stringify({ ...valid, body: 'Friday morning opening.' })
      assert.deepEqual(keys, ['body'])
      assert.doesNotMatch(prompt, /morning|dusk/)
      return JSON.stringify({ body: valid.body })
    },
  )
  assert.equal(checks, 2)
  assert.deepEqual(
    h.review(req.key).map((e) => e.value),
    Object.values(valid),
  )
})
test('a failed local check cannot escape the repair limit or create a partial edit', async () => {
  for (const validate of [
    () => ['title'],
    () => ['owner'],
    () => true,
    () => {
      throw Error('Invalid')
    },
  ]) {
    const { s, job } = setup()
    let calls = 0
    await assert.rejects(
      job.composeText({ ...brief, validate }, async ({ keys }) => {
        calls++
        return JSON.stringify(Object.fromEntries(keys.map((k) => [k, valid[k]])))
      }),
    )
    assert(calls <= 2)
    assert.equal(s.revision, 1)
  }
  const { job } = setup()
  await assert.rejects(
    job.composeText({ ...brief, exclude: ['art'] }, async () => assert.fail()),
    /Conflicting/,
  )
})

test('uses a public purpose, budgets repair hints and rejects invented numbers', async () => {
  const { job, h } = setup()
  const spec = {
    ...brief,
    brief: 'Art opening in Hall 4',
    restrictNumbers: true,
    fields: { ...brief.fields, body: { ...brief.fields.body, purpose: 'Invite guests' } },
  }
  const req = await job.composeText(spec, async ({ prompt, attempt, keys }) => {
    assert.match(prompt, /Invite guests/)
    assert.doesNotMatch(prompt, /max 60|chars/)
    if (attempt === 1) return JSON.stringify({ ...valid, body: 'Join us Friday at ９:３０.' })
    assert.deepEqual(keys, ['body'])
    assert.match(prompt, /Omit extra numbers/)
    assert.doesNotMatch(prompt, /９|３０/)
    return JSON.stringify({ body: 'Join us in Hall ４ on Friday.' })
  })
  assert.equal(h.review(req.key)[1].value, 'Join us in Hall ４ on Friday.')
  await assert.rejects(
    job.composeText({ ...spec, fields: { title: { ...brief.fields.title, purpose: ' ' } } }, async () =>
      assert.fail(),
    ),
    /purpose/,
  )
})
test('character and word bounds enter only the relevant repair request', async () => {
  for (const [title, fix] of [
    ['art', /at least 2 words/],
    ['art ' + 'x'.repeat(30), /Limit to 28 characters/],
  ]) {
    const { job } = setup()
    await job.composeText(brief, async ({ prompt, attempt }) => {
      if (attempt === 1) {
        assert.doesNotMatch(prompt, fix)
        return JSON.stringify({ ...valid, title })
      }
      assert.match(prompt, fix)
      return JSON.stringify({ title: valid.title })
    })
  }
})

test('reader mode derives changes from actual before and after values without sending them', async () => {
  const s = session({
    'from.card.title': { source: 'x', value: 'Private heading' },
    'from.card.body': { source: 'x', value: 'Two confidential destinations.' },
    'to.card.title': { source: 'y', value: 'Draft' },
    'to.card.body': { source: 'y', value: 'Empty' },
  })
  const h = connect(s, 'writer', s.discover(), { writable: s.discover('to.') })
  s.commit([
    s.edit('from.card.title', 'Do you have a permit?'),
    s.edit('from.card.body', 'We issue permits.\nOthers need clearance.'),
  ])
  const job = graphIntent(h, { examples: s.discover('from.'), targets: s.discover('to.') })
  const req = await job.composeText(
    {
      brief: 'Gallery opening',
      audience: 'visitors',
      fields: {
        title: { to: 'to.card.title', maxChars: 30 },
        body: { to: 'to.card.body', anyOf: ['entry', 'admission'], avoid: ['classified'] },
      },
    },
    async ({ prompt }) => {
      assert.match(prompt, /question; address reader/)
      assert.match(prompt, /first-person plural; 2 lines/)
      assert.doesNotMatch(prompt, /clearance|permit|private|confidential|classified|card\./i)
      return JSON.stringify({ title: 'Can you join us?', body: 'We are open.\nFree admission.' })
    },
  )
  assert.equal(h.review(req.key).length, 2)
})
test('local phrase exclusions stay scoped and alternatives can be repaired without leaking rejected copy', async () => {
  const { job, h } = setup()
  const spec = {
    ...brief,
    audience: 'guests',
    fields: {
      ...brief.fields,
      title: { ...brief.fields.title, avoid: ['Friday'], anyOf: ['opening', 'show'] },
    },
  }
  const req = await job.composeText(spec, async ({ attempt, keys, prompt }) => {
    if (attempt === 1) return JSON.stringify({ ...valid, title: 'Friday art show' })
    assert.deepEqual(keys, ['title'])
    assert.doesNotMatch(prompt, /Friday/)
    return JSON.stringify({ title: 'Art opening' })
  })
  h.accept(req.key)
  const fresh = setup()
  await assert.rejects(
    fresh.job.composeText({ ...spec, repair: false }, async () => JSON.stringify(valid)),
    /missing alternative/,
  )
  for (const invalid of [
    { ...spec, audience: '' },
    { ...spec, exclude: ['opening', 'show'] },
    { ...spec, fields: { title: { ...brief.fields.title, avoid: 'secret' } } },
  ]) {
    await assert.rejects(
      fresh.job.composeText(invalid, async () => assert.fail()),
      /Invalid|Conflicting/,
    )
  }
})
test('optional form validation requires only newly demonstrated structure', async () => {
  const s = session({
    'a.card.title': { source: 'sample', value: 'Old' },
    'a.card.body': { source: 'sample', value: 'One line' },
    'b.card.title': { source: 'page', value: 'Title' },
    'b.card.body': { source: 'page', value: 'Summary' },
  })
  const host = connect(s, 'editor', s.discover(), { writable: s.discover('b.') })
  s.commit([s.edit('a.card.title', 'Which route?'), s.edit('a.card.body', 'East\nWest')])
  const job = graphIntent(host, { examples: s.discover('a.'), targets: s.discover('b.') })
  const spec = {
    brief: '選擇時間',
    preserveForm: true,
    repair: true,
    fields: { title: { to: 'b.card.title' }, body: { to: 'b.card.body' } },
  }
  const req = await job.composeText(spec, async ({ attempt, prompt }) => {
    if (attempt === 1) return JSON.stringify({ title: '選擇時間', body: '上午或下午' })
    assert.match(prompt, /use question/)
    assert.match(prompt, /use 2 lines/)
    return JSON.stringify({ title: '何時出發？', body: '上午\n下午' })
  })
  assert.deepEqual(
    host.review(req.key).map((e) => e.value),
    ['何時出發？', '上午\n下午'],
  )
})

test('repair uses only failed public hints, pinned before the first await', async () => {
  const { job, h } = setup()
  const checks = [
    { test: (text) => text.includes('Friday'), hint: 'Keep the day' },
    { test: (text) => text.includes('free'), hint: 'Mention free entry' },
  ]
  const spec = { ...brief, fields: { ...brief.fields, body: { ...brief.fields.body, checks } } }
  const calls = []
  const result = job.composeText(spec, async (request) => {
    calls.push(request)
    return JSON.stringify(request.attempt === 1 ? valid : { body: 'Enjoy free entry on Friday.' })
  })
  checks[1].hint = 'private'
  checks[1].test = () => true
  const proposal = await result
  assert.deepEqual(
    calls.map((c) => c.keys),
    [['title', 'body'], ['body']],
  )
  assert.doesNotMatch(calls[0].prompt, /Mention free entry/)
  assert.match(calls[1].prompt, /Mention free entry/)
  assert.doesNotMatch(calls[1].prompt, /Keep the day|private|Join us|Art at dusk/)
  assert.deepEqual(
    h.review(proposal.key).map((v) => v.value),
    [valid.title, 'Enjoy free entry on Friday.'],
  )
})

test('invalid checks fail before dispatch and failed predicates cannot escape the repair limit', async () => {
  for (const [checks, expected] of [
    [[{ hint: '', test: () => true }], 0],
    [Array(17).fill({ hint: 'x', test: () => true }), 0],
    [[{ hint: 'x', test: async () => true }], 1],
    [[{ hint: 'x', test: () => false }], 2],
  ]) {
    const { job, s } = setup()
    let calls = 0
    await assert.rejects(
      job.composeText(
        {
          ...brief,
          fields: { ...brief.fields, body: { ...brief.fields.body, checks } },
        },
        async ({ attempt }) => {
          calls++
          return JSON.stringify(attempt === 1 ? valid : { body: valid.body })
        },
      ),
      /text check|failed local check/,
    )
    assert.equal(calls, expected)
    assert.equal(s.read('banner.card.body'), 'private body')
  }
})
