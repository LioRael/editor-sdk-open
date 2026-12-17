import test from 'node:test'
import assert from 'node:assert/strict'
import { artifact, openHistory } from 'editor-sdk/history'
import { engine, sourceText } from 'editor-sdk/engines'
import { connect } from 'editor-sdk/agent'

function text(value) {
  return artifact(
    value,
    (source) => sourceText('note', source, { text: [0, source.length] }),
    (state) => state.text,
  )
}
function store(limit = 3) {
  let docs = { a: 'A', b: 'B' },
    history,
    calls = 0
  const db = {
    fail: false,
    get calls() {
      return calls
    },
    get history() {
      return history
    },
    get docs() {
      return docs
    },
    open(data = history, current = docs) {
      return openHistory(
        { a: text(current.a), b: text(current.b) },
        {
          key: 'notes/v1',
          limit,
          history: data,
          save(batch) {
            calls++
            if (db.fail) return false
            assert.deepEqual(batch.before, docs)
            docs = batch.after
            history = batch.history
            return true
          },
        },
      )
    },
  }
  return db
}
test('restoring both stacks preserves transaction groups and origin without writes', () => {
  const db = store()
  const first = db.open()
  const h = connect(first, 'writer', ['a.text', 'b.text'])
  const p = h.tools.propose([first.edit('a.text', '一'), first.edit('b.text', '二')])
  h.accept(p.key)
  first.commit([first.edit('a.text', '三')])
  first.undo()
  const restored = db.open()
  assert.equal(db.calls, 3)
  assert.equal(restored.last.origin, 'agent/writer')
  assert.equal(restored.canRedo, true)
  restored.lock('b.text')
  assert.throws(() => restored.undo(), /Protected/)
  restored.lock('b.text', false)
  db.fail = true
  assert.throws(() => restored.redo(), /Storage rejected/)
  assert.equal(restored.canRedo, true)
  assert.equal(restored.read('a.text'), '一')
  db.fail = false
  restored.redo()
  assert.deepEqual(db.docs, { a: '三', b: '二' })
  restored.undo()
  restored.undo()
  assert.deepEqual(db.docs, { a: 'A', b: 'B' })
  const again = db.open()
  assert.equal(again.canUndo, false)
  again.redo()
  assert.deepEqual(db.docs, { a: '一', b: '二' })
  again.commit([again.edit('b.text', 'branch')])
  assert.equal(db.open().canRedo, false)
})
test('bounded history advances the baseline and refuses mismatches, damaged entries and schema changes', () => {
  const db = store(2)
  const s = db.open()
  for (const v of ['1', '2', '3', '4']) s.commit([s.edit('a.text', v)])
  assert.equal(JSON.parse(db.history).entries.length, 2)
  s.undo()
  s.undo()
  assert.equal(s.canUndo, false)
  assert.equal(s.read('a.text'), '2')
  const fresh = db.open()
  assert.equal(fresh.canUndo, false)
  assert.throws(() => fresh.rebind({ add: { x: { source: 'x', value: 1 } } }), /fixed/)
  assert.throws(() => db.open(db.history, { a: 'external', b: 'B' }), /History conflict/)
  const broken = JSON.parse(db.history)
  broken.entries[1].targets = ['b.text']
  assert.throws(() => db.open(JSON.stringify(broken)), /targets/)
  broken.cursor = -1
  assert.throws(() => db.open(JSON.stringify(broken)), /Invalid/)
  assert.throws(() => db.open('{'))
  assert.equal(db.calls, 6)
  fresh.redo()
  assert.equal(fresh.read('a.text'), '3')
})
test('native-only formatting survives reopening and duplicate or stale batches cannot partially apply', () => {
  let data = 'plain',
    history
  function open() {
    const doc = artifact(
      data,
      (source) =>
        engine(
          { title: 'A', bold: source === 'bold' },
          {
            title: { source: 'article', read: (s) => s.title, track: (s) => s.bold },
          },
          (s) => s,
        ),
      (s) => (s.bold ? 'bold' : 'plain'),
    )
    return openHistory(
      { doc },
      {
        key: 'article',
        history,
        save(batch) {
          history = batch.history
          data = batch.after.doc
          return true
        },
      },
    )
  }
  const first = open()
  const base = first.snapshot('doc')
  const next = { ...base.state, bold: true }
  assert.throws(
    () =>
      first.adoptAll([
        { base, next },
        { base, next },
      ]),
    /duplicate/,
  )
  assert.equal(first.revision, 0)
  first.adopt(base, next)
  const again = open()
  assert.equal(again.last.changes[0].nativeOnly, true)
  assert.equal(again.snapshot('doc').state.bold, true)
  again.undo()
  assert.equal(data, 'plain')
  open().redo()
  assert.equal(data, 'bold')
  const db = store()
  const s = db.open()
  const a = s.snapshot('a'),
    b = s.snapshot('b')
  s.commit([s.edit('b.text', 'updated')])
  assert.throws(
    () =>
      s.adoptAll([
        { base: a, next: { ...a.state, text: 'x' } },
        { base: b, next: b.state },
      ]),
    /Stale/,
  )
  assert.equal(s.read('a.text'), 'A')
  assert.equal(db.calls, 1)
})

test('UTF-16 patch boundaries and history rollover preserve every retained state', () => {
  const db = store(12)
  const states = [
    'A',
    '😀',
    '😁',
    '😁👋🏻',
    '🪶x',
    'a\r\n文',
    'a\r\n',
    'a',
    '',
    '報告',
    '報告2',
    '1報告2',
    '1報告',
    '🙃',
    'final',
  ]
  let editor = db.open()
  for (const value of states.slice(1)) {
    editor.commit([editor.edit('a.text', value)])
    editor = db.open()
    assert.equal(editor.read('a.text'), value)
  }
  for (const expected of states.slice(-13, -1).reverse()) {
    editor.undo()
    editor = db.open()
    assert.equal(editor.read('a.text'), expected)
  }
  assert.equal(editor.canUndo, false)
  const damaged = JSON.parse(db.history)
  damaged.entries[0].patches.a[0] = -1
  assert.throws(() => db.open(JSON.stringify(damaged)), /range/)
})

test('lossy native encoders are refused before storage or publication', () => {
  let writes = 0
  const doc = artifact(
    'A',
    (source) =>
      engine(
        { text: source, italic: false },
        {
          text: { source: 'test', read: (s) => s.text, track: (s) => s.italic },
        },
        (s, [change]) => ({ ...s, text: change.value, italic: true }),
      ),
    (s) => s.text,
  )
  const editor = openHistory(
    { doc },
    {
      key: 'lossy',
      save() {
        writes++
        return true
      },
    },
  )
  assert.throws(() => editor.commit([editor.edit('doc.text', 'B')]), /Lossy/)
  assert.equal(writes, 0)
  assert.equal(editor.revision, 0)
  assert.equal(editor.canUndo, false)
})
