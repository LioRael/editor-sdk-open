// Two deterministic processes communicate only through their assigned IPC channel.
import assert from 'node:assert/strict'
import { fork } from 'node:child_process'
import { once } from 'node:events'

if (process.send) {
  const call = async (method, ...args) => {
    const reply = once(process, 'message')
    process.send({ method, args })
    const [result] = await reply
    if (result.error) throw Error(result.error)
    return result.value
  }
  const role = process.argv[2]
  if (role === 'author') {
    await call('select', ['title', 'notes'], 1)
    const current = await call('inspect', 'title')
    await call('commit', [{ id: 'title', value: 'Summer', version: current.version }])
    process.send({ done: true })
    await once(process, 'message')
    const summary = await call('inspect', 'summary')
    await call('commit', [{ id: 'summary', value: 'Human draft', version: summary.version }])
    process.send({ done: true })
  } else {
    const peers = await call('peers')
    const demo = await call('demonstration')
    assert.deepEqual(peers[0].selection, ['title'])
    assert.equal(demo[0].before, 'Spring')
    await assert.rejects(call('inspect', 'notes'), /Access denied/)
    await call('select', ['summary'], 1)
    const propose = async () => {
      const { version } = await call('inspect', 'summary')
      return call('propose', [{ id: 'summary', value: demo[0].value + ' flowers', version }])
    }
    const stale = await propose()
    process.send({ done: true, peers, key: stale.key })
    await once(process, 'message')
    const fresh = await propose()
    process.send({ done: true, key: fresh.key })
    await once(process, 'message')
    const decision = await call('decision', fresh.key)
    process.send({ done: true, decision })
  }
  process.disconnect()
} else {
  const { sharedArticle } = await import('./shared.js')
  const { room, editor, author, assistant } = await sharedArticle()
  const children = []
  function start(role, tools, allowed) {
    const child = fork(new URL(import.meta.url), [role], { silent: false })
    children.push(child)
    let step = Promise.withResolvers()
    child.on('exit', (code) => {
      if (code !== 0) step.reject(Error('Client exited: ' + code))
    })
    child.on('message', (msg) => {
      if (msg.done) {
        step.resolve(msg)
        return
      }
      try {
        if (!allowed.includes(msg.method)) throw Error('Access denied')
        child.send({ value: tools[msg.method](...msg.args) })
      } catch (e) {
        child.send({ error: e.message })
      }
    })
    return {
      ready: step.promise,
      next() {
        step = Promise.withResolvers()
        child.send('continue')
        return step.promise
      },
    }
  }
  try {
    const writer = start('author', author.tools, ['select', 'inspect', 'commit'])
    await writer.ready
    const agent = start('agent', assistant.tools, [
      'peers',
      'select',
      'inspect',
      'demonstration',
      'propose',
      'decision',
    ])
    const first = await agent.ready
    const visible = author.tools.peers()
    assert.deepEqual(visible[0].selection, ['summary'])
    await writer.next()
    assert.throws(() => assistant.accept(first.key), /Conflict/)
    assert.equal(editor.read('summary'), 'Human draft')
    assistant.reject(first.key)
    const fresh = await agent.next()
    const changes = assistant.review(fresh.key)
    assert.equal(changes[0].before, 'Human draft')
    assistant.accept(fresh.key)
    const { decision } = await agent.next()
    assert.equal(decision.status, 'accepted')
    assert.equal(editor.read('summary'), 'Summer flowers')
    assert.equal(editor.read('notes'), 'Unpublished')
    const replacement = await room.agent('Copy editor', ['title'])
    assert.throws(() => assistant.tools.peers(), /Disconnected/)
    assert.deepEqual(replacement.tools.discover(), ['title'])
    console.log(
      JSON.stringify({
        clients: children.length,
        authorView: visible,
        agentView: first.peers,
        staleRejected: true,
        changes,
        decision,
        reconnectedScope: replacement.tools.discover(),
      }),
    )
  } finally {
    room.close()
    for (const child of children) if (child.connected) child.kill()
  }
}
