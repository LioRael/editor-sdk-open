// Two venues on the same public program, with independent proposal decisions.
import { session } from 'editor-sdk'
import { connect } from 'editor-sdk/agent'
import { composeTextBatch, graphIntent, type TextBrief } from 'editor-sdk/intent'

function venue(name: string, brief: string) {
  const s = session({
    'sample.card.title': { value: 'Festival schedule', source: 'program' },
    'sample.card.note': { value: 'Open all day', source: 'program' },
    'event.card.title': { value: 'Draft', source: name },
    'event.card.note': { value: 'Pending', source: name },
  })
  const targets = s.discover('event.')
  const host = connect(s, 'writer', s.discover(), { writable: targets })
  s.commit([
    s.edit('sample.card.title', 'Are you visiting the garden?'),
    s.edit('sample.card.note', 'Members enter early.\nOther visitors queue.'),
  ])
  const job = graphIntent(host, { examples: s.discover('sample.'), targets })
  const spec: TextBrief = {
    brief,
    audience: 'festival visitors',
    preserveForm: true,
    repair: true,
    fields: {
      title: { to: 'event.card.title', purpose: 'Ask about the venue', include: [name] },
      note: {
        to: 'event.card.note',
        purpose: 'Distinguish admission rules',
        anyOf: ['ticket', 'tickets'],
        avoid: ['guaranteed'],
        checks:
          name === 'Tent'
            ? [
                {
                  test: (text) => /only if space permits/i.test(text),
                  hint: 'Say others enter only if space permits',
                },
              ]
            : [],
      },
    },
  }
  return { s, host, job, spec }
}
const hall = venue('Hall', 'A ticket reserves a seat. Walk-ins join the waiting list.')
const tent = venue('Tent', 'Ticket holders enter first. Others enter only if space permits.')
const calls: string[][] = []
const [first, second] = await composeTextBatch([hall, tent], async ({ keys, attempt, prompt }) => {
  if (prompt.includes('Say others enter') !== (attempt === 2))
    throw Error('Expected targeted repair guidance')
  calls.push([...keys])
  if (attempt === 1)
    return JSON.stringify({
      b0: {
        title: 'Are you visiting the Hall?',
        note: 'Your ticket reserves a seat.\nWalk-ins join the waiting list.',
      },
      b1: {
        title: 'Are you heading to the Tent?',
        note: 'Tickets get priority.\nOthers can enter too.',
      },
    })
  return JSON.stringify({
    b1: { note: 'Ticket holders enter first.\nOthers enter only if space permits.' },
  })
})
if (first.status === 'rejected') throw first.reason
if (second.status === 'rejected') throw second.reason
// A real host asks each venue for its own decision.
if (hall.host.review(first.value.key).length !== 2 || tent.host.review(second.value.key).length !== 2)
  throw Error('Missing preview')
hall.host.accept(first.value.key)
tent.host.reject(second.value.key)
const accepted = hall.s.read('event.card.title')
const declined = tent.s.read('event.card.title')
if (
  calls.length !== 2 ||
  calls[1].join() !== 'b1' ||
  declined !== 'Draft' ||
  accepted !== 'Are you visiting the Hall?'
)
  throw Error('Unexpected decision')
console.log(JSON.stringify({ calls, accepted, declined }))
