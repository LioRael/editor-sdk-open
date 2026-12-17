import { action, view, type Value } from 'editor-sdk'
import { federate, keyedMap, sourceText } from 'editor-sdk/engines'
import { connect } from 'editor-sdk/agent'

// One native dataset and a Markdown report with one writable line.
const daily = new Map(
  Array.from({ length: 90 }, (_, i) => [String(i + 1), 10 + ((i * 7) % 43)] as const),
)
const original = '# Visits\r\n\r\n<!-- editorial note -->\r\n'
const editor = federate({
  visits: keyedMap('daily.csv', daily),
  report: sourceText('report.md', original, { title: [2, 8] }),
})
const targets = [...daily.keys()].map((day) => 'visits.' + day)
function values(read: (id: string) => Value) {
  return targets.map((id) => Number(read(id)))
}
const summary = view(
  {
    name: 'totals',
    mediaType: 'application/json',
    description: 'Total visits and peak day',
    targets,
  },
  (read) => {
    const counts = values(read)
    const peak = Math.max(...counts)
    return { total: counts.reduce((a, b) => a + b, 0), peak, day: counts.indexOf(peak) + 1 }
  },
)
const table = view(
  {
    name: 'table',
    mediaType: 'text/markdown',
    description: 'Daily visit counts',
    targets,
  },
  (read) =>
    [
      '| Day | Visits |',
      '| --- | --- |',
      ...values(read).map((n, i) => '| ' + (i + 1) + ' | ' + n + ' |'),
    ].join('\n'),
)
const chart = view(
  {
    name: 'trend',
    mediaType: 'image/svg+xml',
    description: 'Daily visits sparkline',
    targets,
  },
  (read) => {
    const counts = values(read)
    const max = Math.max(1, ...counts)
    const points = counts.map((n, i) => [i * 4 + 2, 62 - Math.round((n * 60) / max)].join(',')).join(' ')
    return (
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 360 64"><polyline stroke="#2357cf" stroke-width="2" fill="none" points="' +
      points +
      '"/></svg>'
    )
  },
)
const headline = action(
  {
    name: 'headline',
    description: 'Set report title',
    targets: ['report.title'],
    parameters: { title: { value: 'Visits', valid: (v) => /^[a-z0-9 ]{1,80}$/i.test(String(v)) } },
  },
  ({ title }) => ({ 'report.title': title }),
)
const host = connect(editor, 'reporter', [...targets, 'report.title'], {
  requiredView: 'totals',
  views: [summary, table, chart],
  actions: [headline],
  writable: [],
})
const { tools } = host
const available = tools.views(0, 'visits.1')
function proposeHeadline() {
  const data = tools.readView('totals')
  if (
    data.unchanged ||
    !data.content ||
    typeof data.content !== 'object' ||
    !('total' in data.content) ||
    typeof data.content.total !== 'number'
  )
    throw Error('Missing total')
  const spec = tools.inspectAction('headline')
  const proposal = tools.proposeAction(
    spec.name,
    { title: data.content.total + ' visits' },
    spec.targets,
    { name: data.name, version: data.version },
  )
  return { data, key: proposal.key }
}

const stale = proposeHeadline()
editor.commit([editor.edit('visits.1', 80)])
let refused = false
try {
  host.accept(stale.key)
} catch (error) {
  if (!(error instanceof Error) || !error.message.includes('View conflict')) throw error
  refused = true
}
if (!refused || editor.snapshot('report').state.text !== original) throw Error('Stale report published')
host.reject(stale.key)

const fresh = proposeHeadline()
const evidence = host.context(fresh.key)
const changes = host.review(fresh.key)
host.accept(fresh.key)
const proof = tools.verifyDecision(fresh.key)
const result = editor.snapshot('report').state.text
if (result !== original.replace('Visits', summary.read(editor).total + ' visits') || !proof[0].unchanged)
  throw Error('Unexpected report')
const cached = tools.readView('totals', fresh.data.version)
if (
  !cached.unchanged ||
  !table.read(editor).includes('| 1 | 80 |') ||
  !chart.read(editor).includes('2,2 ')
)
  throw Error('Inconsistent representations')
console.log(JSON.stringify({ available, refused, evidence, changes, result, proof, cached }))
