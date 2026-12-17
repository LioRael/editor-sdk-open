import { session } from 'editor-sdk'
import { collaborate } from 'editor-sdk/collaboration'
import { graphIntent, preferences, type IntentModel } from 'editor-sdk/intent'

const author = preferences()
const examples = [
  { id: 'page', role: 'cover', links: [{ relation: 'title', to: 'heading' }] },
  {
    id: 'heading',
    role: 'title',
    fields: { size: 'font', label: 'name' },
    links: [{ relation: 'owner', to: 'page' }],
  },
]
const targets = [
  {
    id: 'banner',
    role: 'title',
    fields: { size: 'px', label: 'caption' },
    links: [{ relation: 'owner', to: 'card' }],
  },
  { id: 'card', role: 'cover', links: [{ relation: 'title', to: 'banner' }] },
]
const trace = []
for (const px of [12, 14, 16]) {
  const s = session({
    font: { source: 'doc', value: 20, unit: 'px' },
    px: { source: 'card', value: px, unit: 'px' },
    name: { source: 'doc', value: 'Winter' },
    caption: { source: 'card', value: 'Summer' },
    notes: { source: 'private', value: 'unshared' },
  })
  const room = collaborate(s)
  const host = await room.agent('Designer', ['font', 'px', 'name', 'caption'], {
    writable: ['px', 'caption'],
  })
  s.commit([s.edit('font', 30), s.edit('name', 'Winter light'), s.edit('notes', 'private')])
  const graph = graphIntent(host, { examples, targets, preferences: author })
  const preference = graph.decisions.find((d) => d.to === 'px')?.preference
  if (px === 16 && preference?.mode !== 'ratio') throw Error('Preference was not learned')
  // A deterministic replay exercises the adapter offline. A real adapter can call any provider.
  const replay: IntentModel = async (request) => {
    if (JSON.stringify(request).includes('unshared') || request.changes.length !== 2)
      throw Error('Scope leak')
    return JSON.stringify({
      edits: [{ from: 'name', to: 'caption', value: 'Summer glow', reason: 'Echo the light motif' }],
    })
  }
  const novel = await graph.reason(replay, 'Keep the season of the destination')
  const preview = host.review(novel.key)
  host.reject(novel.key)
  const proposal = graph.propose([{ to: 'px', mode: 'ratio' }])
  const evidence = host.demonstration(proposal.key)?.graph
  host.accept(proposal.key)
  if (s.read('px') !== px * 1.5 || s.read('caption') !== 'Summer') throw Error('Review failed')
  trace.push({ preference, preview, evidence, proof: host.tools.verifyDecision(proposal.key) })
  room.close()
}
console.log(JSON.stringify({ trace, profile: author.snapshot() }))
