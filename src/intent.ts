export {
  composeTextBatch,
  type TextBatchOptions,
  type TextBatchItem,
  type TextBatchRequest,
  type TextBatchGenerator,
} from './text-batch.js'
import type { TextBrief, TextGenerator, TextSlot } from './writing.js'
export type { TextBrief, TextGenerator, TextSlot, TextRequest } from './writing.js'
import { bindGraph } from './binding.js'
export { bindGraph, bindObjects } from './binding.js'
import type { connect } from './agent.js'
import type { Transfer, Value, ViewRef } from './index.js'
import { infer, type Inference } from './inference.js'

export type IntentNode = Readonly<{
  id: string
  role: string
  fields?: Readonly<Record<string, string>>
  links?: readonly { relation: string; to: string }[]
}>
/** Traverse only explicitly declared references. Object identity preserves cycles and sharing. */
export function projectGraph<T extends object>(
  roots: readonly T[],
  describe: (item: T) => {
    role: string
    fields?: Readonly<Record<string, string>>
    links?: readonly { relation: string; to: T }[]
  },
): readonly IntentNode[] {
  const names = new Map<T, string>()
  const queue: T[] = []
  function visit(node: T) {
    if (!node || typeof node !== 'object') throw Error('Expected graph object')
    if (!names.has(node)) {
      if (queue.length >= 100) throw Error('Invalid graph size')
      names.set(node, String(queue.length))
      queue.push(node)
    }
    return names.get(node)!
  }
  roots.forEach(visit)
  const nodes: IntentNode[] = []
  let links = 0
  for (const item of queue) {
    const desc = describe(item)
    if ((links += desc.links?.length ?? 0) > 400) throw Error('Invalid links')
    nodes.push({
      id: names.get(item)!,
      role: desc.role,
      fields: desc.fields,
      links: desc.links?.map(({ relation, to }) => ({ relation, to: visit(to) })),
    })
  }
  return normalize(nodes)
}

type Mode = Transfer['mode']
type Suggestion = { from: string; to: string; value: Value; reason: string; mode?: Mode }
export type GraphEvidence = Readonly<{
  origin: 'rules' | 'model' | 'composition'
  suggestions: readonly Readonly<Suggestion>[]
  examples: readonly IntentNode[]
  targets: readonly IntentNode[]
}>
type Host = Pick<ReturnType<typeof connect>, 'intentContext'> & Parameters<typeof bindGraph>[0]
type Field = ReturnType<Host['intentContext']>['fields'][number]
type Trend = { task?: string; key: string; mode: Mode | 'style'; accepted: number; rejected: number }
const modes: Mode[] = ['copy', 'ratio', 'delta', 'power', 'affine', 'quadratic', 'wrap', 'invert']
type Profile = { snapshot: () => Trend[]; clear: () => void }
const profiles = new WeakMap<Profile, { rows: Map<string, Trend>; generation: number }>()

function rowId(key: string, mode: Trend['mode'], task?: string) {
  return JSON.stringify([key, mode, task ?? null])
}
function checkTask(task?: string) {
  if (task !== undefined && (typeof task !== 'string' || !task.trim() || task.length > 128))
    throw Error('Invalid task label')
}

/** Keep a separate profile per author and workspace. No document values are stored. */
export function preferences(saved: readonly Trend[] = []): Profile {
  if (!Array.isArray(saved) || saved.length > 512) throw Error('Invalid preference data')
  const rows = new Map<string, Trend>()
  for (const { key, mode, accepted, rejected, task } of saved) {
    checkTask(task)
    if (
      typeof key !== 'string' ||
      key.length > 2048 ||
      (mode !== 'style' && !modes.includes(mode)) ||
      ![accepted, rejected].every((n) => Number.isSafeInteger(n) && n >= 0 && n <= 10000)
    )
      throw Error('Invalid preference data')
    rows.set(rowId(key, mode, task), { key, mode, accepted, rejected, ...(task ? { task } : {}) })
  }
  const state = { rows, generation: 0 }
  const profile = {
    snapshot: () => [...rows.values()].map((r) => ({ ...r })),
    clear() {
      rows.clear()
      state.generation++
    },
  }
  profiles.set(profile, state)
  return profile
}

