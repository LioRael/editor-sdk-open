import { Schema } from 'prosemirror-model'
import { EditorState } from 'prosemirror-state'
import { join } from 'node:path'
import { readFileSync, writeFileSync } from 'node:fs'
import { credit } from './strong-cases.mjs'
import { initial } from './writing-workspace.mjs'
const schema = new Schema({
  nodes: {
    doc: { content: 'part*', attrs: { palette: {}, credit: {} } },
    part: { content: 'text*', attrs: { name: {} } },
    text: {},
  },
})
export function nativeAdapter(arm, c, scratch) {
  const file = join(scratch, 'draft.json')
  const doc = initial(c)
  if (arm === 'A') {
    writeFileSync(file, JSON.stringify(doc))
    return {
      read: () => JSON.parse(readFileSync(file, 'utf8')),
      apply: (v) => writeFileSync(file, JSON.stringify(v)),
    }
  }
  const tree = (v) =>
    Object.keys(c.fields).map((name) => schema.nodes.part.create({ name }, schema.text(v[name])))
  let state = EditorState.create({
    schema,
    doc: schema.nodes.doc.create({ credit, palette: doc.palette }, tree(doc)),
  })
  return {
    read() {
      const v = { ...state.doc.attrs }
      state.doc.forEach((node) => {
        v[node.attrs.name] = node.textContent
      })
      return v
    },
    apply(v) {
      state = state.apply(
        state.tr.replaceWith(0, state.doc.content.size, tree(v)).setDocAttribute('palette', v.palette),
      )
    },
  }
}
