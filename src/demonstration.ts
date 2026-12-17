import type { GraphEvidence } from './intent.js'
import type { SpanEvidence } from './spans.js'
import { learn, project, type LearnedRule } from './rules.js'
import { infer } from './inference.js'
import type { Change, Edit, Session, Value } from './session.js'

export type Transfer = Readonly<{
  from: string
  to: string
  mode: 'copy' | 'delta' | 'ratio' | LearnedRule['mode']
  support?: readonly string[]
  version?: number
  sourceRevision?: number
}>
type Sample = Change & { readonly afterVersion: number }
type Spec = { name: string; description: string; mappings: readonly Transfer[] }
export type Demonstration = Readonly<{
  graph?: GraphEvidence
  spans?: SpanEvidence
  revision: number
  changes: readonly Sample[]
  mappings: readonly Transfer[]
}>

function transfer({ before, value }: Change, mode: Transfer['mode'], target: Value): Value {
  if (mode === 'copy' && typeof target === typeof value) return value
  if (typeof before !== 'number' || typeof value !== 'number' || typeof target !== 'number')
    throw Error('Incompatible demonstration')
  if (mode === 'delta') return target + (value - before)
  if (mode === 'ratio' && before !== 0) return target * (value / before)
  throw Error('Invalid demonstration mode or zero baseline')
}

/** Bind the latest human transaction. Only mapped changes are exposed. */
export function demonstrate(editor: Session, spec: Spec) {
  const receipt = editor.last
  if (receipt?.origin !== 'human') throw Error('Expected a human demonstration')
  const changes = new Map(
    receipt.changes.map((c) => [c.id, Object.freeze({ ...c, afterVersion: receipt.revision })]),
  )
  return bind(editor, spec, changes)
}

/** Record a bounded set of fields across several human commits. */
export function beginDemonstration(editor: Session, ids: readonly string[]) {
  if (!ids.length || ids.length > 100) throw Error('Invalid recording size')
  const versions = new Map(ids.map((id) => [id, editor.version(id)]))
  const changes = new Map<string, Sample>()
  let closed = false
  let conflict: string | undefined
  const off = editor.subscribe((receipt) => {
    for (const change of receipt.changes) {
      const { id } = change
      if (!versions.has(id)) continue
      if (receipt.origin !== 'human' || change.nativeOnly || change.version !== versions.get(id)) {
        conflict = id
        continue
      }
      const first = changes.get(id) ?? change
      changes.set(id, Object.freeze({ ...first, value: change.value, afterVersion: receipt.revision }))
      versions.set(id, receipt.revision)
    }
  })
  function cancel() {
    closed = true
    off()
  }
  function checkRecording() {
    if (closed) throw Error('Recording closed')
    if (conflict !== undefined) throw Error('Recording conflict: ' + conflict)
    for (const [id, version] of versions)
      if (!editor.has(id) || editor.version(id) !== version) throw Error('Recording conflict: ' + id)
  }
  return {
    cancel,
    infer(targets: readonly string[]) {
      checkRecording()
      return infer(editor, [...changes.values()], targets)
    },
    finish(spec: Spec) {
      try {
        checkRecording()
      } finally {
        cancel()
      }
      return bind(editor, spec, changes)
    },
  }
}

function bind(editor: Session, spec: Spec, changes: Map<string, Sample>) {
  if (!spec.mappings.length || spec.mappings.length > 100) throw Error('Invalid demonstration size')
  const sources = new Set(spec.mappings.map((m) => m.from))
  let latest = 0
  for (const c of changes.values()) latest = Math.max(latest, c.afterVersion)
  for (const { support, sourceRevision } of spec.mappings) {
    if (sourceRevision !== undefined && sourceRevision !== latest) throw Error('Stale inference')
    if (support === undefined) continue
    if (!Array.isArray(support) || support.length > 100) throw Error('Invalid support')
    for (const id of support) sources.add(id)
  }
  if (sources.size > 100) throw Error('Invalid demonstration size')
  const destinations = new Set<string>()
  for (const from of sources) {
    const change = changes.get(from)
    if (
      !change ||
      change.nativeOnly ||
      change.before === change.value ||
      editor.version(from) !== change.afterVersion
    )
      throw Error('Invalid demonstration source: ' + from)
  }
  const learned = new Map<string, LearnedRule>()
  const mappings = spec.mappings.map(({ from, to, mode, support, version }) => {
    const change = changes.get(from)!
    if (version !== undefined && editor.version(to) !== version) throw Error('Conflict: ' + to)
    if (changes.has(to) || destinations.has(to)) throw Error('Invalid demonstration destination: ' + to)
    if (mode === 'copy' || mode === 'delta' || mode === 'ratio') transfer(change, mode, editor.read(to))
    else {
      const pairs = [change, ...(support ?? []).map((id) => changes.get(id)!)]
      if (pairs.some((p) => typeof p.before !== typeof change.before))
        throw Error('Incompatible evidence')
      const rule = learn(pairs).find((rule) => rule.mode === mode)
      if (!rule || project(rule, editor.read(to)) === undefined)
        throw Error('Invalid demonstration mode or evidence')
      learned.set(to, rule)
    }
    destinations.add(to)
    return Object.freeze({
      from,
      to,
      mode,
      ...(support?.length ? { support: Object.freeze([...support]) } : {}),
    })
  })
  const selected = [...sources].map((id) => changes.get(id)!)
  const evidence = new Map(selected.map((c) => [c.id, c]))
  const demonstration: Demonstration = Object.freeze({
    revision: Math.max(...selected.map((c) => c.afterVersion)),
    changes: Object.freeze(selected),
    mappings: Object.freeze(mappings),
  })
  const targets = Object.freeze([...sources, ...destinations])
  function available(s: Session) {
    return (
      s === editor &&
      demonstration.changes.every((c) => s.has(c.id) && s.version(c.id) === c.afterVersion)
    )
  }
  function plan(s: Session, input: unknown = {}): readonly Edit[] {
    if (!available(s)) throw Error('Stale demonstration')
    if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length)
      throw Error('Expected empty demonstration inputs')
    return mappings.map(({ from, to, mode }) => {
      const rule = learned.get(to)
      const value = rule ? project(rule, s.read(to)) : transfer(evidence.get(from)!, mode, s.read(to))
      if (value === undefined) throw Error('Outside demonstration domain: ' + to)
      return s.edit(to, value)
    })
  }
  return Object.freeze({
    name: spec.name,
    description: spec.description,
    targets,
    parameters: Object.freeze({}),
    demonstration,
    available,
    plan,
    preview: (s: Session) => s.preview(plan(s)),
    commit: (s: Session) => s.commit(plan(s)),
  })
}
