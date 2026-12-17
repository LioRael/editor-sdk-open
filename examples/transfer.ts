import { session } from 'editor-sdk'
import { connect } from 'editor-sdk/agent'
import { graphIntent, preferences, bindObjects } from 'editor-sdk/intent'

function open(task: string, profile: ReturnType<typeof preferences>, start: number) {
  const editor = session({
    'guide.heading.fontSize': { source: 'guide', unit: 'px', value: 20 },
    'guide.heading.colour': { source: 'guide', value: 'black' },
    'card.title.text_size': { source: 'catalog', unit: 'px', value: start },
    'card.title.color': { source: 'catalog', value: 'grey' },
  })
  const examples = editor.discover('guide.')
  const targets = editor.discover('card.')
  const host = connect(editor, 'designer', editor.discover(), { writable: targets })
  editor.commit([editor.edit(examples[0], 30), editor.edit(examples[1], 'navy')])
  const job = graphIntent(host, { examples, targets, task, preferences: profile })
  return { editor, host, job, targets }
}
const author = preferences()
for (const task of ['cover', 'poster']) {
  const { host, job, targets } = open(task, author, 12)
  const request = job.propose([{ to: targets[0], mode: 'ratio' }])
  host.accept(request.key)
}
const stored = JSON.stringify(author.snapshot())
const { editor, host, job, targets } = open('catalog', preferences(JSON.parse(stored)), 16)
const preference = job.decisions[0].preference
if (preference?.scope !== 'transfer' || preference.tasks !== 2) throw Error('Missing transfer')
const request = await job.compose(
  targets.map((to) => ({ to, usePreference: true })),
  async ({ field, example }) => {
    if (field.id !== targets[1]) throw Error('Unexpected generation')
    return { value: example.value, reason: 'Keep demonstrated ink' }
  },
)
const preview = host.review(request.key)
host.accept(request.key)
if (editor.read(targets[0]) !== 24 || editor.read(targets[1]) !== 'navy')
  throw Error('Invalid composition')
const native = { id: 'card.title', kind: 'headline', text_size: 24, color: 'navy' }
const parent = { id: 'panel', type: 'container', children: [native] }
const projection = bindObjects(host, [parent, native], targets)
if (projection[1].role !== 'title' || projection[0].links?.[0].to !== native.id)
  throw Error('Missing object link')
editor.undo()
if (editor.read(targets[0]) !== 16 || editor.read(targets[1]) !== 'grey') throw Error('Invalid undo')
console.log(JSON.stringify({ bindings: job.bindings, projection, preference, preview }))
