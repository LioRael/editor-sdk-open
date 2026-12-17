import { learn, project, type LearnedRule } from './rules.js'
import type { Transfer } from './demonstration.js'
import { validate, type Change, type Session, type Value } from './session.js'

type Sample = Change & { readonly afterVersion: number }
type Mode = Transfer['mode']
type Candidate = ({ mode: Exclude<Mode, LearnedRule['mode']>; operand: Value } | LearnedRule) & {
  value: Value
  valid: boolean
}
export type Inference = {
  revision: number
  mappings: (Transfer & { version: number })[]
  decisions: {
    to: string
    version: number
    from?: string
    evidence: string[]
    candidates: Candidate[]
    reason:
      | 'matched'
      | 'protected'
      | 'unmatched'
      | 'ambiguous'
      | 'inconsistent'
      | 'outside-domain'
      | 'invalid'
      | 'unchanged'
  }[]
}

function role(id: string, explicit?: string) {
  if (explicit) return explicit
  const dot = id.indexOf('.')
  return dot < 0 ? id : id.slice(dot + 1)
}

function equal(a: Value, b: Value) {
  return (
    a === b ||
    (typeof a === 'number' &&
      typeof b === 'number' &&
      Number.isFinite(a) &&
      Math.abs(a - b) <= 8 * Number.EPSILON * Math.max(Math.abs(a), Math.abs(b)))
  )
}

/** Infer only from the latest committed human edit. */
export function inferDemonstration(editor: Session, targets: readonly string[]): Inference {
  return inferLatest(
    editor,
    targets,
    () => true,
    () => true,
  )
}

/** @internal */
export function inferLatest(
  editor: Session,
  targets: readonly string[],
  allows: (id: string) => boolean,
  writable: (id: string) => boolean,
) {
  const last = editor.last
  if (last?.origin !== 'human') throw Error('Expected a human demonstration')
  const samples: Sample[] = []
  for (const c of last.changes) {
    if (!allows(c.id)) continue
    if (samples.length >= 100) throw Error('Invalid demonstration size')
    samples.push({ ...c, afterVersion: last.revision })
  }
  return infer(editor, samples, targets, writable)
}

/** @internal */
export function infer(
  editor: Pick<Session, 'inspect' | 'has' | 'version'>,
  samples: Sample[],
  targets: readonly string[],
  writable = (_id: string) => true,
): Inference {
  if (
    !Array.isArray(targets) ||
    !targets.length ||
    targets.length > 100 ||
    new Set(targets).size !== targets.length
  )
    throw Error('Invalid inference targets')
  const mappings: Inference['mappings'] = []
  const revision = Math.max(0, ...samples.map((c) => c.afterVersion))
  const sources = samples
    .filter((c) => !c.nativeOnly && c.before !== c.value)
    .map((c) => {
      if (!editor.has(c.id) || editor.version(c.id) !== c.afterVersion)
        throw Error('Stale demonstration: ' + c.id)
      const field = editor.inspect(c.id)
      return { c, field, key: role(c.id, field.role) }
    })
  const decisions: Inference['decisions'] = targets.map((to: string): Inference['decisions'][number] => {
    const target = editor.inspect(to)
    const base = { to, version: target.version, evidence: [], candidates: [] }
    if (!writable(to) || target.readonly || target.locked || samples.some((c) => c.id === to))
      return { ...base, reason: 'protected' }
    const key = role(to, target.role)
    const compatible = sources.filter(
      ({ c, field }) =>
        (field.source === target.source || (field.role && field.role === target.role)) &&
        field.unit === target.unit &&
        typeof c.value === typeof target.value,
    )
    const matches = compatible.filter((s) => s.key === key)
    if (!matches.length) return { ...base, reason: 'unmatched' }
    const { c, field } = matches[0]
    // Other properties can corroborate a rule only when the host groups them.
    const group = field.intentGroup
    if (matches.some((m) => m.field.intentGroup !== group))
      return { ...base, evidence: matches.map((m) => m.c.id), reason: 'ambiguous' }
    const evidence = compatible.filter((s) => s.key === key || (group && s.field.intentGroup === group))
    const detail = { ...base, from: c.id, evidence: evidence.map((s) => s.c.id) }
    const candidates: Candidate[] = []
    let overflow = false
    function consider(
      mode: Exclude<Mode, LearnedRule['mode']>,
      operand: Value,
      apply: (v: Value) => Value,
    ) {
      if (typeof operand === 'number' && !Number.isFinite(operand)) {
        overflow = true
        return
      }
      if (
        !evidence.every(({ c }) =>
          mode === 'copy' ? operand === c.value : equal(apply(c.before), c.value),
        )
      )
        return
      const value = apply(target.value)
      if (typeof value === 'number' && !Number.isFinite(value)) {
        overflow = true
        return
      }
      let valid = true
      try {
        validate(target, value, to)
      } catch {
        valid = false
      }
      candidates.push({ mode, operand, value, valid })
    }
    consider('copy', c.value, () => c.value)
    if (typeof c.before === 'number' && typeof c.value === 'number') {
      const delta = c.value - c.before
      consider('delta', delta, (v) => Number(v) + delta)
      if (c.before !== 0) {
        const ratio = c.value / c.before
        consider('ratio', ratio, (v) => Number(v) * ratio)
      }
    }
    if (!candidates.length && !overflow) {
      const rules = learn(evidence.map((e) => e.c))
      for (const rule of rules) {
        const value = project(rule, target.value)
        if (value === undefined) return { ...detail, reason: 'outside-domain' }
        let valid = true
        try {
          validate(target, value, to)
        } catch {
          valid = false
        }
        candidates.push({ ...rule, value, valid })
      }
    }
    const result = { ...detail, candidates }
    if (overflow) return { ...result, reason: 'invalid' }
    if (!candidates.length) return { ...result, reason: 'inconsistent' }
    const possible = candidates.filter((a) => a.valid)
    if (!possible.length) return { ...result, reason: 'invalid' }
    if (candidates.length > 1) return { ...result, reason: 'ambiguous' }
    const [{ mode, value }] = possible
    if (value === target.value) return { ...result, reason: 'unchanged' }
    mappings.push({
      from: c.id,
      to,
      mode,
      version: target.version,
      sourceRevision: revision,
      support: detail.evidence.filter((id) => id !== c.id),
    })
    return { ...result, reason: 'matched' }
  })
  return { revision, mappings, decisions }
}
