import {
  createSession,
  type Change,
  type Field,
  type Value,
  type Constraint,
  type Edit,
  type Receipt,
} from './session.js'

type Reader<State> = {
  read: (state: State) => Value
  /** Stable immutable token for native edits that leave the scalar unchanged. */
  track?: (state: State) => unknown
}
type Binding<State> = Omit<Field, 'value'> & Reader<State>
export type Snapshot<Name extends string, State> = Readonly<{
  name: Name
  state: State
  version: number
}>
export type Engine<State> = {
  initial: State
  fields: Record<string, Field>
  project: (state: unknown, id: string) => Value
  reduce: (state: unknown, changes: readonly Change[]) => State
}

// Compile local readers once without exposing them to inspection or agent tools.
const compiled = new WeakMap<Engine<unknown>, ReadonlyMap<string, Reader<unknown>>>()

/** Each reducer receives local IDs and returns a new native snapshot. */
export function engine<State>(
  initial: State,
  bindings: Record<string, Binding<State>>,
  reduce: (state: State, changes: readonly Change[]) => State,
): Engine<State> {
  const readers = new Map<string, Reader<unknown>>()
  const fields = Object.fromEntries(
    Object.entries(bindings).map(([id, { read, track, ...field }]) => {
      readers.set(id, { read, track } as Reader<unknown>)
      return [id, { ...field, value: read(initial) }]
    }),
  )
  const adapter: Engine<State> = {
    initial,
    fields,
    project: (state, id) => readers.get(id)!.read(state),
    reduce: (state, changes) => reduce(state as State, changes),
  }
  compiled.set(adapter, readers)
  return adapter
}

/** @internal */
export function checkRoundTrip(adapter: Engine<unknown>, state: unknown, decoded: unknown) {
  const readers = compiled.get(adapter)
  for (const key of Object.keys(adapter.fields)) {
    const track = readers?.get(key)?.track
    if (
      adapter.project(state, key) !== adapter.project(decoded, key) ||
      (track && !Object.is(track(state), track(decoded)))
    )
      throw Error('Lossy history projection: ' + key)
  }
}

// Only this reducer can prove that each edit touches exactly one projection.
const isolated = new WeakSet<Engine<unknown>>()
export function keyedMap(source: string, initial: ReadonlyMap<string, Value>) {
  const adapter = engine<ReadonlyMap<string, Value>>(
    new Map(initial),
    Object.fromEntries(
      [...initial.keys()].map((key) => [
        key,
        { source, read: (m: ReadonlyMap<string, Value>) => m.get(key)! },
      ]),
    ),
    (state, changes) => {
      const next = new Map(state)
      for (const change of changes) next.set(change.id, change.value)
      return next
    },
  )
  isolated.add(adapter)
  Object.freeze(adapter.fields)
  return Object.freeze(adapter)
}

type EnginesByName = Record<string, Engine<unknown>>
export type Writes<Engines extends EnginesByName> = {
  readonly [K in keyof Engines]?: Readonly<{
    before: Engines[K]['initial']
    after: Engines[K]['initial']
  }>
}

