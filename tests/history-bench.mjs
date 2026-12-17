import { performance } from 'node:perf_hooks'
import { writeFileSync } from 'node:fs'
import { sourceText } from 'editor-sdk/engines'
import { artifact, openHistory } from 'editor-sdk/history'
import assert from 'node:assert/strict'

const source = 'a'.repeat(50000) + 'X' + 'b'.repeat(49999)
let current = source,
  history
function open() {
  return openHistory(
    {
      doc: artifact(
        current,
        (text) => sourceText('note', text, { letter: [50000, 50001] }),
        (s) => s.text,
      ),
    },
    {
      key: 'note/1',
      history,
      save(batch) {
        current = batch.after.doc
        history = batch.history
        return true
      },
    },
  )
}
const s = open()
const snapshots = [source]
const start = performance.now()
for (let i = 0; i < 100; i++) {
  s.commit([s.edit('doc.letter', String(i % 10))])
  snapshots.push(current)
}
const commitMs = performance.now() - start
const reopenStart = performance.now()
const restored = open()
const reopenMs = performance.now() - reopenStart
assert.equal(restored.snapshot('doc').state.text, current)
const report = {
  characters: source.length,
  edits: 100,
  historyBytes: Buffer.byteLength(history),
  fullSnapshotsBytes: Buffer.byteLength(JSON.stringify(snapshots)),
  commitMs,
  reopenMs,
}
for (let i = 99; i >= 0; i--) {
  restored.undo()
  assert.equal(restored.snapshot('doc').state.text, snapshots[i])
}
assert.equal(restored.canUndo, false)
writeFileSync('evidence/history-bench.json', JSON.stringify(report, null, 2))
console.log(report)
