export type Value = number | string | boolean
export type Field = {
  source: string
  role?: string
  unit?: string
  intentGroup?: string
  value: Value
  min?: number
  max?: number
  choices?: readonly Value[]
  valid?: (value: Value) => boolean
  readonly?: boolean
}
export type Edit = Readonly<{ id: string; value: Value; version: number }>
export type Change = Edit & { readonly before: Value; readonly nativeOnly?: true }
export type BindingChange = Readonly<{ added: readonly string[]; removed: readonly string[] }>
export type Receipt = Readonly<{
  revision: number
  origin: string
  changes: readonly Change[]
  bindings?: BindingChange
}>
type Listener = (receipt: Receipt) => void

/** @internal */
export function validate(field: Omit<Field, 'source'>, value: Value, id: string) {
  if (
    typeof field.value !== typeof value ||
    !['number', 'boolean', 'string'].includes(typeof value) ||
    (typeof value === 'number' &&
      (!Number.isFinite(value) ||
        value < (field.min ?? -Infinity) ||
        value > (field.max ?? Infinity))) ||
    (field.choices && !field.choices.includes(value)) ||
    (field.valid && !field.valid(value))
  )
    throw Error('Invalid value: ' + id)
}

export type Constraint = (
  read: (id: string) => Value,
  changed: readonly string[],
  bindings?: BindingChange,
) => void
export function session(fields: Record<string, Field>, check?: Constraint) {
  return createSession(fields, check)
}