type Support = { accepted: number; rejected: number; scope?: 'task' | 'transfer'; tasks?: number }
type Match = Inference['decisions'][number] & {
  matches: string[]
  preference?: { mode: Mode } & Support
  style?: { name: string } & Support
}
export type IntentRequest = {
  examples: readonly IntentNode[]
  targets: readonly IntentNode[]
  fields: readonly Field[]
  changes: ReturnType<Host['intentContext']>['changes']
  decisions: readonly Match[]
  instruction: string
}
export type IntentModel = (
  request: IntentRequest,
  signal?: { readonly aborted: boolean },
) => Promise<string>

export type IntentPart = {
  field: Field
  example: IntentRequest['changes'][number]
  instruction: string
}
export type PartGenerator = (
  part: IntentPart,
  signal?: { readonly aborted: boolean },
) => Promise<{ value: Value; reason: string }>

function normalize(nodes: readonly IntentNode[]) {
  if (!Array.isArray(nodes) || !nodes.length || nodes.length > 100) throw Error('Invalid graph size')
  const ids = new Set<string>()
  const label = (v: string) => {
    if (typeof v !== 'string' || !v.length || v.length > 256) throw Error('Invalid graph label')
    return v
  }
  let count = 0
  return nodes.map((n: IntentNode) => {
    const { id, role } = n
    if (ids.has(id)) throw Error('Duplicate node')
    ids.add(id)
    if (Object.keys(n.fields ?? {}).length > 100) throw Error('Invalid field count')
    const fields = Object.fromEntries(
      Object.entries(n.fields ?? {}).map(([k, v]) => [label(k), label(v)]),
    )
    const links = n.links ?? []
    if (!Array.isArray(links) || (count += links.length) > 400) throw Error('Invalid links')
    return Object.freeze({
      id: label(id),
      role: label(role),
      fields: Object.freeze(fields),
      links: Object.freeze(
        links.map(({ relation, to }) => Object.freeze({ relation: label(relation), to: label(to) })),
      ),
    })
  })
}
type Node = ReturnType<typeof normalize>[number]

// Refine both graphs together. Integer colours keep cyclic/shared references bounded.
function neighborhoods(graphs: Node[][]) {
  const adjacent = new Map<Node, [string, string, Node][]>()
  for (const nodes of graphs) {
    const index = new Map(nodes.map((n) => [n.id, n]))
    for (const n of nodes) adjacent.set(n, [])
    for (const n of nodes)
      for (const { relation, to } of n.links) {
        const other = index.get(to)
        if (!other) throw Error('Dangling graph link')
        adjacent.get(n)!.push(['out', relation, other])
        adjacent.get(other)!.push(['in', relation, n])
      }
  }
  const all = graphs.flat()
  let colors = new Map(all.map((n) => [n, n.role]))
  const history = [colors]
  for (let i = 0; i < all.length; i++) {
    const labels = new Map<string, string>()
    const next = new Map<Node, string>()
    for (const n of all) {
      const links = adjacent
        .get(n)!
        .map(([dir, r, to]) => JSON.stringify([dir, r, colors.get(to)]))
        .sort()
      const key = JSON.stringify([colors.get(n), links])
      if (!labels.has(key)) labels.set(key, String(labels.size))
      next.set(n, labels.get(key)!)
    }
    if (labels.size === new Set(colors.values()).size) break
    history.push(next)
    colors = next
  }
  return history.reverse()
}

function clone<T>(data: T): T {
  return JSON.parse(JSON.stringify(data))
}

