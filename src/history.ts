import { checkRoundTrip, federate, type Engine } from './engines.js'
import type { Constraint } from './session.js'

/** The host supplies a lossless native format and reopens its explicit bindings. */
export function artifact<State>(
  current: string,
  open: (source: string) => Engine<State>,
  encode: (state: State) => string,
) {
  return { current, open, encode: (state: unknown) => encode(state as State) }
}

type Sources = Readonly<Record<string, string>>
type Patch = readonly [start: number, removed: number, insert: string]
type Entry = { origin: string; patches: Record<string, Patch>; targets: string[] }

// A single replacement per changed artifact keeps gaps and UTF-16 offsets exact.
function difference(before: string, after: string): Patch {
  let start = 0,
    end = 0
  const length = Math.min(before.length, after.length)
  while (start < length && before.charCodeAt(start) === after.charCodeAt(start)) start++
  while (
    end < length - start &&
    before.charCodeAt(before.length - 1 - end) === after.charCodeAt(after.length - 1 - end)
  )
    end++
  return [start, before.length - start - end, after.slice(start, after.length - end)]
}

function apply(base: Sources, entry: Entry): Sources {
  const out: Record<string, string> = Object.create(null)
  for (const [name, patch] of Object.entries(entry.patches)) {
    if (!Object.hasOwn(base, name) || !Array.isArray(patch) || patch.length !== 3)
      throw Error('Invalid history patch')
    const [start, removed, insert] = patch
    const value = base[name]
    if (
      !Number.isSafeInteger(start) ||
      start < 0 ||
      !Number.isSafeInteger(removed) ||
      removed < 0 ||
      start + removed > value.length ||
      typeof insert !== 'string'
    )
      throw Error('Invalid history range')
    out[name] = value.slice(0, start) + insert + value.slice(start + removed)
    if (out[name] === value) throw Error('Empty history patch')
  }
  return out
}
type Log = { format: 1; key: string; base: Sources; entries: Entry[]; cursor: number }
type Artifacts = Record<string, ReturnType<typeof artifact>>
type Engines<A extends Artifacts> = { [K in keyof A]: ReturnType<A[K]['open']> }

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

/** Resume fixed bindings from trusted storage. The host commits sources and history together. */
export function openHistory<const A extends Artifacts>(
  artifacts: A,
  options: {
    key: string
    history?: string
    limit?: number
    check?: Constraint
    save: (batch: { before: Sources; after: Sources; history: string }) => boolean
  },
) {
  const { key, limit = 100, check, save } = options
  const names = Object.keys(artifacts)
  if (!key || !names.length || !Number.isSafeInteger(limit) || limit < 1)
    throw Error('Invalid history options')
  const sources = Object.freeze(Object.fromEntries(names.map((name) => [name, artifacts[name].current])))
  let log: Log =
    options.history === undefined
      ? { format: 1, key, base: sources, entries: [], cursor: 0 }
      : JSON.parse(options.history)
  if (
    !record(log) ||
    log.format !== 1 ||
    log.key !== key ||
    !record(log.base) ||
    Object.keys(log.base).length !== names.length ||
    !Array.isArray(log.entries) ||
    log.entries.length > limit ||
    !Number.isSafeInteger(log.cursor) ||
    log.cursor < 0 ||
    log.cursor > log.entries.length
  )
    throw Error('Invalid history')
  function decode(name: string, source: string) {
    if (!Object.hasOwn(artifacts, name) || typeof source !== 'string')
      throw Error('Unknown history source: ' + name)
    const adapter = artifacts[name].open(source)
    if (artifacts[name].encode(adapter.initial) !== source) throw Error('Lossy history codec: ' + name)
    return adapter
  }
  const initial = Object.fromEntries(
    names.map((name) => [name, decode(name, log.base[name])]),
  ) as Engines<A>
  function reopen(name: string, source: string) {
    const adapter = decode(name, source)
    const fields = initial[name].fields
    if (
      Object.keys(fields).length !== Object.keys(adapter.fields).length ||
      Object.keys(fields).some((id) => !Object.hasOwn(adapter.fields, id))
    )
      throw Error('History bindings changed: ' + name)
    return adapter
  }
  for (const entry of log.entries) {
    if (
      !record(entry) ||
      typeof entry.origin !== 'string' ||
      !Array.isArray(entry.targets) ||
      !record(entry.patches) ||
      !Object.keys(entry.patches).length
    )
      throw Error('Invalid history entry')
  }
  let restoring = true
  let current: Sources = sources
  const editor = federate(initial, {
    historyLimit: limit,
    check(read, changed, bindings) {
      if (bindings) throw Error('History requires fixed bindings')
      check?.(read, changed)
    },
    persist(batch, mode, receipt) {
      if (restoring) return true
      const writes: Record<string, string> = Object.create(null)
      for (const [name, change] of Object.entries(batch)) {
        const text = artifacts[name].encode(change!.after)
        if (typeof text !== 'string' || text === current[name])
          throw Error('Unrecorded native change: ' + name)
        const roundTrip = reopen(name, text)
        checkRoundTrip(initial[name], change!.after, roundTrip.initial)
        writes[name] = text
      }
      const next = { ...log }
      if (mode === 'edit') {
        next.entries = log.entries.slice(0, log.cursor)
        const patches = Object.fromEntries(
          Object.entries(writes).map(([name, value]) => [name, difference(current[name], value)]),
        )
        next.entries.push({
          origin: receipt.origin,
          patches,
          targets: receipt.changes.map((c) => c.id).sort(),
        })
        if (next.entries.length > limit)
          next.base = { ...log.base, ...apply(log.base, next.entries.shift()!) }
        next.cursor = next.entries.length
      } else next.cursor += mode === 'undo' ? -1 : 1
      const after = Object.freeze({ ...current, ...writes })
      if (save({ before: current, after, history: JSON.stringify(next) }) !== true) return false
      current = after
      log = next
      return true
    },
  })
  let replay = log.base
  for (const entry of log.entries) {
    const { origin, targets } = entry
    const writes = apply(replay, entry)
    replay = { ...replay, ...writes }
    const updates = Object.entries(writes).map(([name, source]) => {
      const adapter = reopen(name, source)
      return { base: editor.snapshot(name), next: adapter.initial }
    })
    const restored = editor.adoptAll(updates, origin)
    if (
      !restored ||
      JSON.stringify(restored.changes.map((c) => c.id).sort()) !== JSON.stringify(targets)
    )
      throw Error('History targets changed')
    for (const [name, source] of Object.entries(writes))
      if (artifacts[name].encode(editor.snapshot(name).state) !== source)
        throw Error('History mismatch: ' + name)
  }
  for (let i = log.entries.length; i > log.cursor; i--) editor.undo()
  for (const name of names)
    if (artifacts[name].encode(editor.snapshot(name).state) !== sources[name])
      throw Error('History conflict: ' + name)
  restoring = false
  return editor
}