export function federate<const Engines extends EnginesByName>(
  engines: Engines,
  options?:
    | Constraint
    | {
        check?: Constraint
        historyLimit?: number
        /** Commit all changed engines in one synchronous storage transaction. */
        persist?: (
          writes: Writes<NoInfer<Engines>>,
          mode: 'edit' | 'undo' | 'redo',
          receipt: Receipt,
        ) => boolean
      },
) {
  const { check, persist, historyLimit } =
    typeof options === 'function' ? { check: options } : (options ?? {})
  if (historyLimit !== undefined && (!Number.isSafeInteger(historyLimit) || historyLimit < 1))
    throw Error('Invalid history limit')
  type Name = keyof Engines & string
  type State<N extends Name> = Engines[N]['initial']
  const fields: Record<string, Field> = Object.create(null)
  type Projection = Reader<unknown> & { name: string; key: string; id: string }
  const owners = new Map<string, Projection>()
  const slots = new Map<
    string,
    { adapter: Engine<unknown>; state: unknown; version: number; projections: Projection[] }
  >()
  for (const [name, adapter] of Object.entries(engines)) {
    if (!name || name.includes('.')) throw Error('Invalid engine name: ' + name)
    const projections: Projection[] = []
    const readers = compiled.get(adapter)
    slots.set(name, { adapter, state: adapter.initial, version: 0, projections })
    for (const [key, field] of Object.entries(adapter.fields)) {
      const id = name + '.' + key
      const { read, track } = readers?.get(key) ?? {
        read: (state: unknown) => adapter.project(state, key),
        track: undefined,
      }
      const projection = { name, key, id, read, track }
      projections.push(projection)
      owners.set(id, projection)
      fields[id] = field
    }
  }
  function slot(name: string) {
    const found = slots.get(name)
    if (!found) throw Error('Unknown engine: ' + name)
    return found
  }
  let adopted: { states: Map<string, unknown>; touched: Set<string> } | undefined
  const s = createSession(
    fields,
    check,
    (changes, bindings) => {
      if (bindings)
        for (const id of [...bindings.added, ...bindings.removed]) {
          if (slots.has(id.split('.')[0])) throw Error('Engine owns binding: ' + id)
        }
      const batches = new Map<string, Change[]>()
      for (const change of changes) {
        const owner = owners.get(change.id)
        if (!owner) continue
        const group = batches.get(owner.name) ?? []
        group.push(Object.freeze({ ...change, id: owner.key }))
        batches.set(owner.name, group)
      }
      if (!batches.size) return
      const prepared = Array.from(batches, ([name, batch]) => {
        const entry = slot(name)
        const { adapter, state } = entry
        // Adoption already compared every reader before preparing the session edits.
        if (adopted?.states.has(name)) return { name, entry, state, next: adopted.states.get(name) }
        const next = adapter.reduce(state, Object.freeze(batch))
        if (next && typeof (next as { then?: unknown }).then === 'function')
          throw Error('Expected synchronous engine: ' + name)
        const expected = new Map(batch.map((c) => [c.id, c.value]))
        const verify = isolated.has(adapter)
          ? batch.map((c) => owners.get(name + '.' + c.id)!)
          : entry.projections
        for (const { key, id, read, track } of verify) {
          const current = s.read(id)
          if (read(state) !== current) throw Error('Native state mutated: ' + id)
          const target = expected.get(key)
          if (
            read(next) !== (target ?? current) ||
            (target === undefined && track && !Object.is(track(state), track(next)))
          )
            throw Error('Projection mismatch: ' + id)
        }
        return { name, entry, state, next }
      })
      return (mode, receipt) => {
        const forward = mode !== 'undo'
        if (persist) {
          const writes = Object.create(null)
          for (const { name, entry, state, next } of prepared)
            writes[name] = Object.freeze({ before: entry.state, after: forward ? next : state })
          if (persist(Object.freeze(writes), mode, receipt) !== true)
            throw Error('Storage rejected transaction')
        }
        for (const { entry, state, next } of prepared) {
          entry.state = forward ? next : state
          entry.version = receipt.revision
        }
      }
    },
    (id) => adopted?.touched.has(id) ?? false,
    historyLimit,
  )
  function snapshot<N extends Name>(name: N) {
    const { state, version } = slot(name)
    return { name, state: state as State<N>, version } as const
  }
  // Accept an already-computed native transaction at a semantic boundary.
  function adopt<N extends Name>(base: Snapshot<N, NoInfer<State<N>>>, next: NoInfer<State<N>>) {
    return adoptAll([{ base, next } as Update])
  }
  type Update = { [K in Name]: { base: Snapshot<K, State<K>>; next: State<K> } }[Name]
  /** Adopt several already-computed native states as one transaction. */
  function adoptAll(updates: readonly Update[], origin = 'human') {
    const states = new Map<string, unknown>()
    const changes: Edit[] = []
    const touched = new Set<string>()
    for (const { base, next } of updates) {
      const { projections, state, version } = slot(base.name)
      if (state !== base.state || version !== base.version || adopted || states.has(base.name))
        throw Error('Stale or duplicate native snapshot: ' + base.name)
      if (next && typeof (next as { then?: unknown }).then === 'function')
        throw Error('Expected synchronous engine: ' + base.name)
      states.set(base.name, next)
      for (const { id, read, track } of projections) {
        const current = s.read(id)
        if (read(state) !== current) throw Error('Native state mutated: ' + id)
        const value = read(next)
        if (value === current) {
          if (!track || Object.is(track(state), track(next))) continue
          touched.add(id)
        }
        changes.push(s.edit(id, value))
      }
    }
    if (!changes.length) return
    adopted = { states, touched }
    try {
      return s.commit(changes, origin)
    } finally {
      adopted = undefined
    }
  }
  return Object.assign(s, { snapshot, adopt, adoptAll })
}

type Span = readonly [number, number]
type Document = { text: string; spans: Readonly<Record<string, Span>> }
/** Explicit UTF-16 ranges only. Unbound source slices are copied verbatim. */
export function sourceText(source: string, text: string, ranges: Readonly<Record<string, Span>>) {
  const ordered = Object.entries(ranges).sort((a, b) => a[1][0] - b[1][0])
  let end = 0
  const fields: Record<string, Binding<Document>> = Object.create(null)
  const spans: Record<string, Span> = Object.create(null)
  for (const [key, [a, b]] of ordered) {
    if (!Number.isSafeInteger(a) || !Number.isSafeInteger(b) || a < end || b < a || b > text.length)
      throw Error('Invalid source range: ' + key)
    end = b
    spans[key] = Object.freeze([a, b])
    fields[key] = { source, read: (doc) => doc.text.slice(...doc.spans[key]) }
  }
  return engine<Document>(
    Object.freeze({ text, spans: Object.freeze(spans) }),
    fields,
    (doc, changes) => {
      const updates = new Map(changes.map((c) => [c.id, c.value]))
      const next: Record<string, Span> = Object.create(null)
      let cursor = 0,
        output = ''
      for (const [id] of ordered) {
        const [a, b] = doc.spans[id]
        output += doc.text.slice(cursor, a)
        const start = output.length
        output += updates.get(id) ?? doc.text.slice(a, b)
        next[id] = Object.freeze([start, output.length])
        cursor = b
      }
      return Object.freeze({ text: output + doc.text.slice(cursor), spans: Object.freeze(next) })
    },
  )
}
