import { test } from 'node:test'
import assert from 'node:assert/strict'
import { composeTextBatch } from 'editor-sdk/intent'
import { cases } from './flagship-cases.mjs'
import { writingJob, initial } from './writing-workspace.mjs'
const make = () => cases.slice(0, 2).map((c) => writingJob(c, true, { audience: c.audience }))
const offline = {
  status: 'You are offline',
  message: 'Your notes are saved on this device.',
  action: 'Retry',
}
const exhibit = { title: '臺北星空夜展', caption: '週六免費入場', action: '預約' }
test('explicit batch shares one provider call with separate contracts and decisions', async () => {
  const jobs = make()
  let calls = 0
  const results = await composeTextBatch(jobs, async (request) => {
    calls++
    assert.deepEqual(request.keys, ['b0', 'b1'])
    assert.doesNotMatch(request.prompt, /camera|花園|card\.|grey|indigo|Studio 27/)
    return JSON.stringify({ b1: exhibit, b0: offline })
  })
  assert.equal(calls, 1)
  assert.deepEqual(
    results.map((r) => r.status),
    ['fulfilled', 'fulfilled'],
  )
  jobs[0].host.accept(results[0].value.key)
  jobs[1].host.reject(results[1].value.key)
  assert.deepEqual(jobs[1].read(), initial(cases[1]))
  assert.equal(jobs[0].read().status, offline.status)
})
test('a second round contains only the failed field of the remaining job', async () => {
  const jobs = make()
  const calls = []
  const results = await composeTextBatch(jobs, async (request) => {
    calls.push(request)
    if (request.attempt === 1)
      return JSON.stringify({ b0: offline, b1: { ...exhibit, caption: 'Missing time' } })
    assert.deepEqual(request.keys, ['b1'])
    assert.doesNotMatch(request.prompt, /offline|Missing time|action:|title:/)
    return JSON.stringify({ b1: { caption: exhibit.caption } })
  })
  assert.equal(calls.length, 2)
  assert.equal(results[1].status, 'fulfilled')
})
test('invalid jobs cannot disclose their brief, revoked jobs cannot install results', async () => {
  const jobs = make()
  jobs[0].spec.fields.status.to = 'dest.card.credit'
  const results = await composeTextBatch(jobs, async ({ keys, prompt }) => {
    assert.deepEqual(keys, ['b1'])
    assert.doesNotMatch(prompt, /offline/)
    jobs[1].host.setContract({})
    return JSON.stringify({ b1: exhibit })
  })
  assert.match(String(results[0].reason), /writable/)
  assert.match(String(results[1].reason), /Stale|Conflict/)
})
test('group failures never install drafts and malformed entries are isolated', async () => {
  for (const output of ['{}', '[]', 'null', '{"b2":{}}', '{']) {
    const jobs = make()
    const results = await composeTextBatch(jobs, async () => output)
    assert.deepEqual(
      results.map((r) => r.status),
      ['rejected', 'rejected'],
    )
    jobs.forEach((job, i) => assert.deepEqual(job.read(), initial(cases[i])))
  }
  const jobs = make()
  const result = await composeTextBatch(jobs, async () => JSON.stringify({ b0: offline, b1: 42 }))
  assert.deepEqual(
    result.map((r) => r.status),
    ['fulfilled', 'rejected'],
  )
})
test('cancellation and provider errors settle every member', async () => {
  for (const mode of ['cancel', 'failure']) {
    const ctl = new AbortController()
    const results = await composeTextBatch(
      make(),
      async (_, signal) => {
        assert.equal(signal, ctl.signal)
        if (mode === 'failure') throw Error('unavailable')
        ctl.abort()
        return JSON.stringify({ b0: offline, b1: exhibit })
      },
      ctl.signal,
    )
    for (const result of results)
      assert.match(String(result.reason), mode === 'cancel' ? /cancelled/ : /unavailable/)
  }
})
import { cases as notices } from './semantic-cases.mjs'
const noticeJob = (c) =>
  writingJob(c, true, { audience: c.audience, transferConstraints: true, repair: true })
test('adaptive batches isolate compound briefs and retry only the lost exception', async () => {
  const jobs = notices.map(noticeJob),
    groups = []
  const results = await composeTextBatch(
    jobs,
    async ({ keys, prompt, attempt }) => {
      groups.push(keys)
      assert.doesNotMatch(prompt, /plaza|展廳|show is cancelled/)
      const texts = [
        notices[0].brief,
        'Podcast downloads may pause during maintenance.',
        attempt === 1 ? '夜間開放，包含陶藝室。' : notices[2].brief,
        notices[3].brief,
      ]
      return JSON.stringify(
        Object.fromEntries(keys.map((k) => [k, { notice: texts[Number(k.slice(1))] }])),
      )
    },
    undefined,
    { adaptive: true },
  )
  assert.deepEqual(groups, [['b0', 'b1', 'b2'], ['b3'], ['b2']])
  for (const r of results) assert.equal(r.status, 'fulfilled', r.reason?.message)
  jobs[2].host.accept(results[2].value.key)
  assert.equal(jobs[2].read().notice, notices[2].brief)
})
test('explicit target date overrides a removed demonstration date', async () => {
  const c = structuredClone(notices[0])
  c.fields.notice.include.push('today')
  c.brief = 'Use the garden gate today.'
  await noticeJob(c).compose(async ({ prompt }) => {
    assert.doesNotMatch(prompt, /omit relative dates/)
    return JSON.stringify({ notice: c.brief })
  })
})
test('cancellation stops queued groups and oversized prompts never reach provider', async () => {
  const controller = new AbortController()
  let calls = 0
  const results = await composeTextBatch(
    notices.map(noticeJob),
    async () => {
      calls++
      controller.abort()
      return '{}'
    },
    controller.signal,
    { adaptive: true, maxItems: 1 },
  )
  assert.equal(calls, 1)
  assert.ok(results.every((r) => r.status === 'rejected'))
  const small = await composeTextBatch(
    [noticeJob(notices[0])],
    async () => {
      throw Error('sent')
    },
    undefined,
    { maxChars: 10 },
  )
  assert.match(small[0].reason.message, /too large/)
})
