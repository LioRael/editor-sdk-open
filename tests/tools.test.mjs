import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { action, session, view } from 'editor-sdk'
import { connect } from 'editor-sdk/agent'
import { actionTools } from 'editor-sdk/tools'
import { serve } from '../examples/mcp.mjs'
import { notices } from '../examples/relocate.ts'

const input = { gate: 'Lake Gate', time: '19:15' }
const setup = () => notices('Pine Gate 18:30\n\nPrivate byline', 'Pine Gate 18:00')
test('MCP scoped discovery, host approval and decision verification', async () => {
  const { host, editor } = setup()
  const [a, b] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'test', version: '1' })
  const keys = []
  const server = await serve(host.tools, (key) => keys.push(key), b)
  try {
    await client.connect(a)
    assert.deepEqual(
      (await client.listTools()).tools.map((x) => x.name),
      ['editor_actions', 'editor_propose', 'editor_result'],
    )
    const call = async (name, args = {}) => {
      const r = await client.callTool({ name, arguments: args })
      assert(!r.isError, r.content[0].text)
      return JSON.parse(r.content[0].text)
    }
    const info = await call('editor_actions')
    assert.doesNotMatch(JSON.stringify(info), /Private|guests\.gate/)
    const { ref, name } = info.actions[0]
    assert.equal(name, 'relocate')
    const proposal = await call('editor_propose', { ref, input })
    assert.deepEqual(keys, [proposal.key])
    assert.equal(proposal.status, 'pending')
    assert.equal(editor.read('crew.gate'), 'Pine Gate')
    for (const [tool, args] of [
      ['editor_propose', { ref, input }],
      ['accept', { key: proposal.key }],
      ['editor_actions', { extra: true }],
    ]) {
      assert((await client.callTool({ name: tool, arguments: args })).isError)
    }
    host.accept(proposal.key)
    const result = () => call('editor_result', { key: proposal.key })
    const accepted = await result()
    assert.equal(accepted.status, 'accepted')
    assert.equal(accepted.verification.length, 3)
    assert(accepted.verification.every((v) => v.unchanged))
    editor.undo()
    assert((await result()).verification.every((v) => !v.unchanged))
    host.revoke()
    assert((await client.callTool({ name: 'editor_actions', arguments: {} })).isError)
  } finally {
    await client.close()
    await server.close()
  }
})
test('refs pin contract, targets and mandatory context and cannot cross connections', () => {
  const s = session({ title: { source: 'a', value: 'A' }, body: { source: 'b', value: 'B' } })
  const rename = action(
    {
      name: 'rename',
      description: 'Rename',
      parameters: { title: { value: 'Example' } },
      targets: ['title'],
    },
    (p) => p,
  )
  const summary = view(
    { name: 'excerpt', description: 'Excerpt', targets: ['body'], mediaType: 'text/plain' },
    (read) => read('body'),
  )
  const contract = { writable: [], actions: [rename], views: [summary], requiredView: 'excerpt' }
  const h = connect(s, 'a', ['title', 'body'], contract)
  const api = actionTools(h.tools)
  function inspect() {
    const { actions, context } = api.discover()
    assert.equal(context.content, s.read('body'))
    return actions[0].ref
  }
  const submit = (ref) => api.propose(ref, { title: 'Z' })
  let ref = inspect()
  assert.throws(() => actionTools(h.tools).propose(ref, {}), /Refresh/)
  s.commit([s.edit('body', 'C')])
  assert.throws(() => submit(ref), /View conflict/)
  ref = inspect()
  s.commit([s.edit('title', 'B')])
  s.undo()
  assert.throws(() => submit(ref), /Conflict/)
  ref = inspect()
  h.setContract(contract)
  assert.throws(() => submit(ref), /Conflict/)
  const { key } = submit(inspect())
  h.reject(key)
  assert.equal(api.result(key).status, 'rejected')
  ref = inspect()
  h.setScope(['body'])
  assert.throws(() => submit(ref), /denied/)
  assert.deepEqual(api.discover().actions, [])
  assert.equal(api.discover().context, undefined)
  h.pause()
  assert.throws(() => api.discover(), /denied/)
})
test('discovery is paged, refs are bounded and tool inputs are checked locally', () => {
  const s = session({ x: { source: 'file', value: 0 } })
  const actions = Array.from({ length: 21 }, (_, i) =>
    action(
      { name: 'edit' + i, description: 'Increment', parameters: {}, targets: ['x'] },
      (_, read) => ({ x: read('x') + 1 }),
    ),
  )
  const api = actionTools(connect(s, 'client', ['x'], { actions }).tools)
  const page = api.discover()
  assert.equal(page.next, 20)
  assert.equal(api.discover(page.next).actions[0].name, 'edit20')
  for (let i = 0; i < 3; i++) api.discover()
  assert.throws(() => api.propose(page.actions[0].ref, {}), /Refresh/)
  for (const args of [{ offset: -1 }, { offset: 1.5 }, null, [], { offset: '1' }])
    assert.throws(() => api.call('editor_actions', args))
  assert.throws(() => api.call('editor_result', { key: 0 }))
  assert.throws(() => api.propose(api.discover().actions[0].ref, { x: {} }))
})

test('the host can return the next scoped operation with approval and retain the key on notification failure', async () => {
  const { host, editor } = setup()
  const [a, b] = InMemoryTransport.createLinkedPair()
  const client = new Client({ name: 'test', version: '1' })
  const server = await serve(
    host.tools,
    (key) => {
      if (key !== 1) throw Error('private notification failure')
      host.accept(key)
      return { discover: true }
    },
    b,
  )
  try {
    await client.connect(a)
    const call = async (name, args) =>
      JSON.parse((await client.callTool({ name, arguments: args })).content[0].text)
    const {
      actions: [{ ref }],
    } = await call('editor_actions', {})
    const accepted = await call('editor_propose', { ref, input })
    assert.equal(accepted.status, 'accepted')
    const second = await call('editor_propose', {
      ref: accepted.next.actions[0].ref,
      input: { gate: 'Pine Gate', time: '18:30' },
    })
    assert.doesNotMatch(JSON.stringify(second), /private/)
    assert.equal((await call('editor_result', { key: second.key })).status, 'pending')
    assert.equal(editor.read('crew.gate'), 'Lake Gate')
    host.reject(second.key)
  } finally {
    await client.close()
    await server.close()
  }
})