/** Capture only the host-selected subgraphs. No model runs until reason() is called. */
export function graphIntent(
  host: Host,
  spec: {
    examples: readonly IntentNode[] | readonly string[]
    targets: readonly IntentNode[] | readonly string[]
    task?: string
    preferences?: Profile
    basedOn?: ViewRef
    /** Target field ID to explicitly learnable preset name / native value pairs. */
    styles?: Readonly<Record<string, Readonly<Record<string, Value>>>>
  },
) {
  const task = spec.task
  checkTask(task)
  function resolve(input: readonly IntentNode[] | readonly string[]) {
    if (!Array.isArray(input) || input.some((item) => typeof item !== typeof input[0]))
      throw Error('Invalid graph selection')
    return Object.freeze(
      normalize(
        typeof input[0] === 'string' ? bindGraph(host, input as string[]) : (input as IntentNode[]),
      ),
    )
  }
  const examples = resolve(spec.examples)
  const targets = resolve(spec.targets)
  const history = neighborhoods([[...examples], [...targets]])
  const ids = (nodes: readonly Node[]) => nodes.flatMap((n) => Object.values(n.fields))
  const targetIds = new Set(ids(targets))
  const ctx = host.intentContext([...ids(examples), ...ids(targets)], spec.basedOn)
  const changes = new Map(ctx.changes.map((c) => [c.id, c]))
  if (ctx.changes.some((c) => targetIds.has(c.id))) throw Error('Target changed in demonstration')
  const fields = new Map(ctx.fields.map((f) => [f.id, f]))
  const profile = spec.preferences && profiles.get(spec.preferences)
  const generation = profile?.generation
  const keys = new Map<string, string>()
  const styles = new Map<string, Map<Value, string>>()
  for (const [id, choices] of Object.entries(spec.styles ?? {})) {
    const field = fields.get(id)
    if (!targetIds.has(id) || !field?.direct) throw Error('Invalid style field')
    const presets = new Map<Value, string>()
    for (const [name, value] of Object.entries(choices)) {
      if (
        !name ||
        name.length > 80 ||
        presets.size >= 64 ||
        presets.has(value) ||
        !field.choices?.includes(value)
      )
        throw Error('Invalid style preset')
      presets.set(value, name)
    }
    styles.set(id, presets)
  }
  // Explicit local feedback takes precedence, including rejection. One task gets one vote.
  function recommend<T extends { key: string; mode: Trend['mode']; choice: string }>(options: T[]) {
    if (!profile || !options.length) return
    const scores = (label?: string) =>
      options
        .map((option) => {
          const row = profile.rows.get(rowId(option.key, option.mode, label))
          const accepted = row?.accepted ?? 0,
            rejected = row?.rejected ?? 0
          return { option, accepted, rejected, score: accepted - rejected }
        })
        .sort((a, b) => b.score - a.score)
    const local = scores(task)
    if (local.some((r) => r.accepted || r.rejected)) {
      const [first, next] = local
      if (first.score < 2 || first.score === next?.score) return
      return {
        choice: first.option.choice,
        support: {
          accepted: first.accepted,
          rejected: first.rejected,
          ...(task ? { scope: 'task' as const } : {}),
        },
      }
    }
    if (!task) return
    const relevant = new Set(options.map((o) => o.key))
    const other = new Set<string>()
    for (const row of profile.rows.values())
      if (row.task && row.task !== task && relevant.has(row.key)) other.add(row.task)
    let choice: string | undefined
    let accepted = 0,
      rejected = 0,
      tasks = 0
    for (const label of other) {
      const [winner, next] = scores(label)
      if (winner.score <= 0 || winner.score === next?.score) continue
      if (choice !== undefined && choice !== winner.option.choice) return
      choice = winner.option.choice
      accepted += winner.accepted
      rejected += winner.rejected
      tasks++
    }
    if (choice && tasks >= 2)
      return { choice, support: { accepted, rejected, scope: 'transfer' as const, tasks } }
  }
  const decisions: Match[] = []
  for (const target of targets)
    for (const [role, to] of Object.entries(target.fields)) {
      const field = fields.get(to)!
      const key = JSON.stringify([target.role, role, typeof field.value, field.unit ?? null])
      keys.set(to, key)
      const candidates = examples.filter((n) => n.role === target.role && Object.hasOwn(n.fields, role))
      let matches: string[] = []
      for (const colors of history) {
        matches = candidates
          .filter((n) => colors.get(n) === colors.get(target))
          .map((n) => n.fields[role])
        if (matches.length) break
      }
      const evidence = matches.filter((id) => changes.has(id))
      const base = { to, version: field.version, matches, evidence, candidates: [] }
      if (!field.direct || matches.length !== 1 || !evidence.length) {
        decisions.push({
          ...base,
          reason: !field.direct ? 'protected' : evidence.length ? 'ambiguous' : 'unmatched',
        })
        continue
      }
      const source = changes.get(matches[0])!
      const [d] = infer(
        {
          inspect(id) {
            return { ...fields.get(id)!, role }
          },
          version: (id) => fields.get(id)!.version,
          has: (id) => fields.has(id),
        },
        [source],
        [to],
      ).decisions
      const decision: Match = { ...d, matches }
      if (profile && d.reason === 'ambiguous') {
        const options = d.candidates
          .filter((c) => c.valid && c.value !== field.value)
          .map((c) => ({ key, mode: c.mode, choice: c.mode }))
        const pick = recommend(options)
        if (pick) decision.preference = { mode: pick.choice as Mode, ...pick.support }
      }
      decisions.push(decision)
    }

  for (const decision of decisions) {
    const presets = styles.get(decision.to)
    if (!presets || !profile) continue
    const pick = recommend(
      [...presets.values()].map((name) => ({
        key: JSON.stringify([keys.get(decision.to), name]),
        mode: 'style' as const,
        choice: name,
      })),
    )
    if (pick) decision.style = { name: pick.choice, ...pick.support }
  }
  function submit(origin: GraphEvidence['origin'], suggestions: Suggestion[]) {
    if (!suggestions.length || suggestions.length > targetIds.size)
      throw Error('Invalid suggestion count')
    const seen = new Set<string>()
    const edits = suggestions.map(({ from, to, value, reason }) => {
      const f = fields.get(to)
      if (!changes.has(from) || !targetIds.has(to) || !f?.direct || seen.has(to))
        throw Error('Invalid suggestion target or evidence')
      if (
        typeof reason !== 'string' ||
        !reason.trim() ||
        reason.length > 1000 ||
        typeof f.value !== typeof value ||
        value === f.value
      )
        throw Error('Invalid suggestion')
      seen.add(to)
      return { id: to, version: f.version, value }
    })
    const graph = Object.freeze({
      origin,
      examples,
      targets,
      suggestions: Object.freeze(suggestions.map((s) => Object.freeze(s))),
    })
    return ctx.submit(
      edits,
      graph,
      profile
        ? (accepted) => {
            if (profile.generation !== generation) return
            const counted = new Set<string>()
            function record(key: string, mode: Trend['mode']) {
              const id = rowId(key, mode, task)
              if (!profile || key.length > 2048 || counted.has(id)) return
              counted.add(id)
              const row = profile.rows.get(id) ?? {
                key,
                mode,
                accepted: 0,
                rejected: 0,
                ...(task ? { task } : {}),
              }
              if (!profile.rows.has(id) && profile.rows.size >= 512)
                profile.rows.delete(profile.rows.keys().next().value!)
              const side = accepted ? 'accepted' : 'rejected'
              row[side] = Math.min(10000, row[side] + 1)
              profile.rows.set(id, row)
            }
            for (const { to, mode, value } of suggestions) {
              const key = keys.get(to)!
              if (mode) record(key, mode)
              const name = styles.get(to)?.get(value)
              if (name) record(JSON.stringify([key, name]), 'style')
            }
          }
        : undefined,
    )
  }
  function check(signal?: { readonly aborted: boolean }) {
    if (signal?.aborted || generation !== profile?.generation) throw Error('Inference cancelled')
    ctx.check()
  }
  function planParts(parts: readonly { to: string; instruction?: string; usePreference?: boolean }[]) {
    if (
      !parts.length ||
      parts.length > targetIds.size ||
      new Set(parts.map((p) => p.to)).size !== parts.length
    )
      throw Error('Invalid composition')
    return parts.map(({ to, instruction = '', usePreference }) => {
      const d = decisions.find((d) => d.to === to)
      const field = fields.get(to)
      if (!field?.direct || !d?.from) throw Error('Expected a unique writable match')
      const example = changes.get(d.from)!
      const style =
        usePreference &&
        d.style &&
        [...(styles.get(to) ?? [])].find(([, name]) => name === d.style?.name)
      const rule =
        usePreference &&
        d.preference &&
        d.candidates.find((c) => c.valid && c.mode === d.preference?.mode)
      const preferred = style
        ? { value: style[0], reason: 'Preset: ' + style[1] }
        : rule
          ? { value: rule.value, mode: rule.mode, reason: 'Preferred ' + rule.mode }
          : undefined
      return { field, example, instruction, preferred }
    })
  }
  return {
    bindings: { examples, targets },
    decisions: clone(decisions),
    propose(choices?: readonly { to: string; mode: Mode }[]) {
      const selected =
        choices ??
        decisions
          .filter((d) => d.reason === 'matched')
          .map((d) => ({ to: d.to, mode: d.candidates[0].mode }))
      return submit(
        'rules',
        selected.map(({ to, mode }) => {
          const d = decisions.find((d) => d.to === to)
          const candidate = d?.candidates.find((c) => c.valid && c.mode === mode)
          if (!candidate || !d?.from) throw Error('Unknown rule choice')
          return { from: d.from, to, mode, value: candidate.value, reason: mode }
        }),
      )
    },
    /** One scoped generation per requested field, one review for the complete composition. */
    async compose(
      parts: readonly { to: string; instruction?: string; usePreference?: boolean }[],
      generate: PartGenerator,
      signal?: { readonly aborted: boolean },
    ) {
      check(signal)
      const plan = planParts(parts)
      const suggestions: Suggestion[] = []
      for (const { field, example, instruction, preferred } of plan) {
        check(signal)
        if (preferred) {
          if (preferred.value === field.value) continue
          suggestions.push({ from: example.id, to: field.id, ...preferred })
          continue
        }
        const { value, reason } = await generate(clone({ field, example, instruction }), signal)
        check(signal)
        if (
          typeof value !== typeof field.value ||
          (typeof value === 'string' && value.length > 65536) ||
          typeof reason !== 'string' ||
          !reason.trim() ||
          reason.length > 1000
        )
          throw Error('Invalid model output')
        suggestions.push({ from: example.id, to: field.id, value, reason })
      }
      return submit('composition', suggestions)
    },
    /** Share a single brief across text slots. Only shape and explicitly supplied terms leave the host. */
    async composeText(spec: TextBrief, generate: TextGenerator, signal?: { readonly aborted: boolean }) {
      check(signal)
      const entries = Object.entries(spec.fields)
      const snapshot = (terms?: readonly string[]) => {
        if (terms === undefined) return
        if (!Array.isArray(terms)) throw Error('Invalid text terms')
        return [...terms]
      }
      const snapshotChecks = (checks: TextSlot['checks']) => {
        if (checks === undefined) return
        if (!Array.isArray(checks) || checks.length > 16) throw Error('Invalid text checks')
        return Array.from(checks, (item) => {
          const { test, hint } = item ?? {}
          if (
            typeof test !== 'function' ||
            typeof hint !== 'string' ||
            !hint.trim() ||
            hint.length > 256
          )
            throw Error('Invalid text check')
          return { test, hint }
        })
      }
      const request = { ...spec, exclude: snapshot(spec.exclude) }
      const plan = planParts([
        ...entries.map(([, slot]) => ({ to: slot.to })),
        ...(spec.preferences ?? []).map((to) => ({ to, usePreference: true })),
      ])
      const slots = entries.map(([key, rules], i) => {
        const { field, example } = plan[i]
        if (field.choices || typeof field.value !== 'string' || typeof example.value !== 'string')
          throw Error('Expected a text match')
        return {
          key,
          current: field.value,
          sample: example.value,
          before: String(example.before),
          rules: {
            ...rules,
            checks: snapshotChecks(rules.checks),
            include: snapshot(rules.include),
            anyOf: snapshot(rules.anyOf),
            avoid: snapshot(rules.avoid),
          },
        }
      })
      const suggestions: Suggestion[] = []
      for (const { preferred, field, example } of plan.slice(entries.length)) {
        if (!preferred) throw Error('No eligible preference: ' + field.id)
        if (preferred.value !== field.value)
          suggestions.push({ from: example.id, to: field.id, ...preferred })
      }
      const { generateText } = await import('./writing.js')
      const output = await generateText(slots, request, generate, () => check(signal), signal)
      check(signal)
      slots.forEach(({ key }, i) => {
        const { example, field } = plan[i]
        suggestions.push({
          from: example.id,
          to: field.id,
          value: output.get(key)!,
          reason: 'Adapted ' + key,
        })
      })
      return submit('composition', suggestions)
    },
    async reason(model: IntentModel, instruction = '', signal?: { readonly aborted: boolean }) {
      check(signal)
      const result = await model(
        clone({ examples, targets, fields: ctx.fields, changes: ctx.changes, decisions, instruction }),
        signal,
      )
      check(signal)
      if (typeof result !== 'string' || result.length > 65536) throw Error('Invalid model output')
      const data = JSON.parse(result)
      if (!Array.isArray(data?.edits) || Object.keys(data).length !== 1 || data.edits.length > 100)
        throw Error('Invalid model output')
      const suggestions = data.edits.map((e: Suggestion) => {
        if (!e || Object.keys(e).sort().join(',') !== 'from,reason,to,value')
          throw Error('Invalid model edit')
        return { from: e.from, to: e.to, value: e.value, reason: e.reason }
      })
      return submit('model', suggestions)
    },
  }
}
