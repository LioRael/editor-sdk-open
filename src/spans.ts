import { close, learn, project, type LearnedRule } from './rules.js'
import type { Session, Edit } from './session.js'
import type { Demonstration } from './demonstration.js'

export type SpanBinding =
  { start: string; end: string } | { start: string; length: string } | { center: string; length: string }

type LengthRule =
  | { mode: 'delta'; operand: number }
  | { mode: 'ratio'; operand: number }
  | { mode: 'copy'; operand: number }
  | Exclude<LearnedRule, { mode: 'invert' | 'wrap' }>
export type SpanIntent =
  { kind: 'move'; offset: number } | { kind: 'resize'; anchor: number; length: LengthRule }
type Position = { start: number; length: number }
type Shape = { first: string; second: string; layout: 'edges' | 'extent' | 'center'; scale: number }
export type SpanEvidence = Readonly<{
  intent: SpanIntent
  unit?: string
  examples: readonly (Shape & { before: Position; after: Position })[]
  targets: readonly (Shape & { before: Position; after: Position })[]
}>

function fit(examples: SpanEvidence['examples']): SpanIntent[] {
  const { before, after } = examples[0]
  const offset = after.start - before.start
  if (
    examples.every(
      (e) => close(e.after.length, e.before.length) && close(e.after.start - e.before.start, offset),
    )
  )
    return [{ kind: 'move', offset }]
  const anchor = offset / (before.length - after.length)
  if (
    !Number.isFinite(anchor) ||
    anchor < 0 ||
    anchor > 1 ||
    !examples.every((e) =>
      close(e.after.start, e.before.start + anchor * (e.before.length - e.after.length)),
    )
  )
    return []
  const pairs = examples.map((e) => ({ before: e.before.length, value: e.after.length }))
  const delta = after.length - before.length,
    ratio = after.length / before.length
  const lengths: LengthRule[] = []
  if (pairs.every((p) => close(p.value, after.length)))
    lengths.push({ mode: 'copy', operand: after.length })
  if (pairs.every((p) => close(p.value, p.before + delta)))
    lengths.push({ mode: 'delta', operand: delta })
  if (Number.isFinite(ratio) && pairs.every((p) => close(p.value, p.before * ratio)))
    lengths.push({ mode: 'ratio', operand: ratio })
  if (!lengths.length)
    for (const rule of learn(pairs))
      if (rule.mode !== 'wrap' && rule.mode !== 'invert') lengths.push(rule)
  return lengths.map((length) => ({ kind: 'resize', anchor, length }))
}

function transform(p: Position, intent: SpanIntent): Position | undefined {
  if (intent.kind === 'move') return { start: p.start + intent.offset, length: p.length }
  const rule = intent.length
  const length =
    rule.mode === 'copy'
      ? rule.operand
      : rule.mode === 'delta'
        ? p.length + rule.operand
        : rule.mode === 'ratio'
          ? p.length * rule.operand
          : Number(project(rule, p.length))
  if (!(length > 0) || !Number.isFinite(length)) return
  return { start: p.start + intent.anchor * (p.length - length), length }
}

type Selection = readonly SpanBinding[] | readonly string[]

function resolve(editor: Session, selection: Selection): readonly SpanBinding[] {
  if (!Array.isArray(selection) || !selection.length || selection.length > 100)
    throw Error('Invalid span selection')
  if (typeof selection[0] !== 'string') {
    if (
      selection.some(
        (s) =>
          !s ||
          typeof s !== 'object' ||
          Object.keys(s).length !== 2 ||
          !(('start' in s && ('end' in s || 'length' in s)) || ('center' in s && 'length' in s)),
      )
    )
      throw Error('Invalid span binding')
    return selection as readonly SpanBinding[]
  }
  const groups = new Map<string, Map<string, string>>()
  for (const id of selection) {
    if (typeof id !== 'string') throw Error('Invalid span binding')
    const dot = id.lastIndexOf('.')
    const parent = dot < 0 ? '' : id.slice(0, dot)
    const role = editor.inspect(id).role ?? id.slice(dot + 1)
    const group = groups.get(parent) ?? new Map<string, string>()
    if (group.has(role)) throw Error('Duplicate span role')
    group.set(role, id)
    groups.set(parent, group)
  }
  return [...groups.values()].map((g): SpanBinding => {
    const start = g.get('start'),
      end = g.get('end'),
      length = g.get('length'),
      center = g.get('center')
    if (g.size === 2) {
      if (start && end) return { start, end }
      if (start && length) return { start, length }
      if (center && length) return { center, length }
    }
    throw Error('Incomplete or ambiguous span selection')
  })
}

