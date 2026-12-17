// Synthetic fixture only. Scripted decisions are not a default approval policy.
import { action, session, view } from 'editor-sdk'
import { assign, expose } from 'editor-sdk/agent'
import { serve } from '../examples/mcp.mjs'
import { writeFileSync, appendFileSync } from 'node:fs'
import { credit, names } from './authoring-score.mjs'
const root = process.argv[2]
const follow = process.argv.includes('--follow')
const path = (name) => root + '/' + name
const editor = session(Object.fromEntries(names.map((id) => [id, { source: id + '.md', value: '' }])))
const draft = assign(
  'draft',
  follow
    ? 'Write both complete Markdown pages. Use the next action in the result. Accepted verification is final.'
    : 'Write both complete Markdown pages. After acceptance discover actions again for the editorial update.',
  { guests: { value: '' }, crew: { value: '' } },
)
const move = action(
  {
    name: 'relocate',
    description:
      'Update both gates and guest meeting time. All other text including credits stays intact.',
    targets: names,
    parameters: {
      gate: { value: 'Pine Gate', choices: ['Pine Gate', 'Lake Gate'] },
      time: { value: '18:30', valid: (v) => /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(v) },
    },
  },
  ({ gate, time }, read) => ({
    guests: read('guests').replace('Pine Gate', gate).replace('18:30', time),
    crew: read('crew').replace('Pine Gate', gate),
  }),
)
const pages = () => Object.fromEntries(names.map((id) => [id, editor.read(id)]))
const update = view(
  { name: 'revision', description: 'Editorial update', targets: names, mediaType: 'application/json' },
  (read) => ({
    instruction:
      'Move both groups to Lake Gate. Guests now meet at 19:15. Crew still arrive at 18:00. Keep every other instruction, both headings and each final credit line unchanged.',
    guests: read('guests'),
    crew: read('crew'),
  }),
)
const host = expose(editor, 'writer', [draft])
let stage = 0
const log = (event) => appendFileSync(path('events.jsonl'), JSON.stringify(event) + '\n')
const tools = {
  ...host.tools,
  actions(offset) {
    log({ discover: stage })
    return host.tools.actions(offset)
  },
}
await serve(tools, (key) => {
  const changes = host.review(key)
  log({ key, stage, changes: changes.map((c) => c.id) })
  if (
    stage === 0 &&
    changes.length === 2 &&
    changes.every(
      (c) =>
        c.value.trim() &&
        c.value.split('Pine Gate').length === 2 &&
        c.value.split(c.id === 'guests' ? '18:30' : '18:00').length === 2,
    )
  ) {
    host.accept(key)
    writeFileSync(path('submitted.json'), JSON.stringify(pages()))
    editor.commit(names.map((id) => editor.edit(id, editor.read(id).trimEnd() + '\n\n' + credit)))
    host.setContract({ writable: [], actions: [move], views: [update], requiredView: 'revision' })
    stage++
  } else if (
    stage === 1 &&
    changes.length === 2 &&
    changes.every(
      (c) => c.value === c.before.replace('Pine Gate', 'Lake Gate').replace('18:30', '19:15'),
    )
  ) {
    host.accept(key)
    host.setContract({ writable: [], actions: [] })
    stage++
  } else {
    host.reject(key)
    return
  }
  for (const id of names) writeFileSync(path(id + '.md'), editor.read(id))
  log({ stage, status: host.tools.decision(key).status })
  return { discover: follow && stage === 1 }
})
