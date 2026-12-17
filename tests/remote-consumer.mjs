// Copied to the isolated consumer alongside the compiled, packed example.
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { once } from 'node:events'
import { openNote } from './remote-note.js'

let body = 'Initial',
  revision = 0,
  fail = false
const etag = () => '"' + revision + '"'
const requests = []
const started = Promise.withResolvers()
const release = Promise.withResolvers()
const server = createServer(async (req, res) => {
  if (req.method === 'GET') {
    res.writeHead(200, { ETag: etag() }).end(body)
    return
  }
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const value = Buffer.concat(chunks).toString()
  const expected = req.headers['if-match']
  const request = { expected, value }
  requests.push(request)
  if (requests.length === 1) {
    started.resolve()
    await release.promise
  }
  if (fail) request.status = 503
  else if (expected !== etag()) request.status = 412
  else {
    body = value
    revision++
    request.status = 204
  }
  res.writeHead(request.status, { ETag: etag() }).end()
})
server.listen(0, '127.0.0.1')
await once(server, 'listening')
const url = 'http://127.0.0.1:' + server.address().port + '/note'
function set({ editor }, text) {
  editor.commit([editor.edit('body', text)])
}
try {
  const a = await openNote(url)
  const b = await openNote(url)
  set(a, 'First')
  await started.promise
  set(a, 'Second')
  set(a, '第三版')
  assert.equal(a.editor.read('body'), '第三版')
  assert.equal(requests.length, 1)
  assert.equal(body, 'Initial')
  release.resolve()
  await a.saves.flush()
  assert.equal(body, '第三版')
  assert.deepEqual(
    requests.map((r) => r.value),
    ['First', '第三版'],
  )
  set(b, 'Local draft')
  await assert.rejects(b.saves.flush(), /conflict/)
  assert.equal(b.saves.status().phase, 'conflict')
  assert.equal(body, '第三版')
  assert.equal(b.editor.read('body'), 'Local draft')
  const conflict = { remote: body, local: b.editor.read('body') }
  // Explicit host decision after inspecting both versions.
  const reviewed = await openNote(url)
  const combined = reviewed.editor.read('body') + ' / ' + b.editor.read('body')
  fail = true
  set(reviewed, combined)
  await assert.rejects(reviewed.saves.flush(), /503/)
  assert.equal(body, conflict.remote)
  fail = false
  await reviewed.saves.retry()
  const reopened = await openNote(url)
  assert.equal(reopened.editor.read('body'), '第三版 / Local draft')
  assert.deepEqual(
    requests.map((r) => r.status),
    [204, 204, 412, 503, 204],
  )
  assert.deepEqual(
    requests.map((r) => r.expected),
    ['"0"', '"1"', '"0"', '"2"', '"2"'],
  )
  b.saves.close({ discardPending: true })
  for (const note of [a, reviewed, reopened]) note.saves.close()
  console.log(JSON.stringify({ requests, conflict, reopened: body }))
} finally {
  release.resolve()
  server.close()
  server.closeAllConnections()
}