/** Host-selected bindings define the semantic axis. All native inputs are versioned together. */
export function inferSpans(
  editor: Session,
  spec: { name: string; description: string; examples: Selection; targets: Selection },
) {
  const last = editor.last
  if (last?.origin !== 'human') throw Error('Expected a human demonstration')
  const sourceBindings = resolve(editor, spec.examples)
  const targetBindings = resolve(editor, spec.targets)
  if (sourceBindings.length + targetBindings.length > 50) throw Error('Invalid span count')
  const changed = new Map(last.changes.map((c) => [c.id, c]))
  const versions = new Map<string, number>()
  const evidence: Demonstration['changes'][number][] = []
  const seen = new Set<string>()
  let unit: string | undefined
  function bind(span: SpanBinding, source: boolean) {
    const first = 'center' in span ? span.center : span.start
    const second = 'end' in span ? span.end : span.length
    const layout =
      'center' in span ? ('center' as const) : 'end' in span ? ('edges' as const) : ('extent' as const)
    const a = editor.inspect(first),
      b = editor.inspect(second)
    const axis = a.unit === 'ms' ? 's' : a.unit
    if (!seen.size) unit = axis
    if (unit !== axis || a.unit !== b.unit) throw Error('Incompatible span units')
    const scale = a.unit === 'ms' ? 0.001 : 1
    for (const f of [a, b]) {
      if (seen.has(f.id) || typeof f.value !== 'number') throw Error('Invalid span binding')
      seen.add(f.id)
      const c = changed.get(f.id)
      if (source) {
        if (f.version > last!.revision || c?.nativeOnly || last!.bindings?.added.includes(f.id))
          throw Error('Stale span evidence')
        if (c) evidence.push(Object.freeze({ ...c, afterVersion: last!.revision }))
      } else if (c) throw Error('Destination changed in demonstration')
      versions.set(f.id, f.version)
    }
    if (source && !changed.has(first) && !changed.has(second)) throw Error('Missing span evidence')
    function position(x: number, y: number) {
      const length = (layout === 'edges' ? y - x : y) * scale
      const start = x * scale - (layout === 'center' ? length / 2 : 0)
      if (!(length > 0) || !Number.isFinite(length) || !Number.isFinite(start))
        throw Error('Invalid span')
      return Object.freeze({ start, length })
    }
    const before = position(
      Number(changed.get(first)?.before ?? a.value),
      Number(changed.get(second)?.before ?? b.value),
    )
    const after = position(Number(a.value), Number(b.value))
    return Object.freeze({ first, second, layout, scale, before, after })
  }
  const examples = sourceBindings.map((s) => bind(s, true))
  const destinations = targetBindings.map((s) => bind(s, false))
  const candidates = fit(examples)
  if (candidates.length !== 1)
    return { reason: candidates.length ? ('ambiguous' as const) : ('inconsistent' as const), candidates }
  const intent = candidates[0]
  if (intent.kind === 'resize') {
    Object.freeze(intent.length.operand)
    Object.freeze(intent.length)
  }
  Object.freeze(intent)
  const edits: Edit[] = []
  const targets: SpanEvidence['targets'][number][] = []
  for (const d of destinations) {
    const after = transform(d.before, intent)
    if (!after) return { reason: 'outside-domain' as const, candidates }
    const x = (after.start + (d.layout === 'center' ? after.length / 2 : 0)) / d.scale
    const y = (d.layout === 'edges' ? after.start + after.length : after.length) / d.scale
    for (const [id, value] of [
      [d.first, x],
      [d.second, y],
    ] as const) {
      if (!Number.isFinite(value)) return { reason: 'invalid' as const, candidates }
      if (!close(Number(editor.read(id)), value)) edits.push(Object.freeze(editor.edit(id, value)))
    }
    targets.push(Object.freeze({ ...d, after: Object.freeze(after) }))
  }
  if (!edits.length) return { reason: 'unchanged' as const, candidates }
  editor.preview(edits)
  const demonstration: Demonstration = Object.freeze({
    revision: last.revision,
    changes: Object.freeze(evidence),
    mappings: Object.freeze([]),
    spans: Object.freeze({
      intent,
      unit,
      examples: Object.freeze(examples),
      targets: Object.freeze(targets),
    }),
  })
  const ids = Object.freeze([...seen])
  const available = (s: Session) =>
    s === editor && ids.every((id) => s.has(id) && s.version(id) === versions.get(id))
  const planned = Object.freeze(edits)
  function plan(s: Session, input: unknown = {}) {
    if (!available(s)) throw Error('Stale span demonstration')
    if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length)
      throw Error('Expected empty inputs')
    return planned
  }
  const action = Object.freeze({
    name: spec.name,
    description: spec.description,
    parameters: Object.freeze({}),
    targets: ids,
    demonstration,
    available,
    plan,
    preview: (s: Session) => s.preview(plan(s)),
    commit: (s: Session) => s.commit(plan(s)),
  })
  return { reason: 'matched' as const, candidates, action }
}