// Engine snapshots are prepared before the session publishes a revision.
type Swap = (mode: 'edit' | 'undo' | 'redo', receipt: Receipt) => void
/** @internal */
export function createSession(
  fields: Record<string, Field>,
  check?: Constraint,
  stage?: (changes: readonly Change[], bindings?: BindingChange) => Swap | undefined,
  nativeOnly?: (id: string) => boolean,
  historyLimit = Infinity,
) {
  const snapshots = stage ? new WeakMap<Receipt, Swap>() : undefined
  function makeCell(id: string, field: Field) {
    validate(field, field.value, id)
    return {
      ...field,
      choices: field.choices && Object.freeze([...field.choices]),
      version: 0,
      locked: false,
    }
  }
  type Cell = ReturnType<typeof makeCell>
  type Layout = { add: Map<string, Cell>; remove: Map<string, Cell> }
  const layouts = new WeakMap<Receipt, Layout>()
  const cells = new Map(Object.entries(fields).map(([id, field]) => [id, makeCell(id, field)]))
  const cell = (id: string) => {
    const c = cells.get(id)
    if (!c) throw Error('Unknown target: ' + id)
    return c
  }
  const read = (id: string) => cell(id).value
  check?.(read, [...cells.keys()])
  const undo: Receipt[] = [],
    redo: Receipt[] = []
  const all = new Set<Listener>(),
    local = new Map<string, Set<Listener>>()
  let revision = 0,
    busy = false
  function inspect(id: string) {
    const { valid, ...data } = cell(id)
    return { id, ...data }
  }
  function edit(id: string, value: Value): Edit {
    return { id, value, version: cell(id).version }
  }
  function prepare(
    edits: readonly Edit[],
    layout?: Layout,
    bindings?: BindingChange,
    restoring = false,
  ) {
    const pending = new Map<string, Value>(),
      changes: Change[] = []
    for (const { id, version, value } of edits) {
      if (layout?.remove.has(id)) throw Error('Removed target: ' + id)
      const c = cell(id)
      if (c.locked || c.readonly) throw Error('Protected: ' + id)
      if (c.version !== version || pending.has(id)) throw Error('Conflict: ' + id)
      validate(c, value, id)
      pending.set(id, value)
      if (c.value !== value) changes.push(Object.freeze({ id, version, value, before: c.value }))
      else if (restoring || nativeOnly?.(id))
        changes.push(Object.freeze({ id, version, value, before: c.value, nativeOnly: true as const }))
    }
    check?.(
      (id) => {
        if (layout?.remove.has(id)) throw Error('Removed target: ' + id)
        return pending.get(id) ?? layout?.add.get(id)?.value ?? read(id)
      },
      Object.freeze([...pending.keys()]),
      bindings,
    )
    return Object.freeze(changes)
  }
  function transact(
    edits: readonly Edit[],
    origin = 'human',
    mode: 'edit' | 'undo' | 'redo' = 'edit',
    layout?: Layout,
    restore?: Swap,
  ) {
    if (busy) throw Error('Reentrant transaction')
    busy = true
    try {
      let bindings: BindingChange | undefined
      if (layout) {
        for (const id of layout.remove.keys()) {
          const target = cell(id)
          if (target.locked || target.readonly) throw Error('Protected: ' + id)
        }
        for (const [id, f] of layout.add) {
          if (f.readonly) throw Error('Cannot undo a read-only binding: ' + id)
          if (cells.has(id)) throw Error('Duplicate target: ' + id)
        }
        bindings = Object.freeze({
          added: Object.freeze([...layout.add.keys()]),
          removed: Object.freeze([...layout.remove.keys()]),
        })
      }
      const changes = prepare(edits, layout, bindings, mode !== 'edit')
      if (!changes.length && !bindings) return
      const swap = mode === 'edit' ? stage?.(changes, bindings) : restore
      const receipt: Receipt = Object.freeze({ origin, revision: revision + 1, changes, bindings })
      if (swap) {
        swap(mode, receipt)
        if (mode === 'edit') snapshots!.set(receipt, swap)
      }
      revision = receipt.revision
      const notify = new Set(all)
      if (layout) {
        layouts.set(receipt, layout)
        for (const id of layout.remove.keys()) {
          cells.delete(id)
          local.get(id)?.forEach((fn) => notify.add(fn))
        }
        for (const [id, c] of layout.add) {
          cells.set(id, { ...c, version: revision })
          local.get(id)?.forEach((fn) => notify.add(fn))
        }
      }
      for (const c of changes) {
        const target = cell(c.id)
        target.value = c.value
        target.version = revision
        local.get(c.id)?.forEach((fn) => notify.add(fn))
      }
      if (mode === 'edit') {
        undo.push(receipt)
        if (undo.length > historyLimit) undo.shift()
        redo.length = 0
      } else if (mode === 'undo') redo.push(undo.pop()!)
      else {
        // The applied edit has a fresh version but retains its original author.
        const applied = Object.freeze({ ...receipt, origin: redo.pop()!.origin })
        if (swap) snapshots!.set(applied, swap)
        if (layout) layouts.set(applied, layout)
        undo.push(applied)
      }
      for (const fn of notify) {
        try {
          fn(receipt)
        } catch (error) {
          // A failed diagnostic handler must not turn an accepted commit into a retry.
          try {
            errors(error)
          } catch {}
        }
      }
      return receipt
    } finally {
      busy = false
    }
  }
  let errors: (error: unknown) => void = () => {}
  function history(direction: 'undo' | 'redo') {
    const r = (direction === 'undo' ? undo : redo).at(-1)
    if (!r) return
    const layout = layouts.get(r)
    return transact(
      r.changes.map((c) => edit(c.id, direction === 'undo' ? c.before : c.value)),
      direction,
      direction,
      layout && direction === 'undo' ? { add: layout.remove, remove: layout.add } : layout,
      snapshots?.get(r),
    )
  }
  return {
    read,
    inspect,
    edit,
    preview(edits: readonly Edit[]) {
      if (busy) throw Error('Reentrant transaction')
      busy = true
      try {
        const changes = prepare(edits)
        stage?.(changes)
        return changes
      } finally {
        busy = false
      }
    },
    has: (id: string) => cells.has(id),
    version: (id: string) => cell(id).version,
    rebind(
      {
        add = {},
        remove = [],
        edits = [],
      }: {
        add?: Record<string, Field>
        remove?: readonly string[]
        edits?: readonly Edit[]
      },
      origin = 'human',
    ) {
      const added = new Map(Object.entries(add).map(([id, f]) => [id, makeCell(id, f)]))
      const removed = new Map(remove.map((id) => [id, { ...cell(id) }]))
      return transact(
        edits,
        origin,
        'edit',
        added.size || removed.size ? { add: added, remove: removed } : undefined,
      )
    },
    get revision() {
      return revision
    },
    get last() {
      return undo.at(-1)
    },
    get canUndo() {
      return !!undo.length
    },
    get canRedo() {
      return !!redo.length
    },
    discover(prefix = '', offset = 0, limit = 20) {
      const ids: string[] = []
      for (const id of cells.keys()) {
        if (ids.length >= Math.min(limit, 100)) break
        if (id.startsWith(prefix) && offset-- <= 0) ids.push(id)
      }
      return ids
    },
    commit: (edits: readonly Edit[], origin = 'human') => transact(edits, origin),
    undo: () => history('undo'),
    redo: () => history('redo'),
    lock(id: string, locked = true) {
      if (busy) throw Error('Busy')
      const c = cell(id)
      if (c.locked !== locked) {
        c.locked = locked
        c.version = ++revision
      }
    },
    onError(fn: (error: unknown) => void) {
      errors = fn
    },
    subscribe(fn: Listener, id?: string) {
      if (id) cell(id)
      const listeners = id ? (local.get(id) ?? new Set<Listener>()) : all
      if (id) local.set(id, listeners)
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
  }
}
export type Session = ReturnType<typeof session>
