import { session } from 'editor-sdk'
import { connect } from 'editor-sdk/agent'
import { preferences, graphIntent } from 'editor-sdk/intent'
import { credit, palette } from './strong-cases.mjs'
export const baselineHistory = [
  { task: 'newsletter', accepted: palette },
  { task: 'book', accepted: palette },
]
export const presets = { indigo: '#364599', coral: '#ef8060', gold: '#e5bd5c' }
export const initial = (c) => ({
  ...Object.fromEntries(Object.keys(c.fields).map((key) => [key, 'Draft'])),
  palette: 'grey',
  credit,
})
function open(c, profile, training = false) {
  const fields = {}
  for (const side of ['source', 'dest'])
    for (const [key, value] of Object.entries(initial(c))) {
      fields[side + '.card.' + key] = {
        value: side === 'source' ? (c.fields[key]?.before ?? value) : value,
        source: side,
        readonly: key === 'credit',
        choices: key === 'palette' ? ['grey', ...Object.values(presets)] : undefined,
      }
    }
  const s = session(fields)
  const keys = Object.keys(c.fields)
  const examples = s.discover('source.'),
    targets = s.discover('dest.')
  const host = connect(s, 'adapter', s.discover(), {
    writable: targets.filter((k) => !k.endsWith('.credit')),
  })
  s.commit([
    ...keys.map((k) => s.edit('source.card.' + k, c.fields[k].example)),
    s.edit('source.card.palette', training ? presets[palette] : presets.gold),
  ])
  const job = graphIntent(host, {
    examples,
    targets,
    preferences: profile,
    task: c.id,
    styles: { 'dest.card.palette': presets },
  })
  const read = () => {
    const out = Object.fromEntries(targets.map((id) => [id.split('.').at(-1), s.read(id)]))
    out.palette = Object.keys(presets).find((k) => presets[k] === out.palette) ?? out.palette
    return out
  }
  return { host, job, read }
}
const author = preferences()
for (const { task } of baselineHistory) {
  const { job, host } = open({ id: task, fields: {} }, author, true)
  host.accept(job.propose([{ to: 'dest.card.palette', mode: 'copy' }]).key)
}
const saved = author.snapshot()

export function writingJob(c, creative, options = {}) {
  const { host, job, read } = open(c, preferences(saved))
  const fields = Object.fromEntries(
    Object.entries(c.fields).map(([k, { example, before, ...rules }]) => [
      k,
      { to: 'dest.card.' + k, ...rules },
    ]),
  )
  const spec = {
    brief: c.brief,
    fields,
    exclude: c.exclude,
    repair: true,
    ...options,
    restrictNumbers: creative,
    preferences: ['dest.card.palette'],
  }
  const compose = (generate) => job.composeText(spec, generate)
  return { host, read, compose, job, spec }
}
