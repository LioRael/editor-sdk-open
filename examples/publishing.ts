import { EditorState } from 'prosemirror-state'
import { Schema } from 'prosemirror-model'
import { action } from 'editor-sdk'
import { connect } from 'editor-sdk/agent'
import { engine, federate, sourceText, keyedMap } from 'editor-sdk/engines'

const schema = new Schema({
  nodes: {
    doc: { content: 'heading paragraph' },
    heading: { content: 'text*' },
    paragraph: { content: 'text*' },
    text: {},
  },
  marks: { strong: {} },
})
const docState = schema.node('doc', null, [
  schema.node('heading', null, schema.text('Spring')),
  schema.node('paragraph', null, [
    schema.text('A '),
    schema.text('short', [schema.mark('strong')]),
    schema.text(' note.'),
  ]),
])
const article = engine(
  EditorState.create({ doc: docState }),
  {
    title: {
      source: 'brief.md',
      read: (state) => state.doc.child(0).textContent,
      track: (state) => state.doc.child(0),
    },
    body: {
      source: 'brief.md',
      read: (state) => state.doc.child(1).textContent,
      track: (state) => state.doc.child(1),
    },
  },
  (state, changes) => {
    const transaction = state.tr
    for (const change of changes) {
      const block = change.id === 'title' ? 0 : 1
      const from = block === 0 ? 1 : transaction.doc.child(0).nodeSize + 1
      transaction.insertText(
        String(change.value),
        from,
        from + transaction.doc.child(block).content.size,
      )
    }
    return state.apply(transaction)
  },
)

const outline = keyedMap(
  'outline',
  new Map([
    ['heading', 'Spring'],
    ['section', 'News'],
  ]),
)

const original = '<!-- Spring stays here -->\r\n<title>Spring</title>\r\n'
const start = original.lastIndexOf('Spring')
const html = sourceText('page.html', original, { title: [start, start + 6] })
const editor = federate({ article, outline, html })
const rename = action(
  {
    name: 'rename',
    description: 'Change the heading, outline and HTML title together.',
    targets: ['article.title', 'outline.heading', 'outline.section', 'html.title'],
    parameters: {
      title: { value: 'Spring', valid: (v) => typeof v === 'string' && /^[\p{L}0-9 ]{1,60}$/u.test(v) },
    },
  },
  ({ title }, read) => ({
    'article.title': title,
    'outline.heading': title,
    'html.title': read('outline.section') + ' — ' + title,
  }),
)
const host = connect(editor, 'copy-editor', rename.targets, { writable: [], actions: [rename] })
const { tools } = host
const contract = tools.inspectAction('rename')
const { key } = tools.proposeAction('rename', { title: 'Summer' }, contract.targets)

// An unrelated native transaction arrives while review is open.
const base = editor.snapshot('article')
const local = base.state.apply(
  base.state.tr.insertText('Updated: ', base.state.doc.child(0).nodeSize + 1),
)
editor.adopt(base, local)
const changes = host.review(key)
if (changes.length !== 3 || editor.snapshot('html').state.text !== original)
  throw Error('Preview mutated source')
host.accept(key)
const doc = editor.snapshot('article').state.doc
const text = editor.snapshot('html').state.text
if (
  doc.child(0).textContent !== 'Summer' ||
  doc.child(1).textContent !== 'Updated: A short note.' ||
  !doc.child(1).child(1).marks.length
)
  throw Error('Native edit or marks lost')
if (
  editor.snapshot('outline').state.get('heading') !== 'Summer' ||
  text !== original.replace('>Spring<', '>News — Summer<')
)
  throw Error('Inconsistent projections')
editor.undo()
if (editor.snapshot('article').state !== local || editor.snapshot('html').state.text !== original)
  throw Error('Undo lost the native state')
editor.redo()
if (editor.snapshot('article').state.doc !== doc) throw Error('Redo changed the document')
rename.commit(editor, { title: 'Autumn' })
if (!editor.snapshot('html').state.text.includes('News — Autumn')) throw Error('Human action failed')
// A formatting-only edit must invalidate a pending rename even though its text is unchanged.
const watched = tools.inspectAction('rename').targets
const pending = tools.proposeAction('rename', { title: 'Winter' }, watched)
const beforeFormat = editor.snapshot('article')
const formatted = beforeFormat.state.apply(beforeFormat.state.tr.addMark(1, 7, schema.mark('strong')))
const receipt = editor.adopt(beforeFormat, formatted)
if (!receipt?.changes[0]?.nativeOnly || editor.read('article.title') !== 'Autumn')
  throw Error('Formatting did not reach history')
const delta = tools.observe(watched)
if (delta.changed.length !== 1 || delta.changed[0].id !== 'article.title' || delta.changed[0].direct)
  throw Error('Expected only the title to require review')
let conflict = false
try {
  host.accept(pending.key)
} catch (error) {
  if (!(error instanceof Error) || !error.message.includes('Conflict: article.title')) throw error
  conflict = true
}
if (!conflict || !editor.snapshot('article').state.doc.child(0).firstChild?.marks.length)
  throw Error('Pending proposal overwrote formatting')
host.reject(pending.key)
editor.undo()
if (editor.snapshot('article').state !== beforeFormat.state) throw Error('Formatting undo failed')
editor.redo()
if (editor.snapshot('article').state !== formatted) throw Error('Formatting redo failed')
console.log(
  JSON.stringify({
    decision: tools.decision(key),
    formatting: { conflict, delta, change: receipt.changes[0], decision: tools.decision(pending.key) },
    title: doc.child(0).textContent,
    body: doc.child(1).textContent,
    source: text,
    human: editor.read('article.title'),
  }),
)
