import { demonstrate, view, type Transfer } from 'editor-sdk'
import { collaborate } from 'editor-sdk/collaboration'
import { federate, keyedMap } from 'editor-sdk/engines'

// Keep each slide's native property map. Expose only the requested properties.
function slide(size: number, inset: number, ink: string) {
  return keyedMap(
    'deck',
    new Map<string, number | string>([
      ['size', size],
      ['inset', inset],
      ['ink', ink],
    ]),
  )
}
const editor = federate(
  {
    cover: slide(20, 10, 'black'),
    intro: slide(16, 20, 'blue'),
    end: slide(24, 4, 'grey'),
  },
  (read, changed) => {
    for (const id of changed)
      if (id.endsWith('.size') && Number(read(id)) > 72) throw Error('Oversized heading')
  },
)
const room = collaborate(editor)
const scope = editor.discover()
const designer = room.human('Designer', scope)
const helper = await room.agent('Layout', scope, {
  writable: ['intro.size', 'intro.inset', 'intro.ink'],
})
const { tools } = helper
designer.tools.commit([
  editor.edit('cover.size', 30),
  editor.edit('cover.inset', 14),
  editor.edit('cover.ink', 'navy'),
])
const rules = [
  { from: 'cover.size', mode: 'ratio' },
  { from: 'cover.inset', mode: 'delta' },
  { from: 'cover.ink', mode: 'copy' },
] as const
function mappings(slide: string): Transfer[] {
  return rules.map((rule) => ({ ...rule, to: rule.from.replace('cover.', slide + '.') }))
}

// Capture the host-approved group now. Later edits to other slides do not erase it.
const matchEnd = demonstrate(editor, {
  name: 'match-end',
  description: 'Apply the cover treatment to the closing slide',
  mappings: mappings('end'),
})

// A remote client sends only field IDs, transformation choices and observed versions.
const sample = tools.demonstration()
const proposal = tools.proposeRepeat(
  sample[0].current.version,
  mappings('intro').map((m) => ({ ...m, version: tools.inspect(m.to).version })),
)
const review = helper.review(proposal.key)
helper.accept(proposal.key, ['intro.size', 'intro.inset'])
if (
  editor.read('intro.ink') !== 'blue' ||
  editor.read('intro.size') !== 24 ||
  editor.read('intro.inset') !== 24
)
  throw Error('Partial review failed')

// Replace the temporary write grant with one named operation and required evidence.
const comparison = view(
  {
    name: 'comparison',
    description: 'Compare cover and closing title sizes',
    targets: ['cover.size', 'end.size'],
    mediaType: 'application/json',
  },
  (read) => ({ cover: read('cover.size'), end: read('end.size') }),
)
helper.setContract({ actions: [matchEnd], views: [comparison], requiredView: comparison.name })
const [name] = tools.actions(0, 'end.size')
const spec = tools.inspectAction(name)
const basis = tools.readView(spec.requiredView!)
if (tools.inspect('intro.size').direct) throw Error('Previous permissions retained')
const next = tools.proposeAction(name, {}, spec.targets, basis)
const evidence = helper.demonstration(next.key)
const group = helper.review(next.key)
if (JSON.stringify(group) !== JSON.stringify(matchEnd.preview(editor))) throw Error('Preview mismatch')
helper.accept(next.key)
const proof = tools.verifyDecision(next.key)
const result = Object.fromEntries(editor.snapshot('end').state)
if (
  result.size !== 36 ||
  result.inset !== 8 ||
  result.ink !== 'navy' ||
  !proof.every((p) => p.unchanged)
)
  throw Error('Repeat failed')
editor.undo()
if (editor.read('end.size') !== 24 || editor.read('intro.size') !== 24)
  throw Error('Incorrect undo boundary')
editor.redo()
helper.setContract({})
if (tools.actions().length || tools.views().length) throw Error('Contract removal failed')
console.log(
  JSON.stringify({
    sample,
    review,
    partial: tools.decision(proposal.key),
    basis,
    evidence,
    group,
    result,
    proof,
  }),
)
room.close()
