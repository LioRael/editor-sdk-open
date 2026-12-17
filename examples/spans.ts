import { inferSpans } from 'editor-sdk'
import { connect } from 'editor-sdk/agent'
import { engine, federate } from 'editor-sdk/engines'

// Millisecond endpoints, a nested seconds object and a native Map.
const ranges = [
  [20000, 21000],
  [50000, 52000],
  [100000, 104000],
]
const bindings = Object.fromEntries(
  ranges.flatMap((_, i) =>
    [0, 1].map((j) => [
      i + '.' + j,
      {
        source: 'ranges',
        role: j ? 'end' : 'start',
        unit: 'ms',
        read: (rows: number[][]) => rows[i][j],
      },
    ]),
  ),
)
const editor = federate({
  ranges: engine(ranges, bindings, (state, changes) => {
    const next = state.map((row) => row.slice())
    for (const c of changes) {
      const [i, j] = c.id.split('.').map(Number)
      next[i][j] = Number(c.value)
    }
    return next
  }),
  cue: engine(
    { timing: { offset: 40, duration: 3 }, label: 'Keep' },
    {
      offset: { source: 'cue', role: 'start', unit: 's', read: (s) => s.timing.offset },
      duration: { source: 'cue', role: 'length', unit: 's', read: (s) => s.timing.duration },
    },
    (s, changes) => ({
      ...s,
      timing: { ...s.timing, ...Object.fromEntries(changes.map((c) => [c.id, c.value])) },
    }),
  ),
  window: engine(
    new Map([
      ['center', 10],
      ['width', 1.5],
    ]),
    {
      center: { source: 'window', unit: 's', read: (m) => m.get('center')! },
      width: { source: 'window', role: 'length', unit: 's', read: (m) => m.get('width')! },
    },
    (m, changes) => {
      const next = new Map(m)
      for (const c of changes) next.set(c.id, Number(c.value))
      return next
    },
  ),
})
editor.adopt(editor.snapshot('ranges'), [
  [19500, 21500],
  [47000, 55000],
  [86000, 118000],
])
const inferred = inferSpans(editor, {
  name: 'retime',
  description: 'Reapply the demonstrated timing change',
  examples: editor.discover('ranges.'),
  targets: [...editor.discover('cue.'), ...editor.discover('window.')],
})
if (inferred.reason !== 'matched') throw Error(inferred.reason)
const host = connect(editor, 'Review', editor.discover(), { writable: [] })
host.setContract({ actions: [inferred.action] })
const { tools } = host
const spec = tools.inspectAction('retime')
const request = tools.proposeAction(spec.name, {}, spec.targets)
const review = host.review(request.key)
if (editor.snapshot('cue').state.timing.duration !== 3) throw Error('Premature write')
host.accept(request.key)
const cue = editor.snapshot('cue').state
const window = Object.fromEntries(editor.snapshot('window').state)
if (
  cue.timing.offset !== 32.5 ||
  cue.timing.duration !== 18 ||
  cue.label !== 'Keep' ||
  window.width !== 4.5 ||
  window.center !== 10
)
  throw Error('Wrong projection')
const proof = tools.verifyDecision(request.key)
if (proof.length !== 3 || proof.some((x) => !x.unchanged)) throw Error('Unverified batch')
editor.undo()
if (
  editor.snapshot('cue').state.timing.duration !== 3 ||
  editor.snapshot('window').state.get('width') !== 1.5
)
  throw Error('Undo failed')
editor.redo()
if (editor.snapshot('cue').state !== cue || editor.snapshot('window').state.get('width') !== 4.5)
  throw Error('Redo failed')
console.log(JSON.stringify({ demonstration: spec.demonstration, review, cue, window, proof }))
