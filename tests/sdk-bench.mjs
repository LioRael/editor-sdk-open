import { performance } from 'node:perf_hooks'
import { gzipSync } from 'node:zlib'
import { writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { cpus } from 'node:os'
import { build } from 'vite'
import { connect } from 'editor-sdk/agent'
import { view } from 'editor-sdk'
import { engine, federate, keyedMap } from 'editor-sdk/engines'
import assert from 'node:assert/strict'

const report = { node: process.version, cpu: cpus()[0].model, bundles: {}, timings: {} }
for (const [name, entry] of Object.entries({
  session: "export {session} from 'editor-sdk'",
  spans: "export {inferSpans} from 'editor-sdk'",
  inference: "export {inferDemonstration} from 'editor-sdk'",
  demonstration: "export {demonstrate,beginDemonstration} from 'editor-sdk'",
  root: "export * from 'editor-sdk'",
  engines: "export * from 'editor-sdk/engines'",
  collaboration: "export * from 'editor-sdk/collaboration'",
  history: "export * from 'editor-sdk/history'",
  storage: "export * from 'editor-sdk/storage'",
  intent: "export * from 'editor-sdk/intent'",
  agent: "export * from 'editor-sdk/agent'",
})) {
  const out = await build({
    configFile: false,
    logLevel: 'silent',
    plugins: [
      {
        name: 'measure',
        resolveId(id) {
          if (id.endsWith('sdk-measure')) return process.cwd() + '/sdk-measure.js'
        },
        load(id) {
          if (id === process.cwd() + '/sdk-measure.js') return entry
        },
      },
    ],
    build: {
      write: false,
      minify: 'oxc',
      lib: { entry: 'sdk-measure', formats: ['es'], fileName: 'measure' },
    },
  })
  const chunks = (Array.isArray(out) ? out : [out])
    .flatMap((x) => x.output)
    .filter((c) => c.type === 'chunk')
  const writing = chunks.find((chunk) =>
    Object.keys(chunk.modules).some((id) => id.endsWith('/dist/writing.js')),
  )
  if (name === 'intent') {
    assert(writing?.isDynamicEntry, 'Text composition must stay lazy')
    report.lazyWritingBytes = gzipSync(writing.code).length
  } else assert(!writing)
  if (name === 'collaboration') {
    const agentChunk = chunks.find((chunk) =>
      Object.keys(chunk.modules).some((id) => id.endsWith('/dist/agent.js')),
    )
    assert(agentChunk?.isDynamicEntry, 'Agent must remain lazy in human-only collaboration')
    report.lazyAgentBytes = gzipSync(agentChunk.code).length
  }
  const code = chunks.map((c) => c.code).join('')
  const modules = chunks
    .flatMap((c) => Object.keys(c.modules))
    .map((id) => id.replace(process.cwd() + '/', ''))
  assert(modules.some((id) => id.startsWith('dist/')))
  if (name !== 'intent')
    assert(
      !modules.includes('dist/intent.js') && !modules.includes('dist/binding.js'),
      'Optional graph inference must stay separate',
    )
  if (name === 'session')
    assert(
      !modules.some((id) =>
        /agent|intent|collaboration|history|storage|engines|motion|views|demonstration|inference|rules|spans|draft|actions/.test(
          id,
        ),
      ),
    )
  report.bundles[name] = { bytes: Buffer.byteLength(code), gzip: gzipSync(code).length, modules }
}
const data = new Map(Array.from({ length: 10000 }, (_, i) => [String(i), i]))
function update(state, value) {
  const next = new Map(state)
  next.set('42', value)
  return next
}
const adapter = engine(
  data,
  { 42: { source: 'positions', read: (m) => m.get('42') } },
  (state, [change]) => update(state, change.value),
)
function denseEngine(create) {
  return create(
    data,
    Object.fromEntries(
      [...data.keys()].map((key) => [key, { source: 'positions', read: (m) => m.get(key) }]),
    ),
    (state, [change]) => update(state, change.value),
  )
}
const dense = denseEngine(engine)
const baseline = process.env.SDK_BASELINE
  ? await import(pathToFileURL(process.env.SDK_BASELINE))
  : undefined
const previous = baseline && denseEngine(baseline.engine)
const indexed = keyedMap('positions', data)
const times = { direct: [], sdk: [], dense: [], indexed: [] }
if (baseline) times.previous = []
function run(mode) {
  const s =
    mode === 'previous'
      ? baseline.federate({ map: previous })
      : federate({ map: mode === 'dense' ? dense : mode === 'indexed' ? indexed : adapter })
  const initial = s.snapshot('map').state
  let raw = initial
  const history = []
  const start = performance.now()
  for (let i = 0; i < 30; i++) {
    if (mode !== 'direct') s.commit([s.edit('map.42', 100 + i)])
    else {
      history.push(raw)
      raw = update(raw, 100 + i)
    }
  }
  const elapsed = performance.now() - start
  assert.equal((mode !== 'direct' ? s.snapshot('map').state : raw).get('42'), 129)
  if (mode !== 'direct') for (let i = 0; i < 30; i++) s.undo()
  assert.equal(mode !== 'direct' ? s.snapshot('map').state : history[0], initial)
  return elapsed
}
// Include request bytes as well as the returned fields. No transport envelopes or model.
const observed = federate({ map: indexed })
const ids = observed.discover('map.', 0, 100)
const { tools } = connect(observed, 'watch', ids)
const watch = ids.map((id) => ({ id, version: tools.inspect(id).version }))
observed.commit([observed.edit('map.42', 101)])
const delta = tools.observe(watch)
assert.deepEqual(
  delta.changed.map((c) => c.id),
  ['map.42'],
)
const bytes = (value) => Buffer.byteLength(JSON.stringify(value))
report.observation = {
  targets: ids.length,
  changed: delta.changed.length,
  full: { request: bytes(ids), response: bytes(ids.map((id) => tools.inspect(id))) },
  incremental: { request: bytes(watch), response: bytes(delta) },
}

// Same task: find the total of the first 100 numeric values, with known field IDs.
let renders = 0
const total = view(
  {
    name: 'total',
    description: 'Sum the first 100 values',
    mediaType: 'application/json',
    targets: ids,
  },
  (read) => {
    renders++
    return ids.reduce((n, id) => n + read(id), 0)
  },
)
const reader = connect(observed, 'report', ids, { views: [total] }).tools
const rawRequest = ids.map((id) => ({ id }))
const raw = reader.observe(rawRequest)
const list = reader.views()
assert.equal(renders, 0)
const result = reader.readView(list[0].name)
const repeat = reader.readView(result.name, result.version)
assert.equal(renders, 1)
assert.equal(
  result.content,
  raw.changed.reduce((n, item) => n + item.value, 0),
)
assert.equal(repeat.unchanged, true)
report.representations = {
  targets: ids.length,
  total: result.content,
  renders,
  observe: bytes([rawRequest]) + bytes(raw),
  discoverAndRead: bytes([]) + bytes(list) + bytes([result.name]) + bytes(result),
  unchanged: bytes([result.name, result.version]) + bytes(repeat),
  rawNumberArray: bytes(raw.changed.map((c) => c.value)),
}

const order = ['dense', 'sdk', 'direct', 'indexed']
if (baseline) order.push('previous')
for (let i = 0; i < 24; i++)
  for (const mode of i % 2 ? [...order].reverse() : order) {
    if (global.gc) global.gc()
    const ms = run(mode)
    if (i >= 4) times[mode].push(ms)
  }
function median(values) {
  const sorted = [...values].sort((a, b) => a - b)
  return (sorted[9] + sorted[10]) / 2
}
report.timings = {
  totalEntries: data.size,
  projectedFields: { sdk: 1, dense: 10000, indexed: 10000 },
  writesPerBatch: 30,
  ms: times,
  medianDirect: median(times.direct),
  medianSDK: median(times.sdk),
  medianIndexed: median(times.indexed),
  medianIndexedPairedPercent: median(times.indexed.map((n, i) => 100 * (n / times.direct[i] - 1))),
  medianDense: median(times.dense),
  medianPairedPercent: median(times.sdk.map((n, i) => 100 * (n / times.direct[i] - 1))),
}
if (baseline) {
  report.timings.medianPrevious = median(times.previous)
  report.timings.densePairedReductionPercent = median(
    times.dense.map((n, i) => 100 * (1 - n / times.previous[i])),
  )
}
writeFileSync(
  baseline ? 'evidence/sdk-comparison.json' : 'evidence/sdk.json',
  JSON.stringify(report, null, 2),
)
console.log(report.bundles, report.timings.medianPairedPercent)
