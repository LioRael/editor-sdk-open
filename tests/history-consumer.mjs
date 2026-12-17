// Run each phase in a fresh Node process against the same database.
import { DatabaseSync } from 'node:sqlite'
import assert from 'node:assert/strict'
import { openPage } from './history.js'
import { connect } from 'editor-sdk/agent'
const phase = process.argv[2]
const db = new DatabaseSync('page.db')
const html = '<!-- Spring -->\r\n<title>Spring</title>\r\n'
const css = '/* #123456 */\r\n:root { --ink: #123456; }\r\n'
if (phase === 'create') {
  db.exec(
    'CREATE TABLE page(id INTEGER PRIMARY KEY, html TEXT, css TEXT, history TEXT, version INTEGER)',
  )
  db.prepare('INSERT INTO page VALUES (1,?,?,NULL,0)').run(html, css)
}
const read = () => db.prepare('SELECT * FROM page WHERE id=1').get()
const loaded = read()
let token = loaded.version
const open = () =>
  openPage({ ...loaded, history: loaded.history ?? undefined }, (next) => {
    const result = db
      .prepare(
        'UPDATE page SET html=?,css=?,history=?,version=version+1 WHERE id=1 AND version=? AND html=? AND css=?',
      )
      .run(next.html, next.css, next.history, token, loaded.html, loaded.css)
    if (result.changes !== 1) throw Error('Concurrent write')
    token++
    Object.assign(loaded, next)
    return true
  })
if (phase === 'external') {
  assert.throws(open, /History conflict/)
  assert.equal(read().html, 'external')
} else {
  const editor = open()
  assert.equal(read().version, loaded.version)
  if (phase === 'create') {
    const host = connect(editor, 'designer', ['html.title', 'css.ink'])
    const p = host.tools.propose([editor.edit('html.title', '夏日'), editor.edit('css.ink', '#fedcba')])
    host.accept(p.key)
    editor.commit([editor.edit('html.title', 'Autumn')])
    editor.undo()
    assert.equal(read().version, 3)
  } else if (phase === 'undo') {
    assert.equal(editor.last.origin, 'agent/designer')
    assert.equal(editor.canRedo, true)
    editor.undo()
    assert.equal(read().html, html)
    assert.equal(read().css, css)
  } else if (phase === 'redo') {
    assert.equal(editor.canUndo, false)
    editor.redo()
    assert.equal(read().html, html.replace('>Spring<', '>夏日<'))
    assert.equal(read().css, css.replace('ink: #123456', 'ink: #fedcba'))
    editor.redo()
    assert.equal(read().html, html.replace('>Spring<', '>Autumn<'))
  } else if (phase === 'race') {
    const other = new DatabaseSync('page.db')
    other.exec("UPDATE page SET html='external',version=version+1")
    other.close()
    assert.throws(() => editor.undo(), /Concurrent write/)
    assert.equal(editor.snapshot('html').state.text, html.replace('>Spring<', '>Autumn<'))
    assert.equal(editor.canUndo, true)
    assert.equal(read().html, 'external')
  }
}
const { version, html: source, css: style, history } = read()
db.close()
console.log(JSON.stringify({ phase, version, source, style, cursor: JSON.parse(history).cursor }))
