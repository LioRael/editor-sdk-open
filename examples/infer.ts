import { collaborate } from 'editor-sdk/collaboration'
import { federate, keyedMap } from 'editor-sdk/engines'

function heading(size: number, inset: number, ink: string) {
  return keyedMap(
    'deck',
    new Map<string, number | string>([
      ['size', size],
      ['inset', inset],
      ['ink', ink],
    ]),
  )
}
const deck = federate({
  cover: heading(20, 10, 'black'),
  intro: heading(16, 20, 'blue'),
  end: heading(24, 4, 'grey'),
})
const room = collaborate(deck)
const ids = deck.discover()
const targets = deck.discover('end.')
const human = room.human('Designer', ids)
const helper = await room.agent('Layout', ids, { writable: targets })
const { tools } = helper
tools.select(targets, 1)
human.tools.commit([
  deck.edit('cover.size', 30),
  deck.edit('intro.size', 24),
  deck.edit('cover.inset', 14),
  deck.edit('intro.inset', 24),
  deck.edit('cover.ink', 'navy'),
])

// The client supplies only the selection. No field pairs or modes are authored.
const report = tools.inferRepeat()
if (report.decisions.some((d) => d.reason !== 'matched')) throw Error('Review unresolved intent')
const request = tools.proposeRepeat(report.revision, report.mappings)
const review = helper.review(request.key)
const evidence = helper.demonstration(request.key)
if (deck.read('end.size') !== 24) throw Error('Premature write')
helper.accept(request.key)
const result = Object.fromEntries(deck.snapshot('end').state)
if (result.size !== 36 || result.inset !== 8 || result.ink !== 'navy') throw Error('Incorrect inference')
const proof = tools.verifyDecision(request.key)
if (proof.length !== 3 || proof.some((p) => !p.unchanged)) throw Error('Unverified decision')
deck.undo()
if (deck.read('end.size') !== 24 || deck.read('end.inset') !== 4 || deck.read('end.ink') !== 'grey')
  throw Error('Incorrect undo')
console.log(JSON.stringify({ report, evidence, review, result, proof }))
room.close()
