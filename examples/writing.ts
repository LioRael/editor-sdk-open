// Replace the deterministic callback with the host's model adapter.
import { session } from 'editor-sdk'
import { connect } from 'editor-sdk/agent'
import { graphIntent } from 'editor-sdk/intent'

const s = session({
  'sample.card.headline': { source: 'poster', value: 'Forest' },
  'sample.card.body': { source: 'poster', value: 'Nature walk' },
  'event.card.title': { source: 'calendar', value: 'New event' },
  'event.card.body': { source: 'calendar', value: 'Draft' },
  'event.card.credit': { source: 'calendar', value: 'Archive', readonly: true },
})
const targets = ['event.card.title', 'event.card.body']
const h = connect(s, 'writer', s.discover(), { writable: targets })
s.commit([
  s.edit('sample.card.headline', 'Forest after dark'),
  s.edit('sample.card.body', 'Meet the owls at dusk.'),
])
const job = graphIntent(h, { examples: s.discover('sample.'), targets })
const requests: string[][] = []
const proposal = await job.composeText(
  {
    brief: 'Announce a rooftop piano concert.',
    fields: {
      title: { to: targets[0], include: ['piano'], maxChars: 40 },
      invitation: {
        to: targets[1],
        purpose: 'Invite guests to the rooftop',
        include: ['Sunday'],
        maxChars: 80,
      },
    },
    exclude: ['forest', 'owls'],
    repair: true,
    restrictNumbers: true,
  },
  async ({ keys, attempt }) => {
    requests.push([...keys])
    return JSON.stringify(
      attempt === 1
        ? { title: 'Piano above the city', invitation: 'Join us tonight.' }
        : { invitation: 'Meet us on the rooftop this Sunday.' },
    )
  },
)
const preview = h.review(proposal.key)
// A real host presents this preview for a decision.
if (s.read(targets[0]) !== 'New event' || preview.length !== 2 || requests[1].join() !== 'invitation')
  throw Error('Invalid preview')
h.accept(proposal.key)
if (
  s.read('event.card.credit') !== 'Archive' ||
  s.read(targets[1]) !== 'Meet us on the rooftop this Sunday.'
)
  throw Error('Invalid edit')
s.undo()
if (s.read(targets[1]) !== 'Draft') throw Error('Expected atomic undo')
console.log(JSON.stringify({ requests, preview, restored: s.read(targets[1]) }))
