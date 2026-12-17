import test from 'node:test'
import assert from 'node:assert/strict'
import { session, action } from 'editor-sdk'
import { collaborate } from 'editor-sdk/collaboration'

function setup() {
  const field = { source: 'note', value: 'before' }
  const s = session({ title: field, body: field, private: field })
  let time = 0
  const room = collaborate(s, { ttlMs: 10, now: () => time })
  const human = room.human('Sam', ['title', 'body', 'private'], { writable: ['title', 'private'] })
  return {
    s,
    room,
    human,
    tick: (ms) => {
      time += ms
    },
  }
}

test('semantic selections are ordered and filtered, membership changes do not edit the document', async () => {
  const { s, room, human } = setup()
  const events = []
  room.subscribe(() => events.push(human.tools.peers()))
  const a = await room.agent('writer', ['title', 'body'])
  assert.equal(events.length, 1)
  events.length = 0
  human.tools.select(['private', 'title', 'title'], 2)
  assert.equal(human.tools.select(['body'], 1), false)
  assert.deepEqual(a.tools.peers(), [{ name: 'Sam', role: 'human', selection: ['title'] }])
  a.tools.select(['body'], 0)
  assert.throws(() => a.tools.select(['private'], 1), /Access/)
  const view = human.tools.peers()
  view[0].selection.push('private')
  assert.deepEqual(human.tools.peers()[0].selection, ['body'])
  await Promise.resolve()
  assert.equal(events.length, 1)
  a.setScope(['title'])
  assert.deepEqual(human.tools.peers()[0].selection, [])
  a.pause()
  assert.deepEqual(human.tools.peers(), [])
  assert.throws(() => a.tools.peers(), /Access/)
  a.pause(false)
  assert.equal(s.revision, 0)
  assert.equal(s.canUndo, false)
  s.rebind({ remove: ['title'] })
  s.undo()
  assert.throws(() => a.tools.inspect('title'), /Access/)
  assert.deepEqual(human.tools.discover(), ['body', 'private'])
  room.close()
  assert.throws(() => human.tools.heartbeat(), /Disconnected/)
})

test('expiry, participant replacement and delayed disconnect revoke retained tools and proposals', async () => {
  const { room, tick, human, s } = setup()
  const old = await room.agent('writer', ['title'])
  const p = old.tools.propose([s.edit('title', 'old')])
  const retained = old.tools.inspect
  const fresh = await room.agent('writer', ['title'])
  old.leave()
  assert.throws(() => retained('title'), /Disconnected/)
  assert.throws(() => old.accept(p.key), /Disconnected/)
  const q = fresh.tools.propose([s.edit('title', 'new')])
  assert.notEqual(q.key, p.key)
  assert.throws(() => fresh.accept(p.key), /Unknown/)
  tick(6)
  human.tools.heartbeat()
  tick(4)
  assert.throws(() => fresh.tools.heartbeat(), /Disconnected/)
  assert.deepEqual(human.tools.peers(), [])
  const late = room.agent('same', ['title'])
  const newer = room.human('same', ['body'])
  await assert.rejects(late, /Superseded/)
  assert.deepEqual(newer.tools.discover(), ['body'])
  tick(10)
  room.sweep()
  assert.throws(() => newer.tools.inspect('body'), /Disconnected/)
  assert.equal(s.revision, 0)
})

test('scoped human edits and named proposals share versions, locks and independent write permissions', async () => {
  const { room, human, s } = setup()
  const command = action(
    { name: 'copy', description: 'Copy title', targets: ['title', 'body'], parameters: {} },
    (_, read) => ({ body: read('title') }),
  )
  const a = await room.agent('writer', ['title', 'body'], { actions: [command], writable: [] })
  assert.equal('commit' in a.tools, false)
  assert.equal('accept' in a.tools, false)
  assert.throws(() => human.tools.commit([s.edit('title', 'X'), s.edit('body', 'Y')]), /denied/)
  assert.equal(s.revision, 0)
  human.tools.commit([s.edit('title', 'first'), s.edit('private', 'hidden')])
  assert.deepEqual(
    a.tools.demonstration().map((c) => c.id),
    ['title'],
  )
  assert.throws(() => a.tools.propose([s.edit('body', 'direct')]), /denied/)
  const propose = () => a.tools.proposeAction('copy', {}, a.tools.inspectAction('copy').targets)
  const p = propose()
  human.tools.commit([s.edit('title', 'second')])
  assert.throws(() => a.accept(p.key), /Conflict/)
  const q = propose()
  s.lock('body')
  assert.throws(() => a.review(q.key), /Conflict/)
  s.lock('body', false)
  const r = propose()
  a.setScope(['body'])
  assert.throws(() => a.accept(r.key), /Access/)
  a.setScope(['title', 'body'])
  assert.throws(() => a.accept(r.key), /Access/)
  const last = propose()
  human.tools.commit([s.edit('private', 'still hidden')])
  a.accept(last.key)
  assert.equal(s.read('body'), 'second')
  assert.equal(s.read('private'), 'still hidden')
  room.close()
})
