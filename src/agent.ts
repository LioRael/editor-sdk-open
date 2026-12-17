import { inferLatest } from './inference.js'
import { demonstrate, type Demonstration, type Transfer } from './demonstration.js'
import { access } from './access.js'
import type { Action, Edit, Field, Session, View, ViewRef } from './index.js'
import { action } from './actions.js'

type Assignment = Pick<Field, 'value' | 'choices' | 'min' | 'max' | 'valid'> & {
  to?: string | readonly string[]
  required?: boolean
}

/** Map public parameters to explicitly chosen fields. Omit to for identical names. */
export function assign<const P extends Record<string, Assignment>>(
  name: string,
  description: string,
  fields: P,
): ReturnType<typeof action<P, string>> {
  const bindings = new Map<string, string>()
  const parameters = Object.fromEntries(
    Object.entries(fields).map(([key, { to = key, value, choices, min, max, valid, required }]) => {
      const ids = typeof to === 'string' ? [to] : to
      if (!Array.isArray(ids) || !ids.length) throw Error('Expected assignment targets')
      for (const id of ids) {
        if (typeof id !== 'string' || !id || bindings.has(id))
          throw Error('Invalid or duplicate assignment target')
        bindings.set(id, key)
      }
      return [key, { value, choices, min, max, valid, required }]
    }),
  )
  if (!bindings.size) throw Error('Expected assignment fields')
  return action({ name, description, targets: [...bindings.keys()], parameters }, (input) =>
    Object.fromEntries(Array.from(bindings, ([id, key]) => [id, input[key]])),
  )
}

/** Derive a named-action connection from declared dependencies. No direct writes. */
export function expose(
  editor: Session,
  name: string,
  actions: readonly Action[],
  context?: View,
): ReturnType<typeof connect> {
  const ids = new Set(actions.flatMap((a) => a.targets))
  for (const id of context?.targets ?? []) ids.add(id)
  return connect(editor, name, [...ids], {
    writable: [],
    actions,
    views: context ? [context] : [],
    requiredView: context?.name,
  })
}

export type EditingContract = {
  requiredView?: string
  views?: readonly View[]
  actions?: readonly Action[]
  writable?: readonly string[]
}

// Reconnecting to a live session must not recycle a previous view reference.
const viewVersions = new WeakMap<Session, number>()
const contractVersions = new WeakMap<Session, number>()
function nextContract(s: Session) {
  const version = (contractVersions.get(s) ?? 0) + 1
  contractVersions.set(s, version)
  return version
}

// Host owns the controller. Only the scoped tools cross the transport.
export function connect(
  s: Session,
  name: string,
  scope: readonly string[],
  options: EditingContract = {},
) {
  let sequence = 0
  return createConnection(s, name, scope, options, () => ++sequence)
}

/** @internal */
export function createConnection(
  s: Session,
  name: string,
  scope: readonly string[],
  options: EditingContract,
  nextKey: () => number,
) {
  let { requiredView } = options
  let generation = nextContract(s)
  let contextEpoch = 0
  const rights = access(s, name, scope, options.writable)
  const { authorize, inspect } = rights
  function indexActions(list: readonly Action[] = []) {
    const result = new Map(list.map((a) => [a.name, a]))
    if (result.size !== list.length) throw Error('Duplicate action name')
    return result
  }
  let actions = indexActions(options.actions)
  function exposed(a: Pick<Action, 'targets'>) {
    return !rights.paused && a.targets.every((id) => rights.allows(id) && s.has(id))
  }
  // Session versions increase globally. Any changed dependency exceeds the previous maximum.
  type Registered = { view: View; revision: number; version: number; issued: boolean }
  let views = new Map<string, Registered>()
  function setViews(next: readonly View[], replace = false) {
    const registry = new Map<string, Registered>()
    for (const view of next) {
      if (registry.has(view.name)) throw Error('Duplicate view name')
      const old = views.get(view.name)
      registry.set(
        view.name,
        !replace && old?.view === view ? old : { view, revision: -1, version: 0, issued: false },
      )
    }
    views = registry
  }
  setViews(options.views ?? [])
  function resolve(name: string) {
    const item = views.get(name)
    if (!item || !exposed(item.view)) throw Error('Access denied')
    let revision = 0
    for (const id of item.view.targets) revision = Math.max(revision, s.version(id))
    if (item.revision !== revision) {
      item.revision = revision
      item.issued = false
      item.version = (viewVersions.get(s) ?? 0) + 1
      viewVersions.set(s, item.version)
    }
    return item
  }
  function requireView({ name, version }: ViewRef) {
    const item = resolve(name)
    if (!item.issued || item.version !== version) throw Error('View conflict: ' + name)
    return { name, version }
  }
  function available(a: Action) {
    if (!exposed(a) || (a.available && !a.available(s))) return false
    if (requiredView === undefined) return true
    const item = views.get(requiredView)
    return !!item && exposed(item.view)
  }
  function contract(name: string) {
    const a = actions.get(name)
    if (!a || !available(a)) throw Error('Access denied')
    return {
      name: a.name,
      description: a.description,
      parameters: a.parameters,
      demonstration: a.demonstration,
      requiredView,
      targets: a.targets.map((id) => ({ id, version: s.version(id), contract: generation })),
    }
  }
  type Decision = Readonly<{
    status: 'accepted' | 'rejected'
    revision: number
    accepted: readonly string[]
  }>
  const decisions = new Map<number, Decision>()
  function decide(key: number, accepted: string[]) {
    drafts.delete(key)
    decisions.set(
      key,
      Object.freeze({
        status: accepted.length ? 'accepted' : 'rejected',
        revision: s.revision,
        accepted: Object.freeze(accepted),
      }),
    )
    if (decisions.size > 64) decisions.delete(decisions.keys().next().value!)
  }
  const drafts = new Map<
    number,
    {
      feedback?: (accepted: boolean) => void
      sample?: Demonstration
      basedOn?: ViewRef
      revoked?: Set<string>
      edits: readonly Edit[]
      dependencies?: readonly { id: string; version: number }[]
    }
  >()
  function propose(
    edits: readonly Edit[],
    dependencies?: readonly { id: string; version: number }[],
    context?: ViewRef,
    sample?: Demonstration,
  ) {
    if (requiredView !== undefined && context?.name !== requiredView)
      throw Error('Required view missing')
    const basedOn = context === undefined ? undefined : requireView(context)
    if (!Array.isArray(edits) || !edits.length || edits.length > 100 || drafts.size >= 32)
      throw Error('Invalid proposal size')
    const clean = edits.map(({ id, value, version }) => {
      if (dependencies && !dependencies.some((target) => target.id === id))
        throw Error('Undeclared target: ' + id)
      if (!dependencies && !rights.writable(id)) throw Error('Direct editing denied')
      return Object.freeze({ id: authorize(id), value, version })
    })
    const changes = s.preview(clean)
    if (!changes.length) throw Error('No changes')
    const key = nextKey()
    drafts.set(key, { edits: Object.freeze(clean), dependencies, basedOn, sample })
    return { key, changes }
  }
  function draft(key: number, ids?: readonly string[]) {
    const record = drafts.get(key)
    if (!record) throw Error('Unknown proposal')
    if (record.basedOn) requireView(record.basedOn)
    if (record.sample) {
      for (const { id, afterVersion } of record.sample.changes) {
        if (record.revoked?.has(id)) throw Error('Access denied')
        if (inspect(id).version !== afterVersion) throw Error('Stale demonstration: ' + id)
      }
    }
    if (record.dependencies) {
      if (record.revoked) throw Error('Access denied')
      if (
        ids &&
        record.edits.some((e) => !ids.includes(e.id) && s.has(e.id) && s.read(e.id) !== e.value)
      )
        throw Error('Action requires a complete decision')
      for (const { id, version } of record.dependencies)
        if (inspect(id).version !== version) throw Error('Conflict: ' + id)
    }
    const edits = record.edits.filter((e) => !ids || ids.includes(e.id))
    for (const { id } of edits) {
      if (record.revoked?.has(id)) throw Error('Access denied')
      authorize(id)
    }
    return edits
  }
  const tools = {
    ...rights.tools,
    contract() {
      if (rights.paused) throw Error('Access denied')
      return { version: generation, requiredView }
    },
    decision(key: number) {
      if (rights.paused) throw Error('Access denied')
      if (drafts.has(key)) return { status: 'pending' } as const
      const result = decisions.get(key)
      if (!result) throw Error('Unknown proposal')
      return { ...result, accepted: result.accepted.filter((id) => rights.allows(id)) }
    },
    propose: (edits: readonly Edit[], basedOn?: ViewRef) => propose(edits, undefined, basedOn),
    views(offset = 0, target?: string) {
      const list: (Pick<View, 'name' | 'description' | 'mediaType'> & { required: boolean })[] = []
      for (const { view } of views.values()) {
        if ((target === undefined || view.targets.includes(target)) && exposed(view) && offset-- <= 0) {
          const { name, description, mediaType } = view
          list.push({ name, description, mediaType, required: requiredView === name })
          if (list.length === 20) break
        }
      }
      return list
    },
    readView(name: string, since?: number) {
      const item = resolve(name)
      const { view, version } = item
      if (item.issued && since === version) return { name, version, unchanged: true } as const
      const content = view.read(s)
      if (resolve(name).version !== version) throw Error('View conflict: ' + name)
      item.issued = true
      return { name, version, mediaType: view.mediaType, content, unchanged: false } as const
    },
    actions(offset = 0, target?: string) {
      const list: string[] = []
      for (const a of actions.values()) {
        if ((target === undefined || a.targets.includes(target)) && available(a) && offset-- <= 0)
          list.push(a.name)
        if (list.length === 20) break
      }
      return list
    },
    inspectAction: contract,
    proposeAction(
      name: string,
      input: unknown,
      versions: readonly { id: string; version: number; contract: number }[],
      basedOn?: ViewRef,
    ) {
      const { targets, demonstration } = contract(name)
      if (
        !Array.isArray(versions) ||
        versions.length !== targets.length ||
        targets.some(
          ({ id, version }, i) =>
            versions[i]?.id !== id ||
            versions[i]?.version !== version ||
            versions[i]?.contract !== generation,
        )
      )
        throw Error('Conflict: ' + name)
      return propose(actions.get(name)!.plan(s, input), targets, basedOn, demonstration)
    },
    inferRepeat(targets: readonly string[] = rights.selection) {
      if (rights.paused) throw Error('Access denied')
      if (!Array.isArray(targets) || targets.length > 100) throw Error('Invalid inference targets')
      for (const id of targets) authorize(id)
      const report = inferLatest(s, targets, rights.allows, rights.writable)
      return { ...report, mappings: report.mappings.map((m) => ({ ...m, contract: generation })) }
    },
    /** Replay actual human changes using only explicitly writable destinations. */
    proposeRepeat(
      revision: number,
      mappings: readonly (Transfer & { version: number; contract?: number })[],
      basedOn?: ViewRef,
    ) {
      if (!Array.isArray(mappings) || !mappings.length || mappings.length > 100)
        throw Error('Invalid demonstration size')
      for (const { from, to, version, support, contract } of mappings) {
        if (contract !== undefined && contract !== generation) throw Error('Conflict: contract')
        if (support !== undefined) {
          if (!Array.isArray(support) || support.length > 100) throw Error('Invalid support')
          for (const id of support) authorize(id)
        }
        authorize(from)
        authorize(to)
        if (!rights.writable(to)) throw Error('Direct editing denied')
        if (s.version(from) !== revision || s.version(to) !== version)
          throw Error('Conflict: demonstration')
      }
      const repeat = demonstrate(s, { name: 'repeat', description: 'Repeat human edit', mappings })
      return propose(repeat.plan(s), undefined, basedOn, repeat.demonstration)
    },
    verifyDecision(key: number) {
      if (rights.paused) throw Error('Access denied')
      const decision = decisions.get(key)
      if (decision?.status !== 'accepted') throw Error('Expected accepted decision')
      return decision.accepted.filter(rights.allows).map((id) => {
        const version = s.has(id) ? s.version(id) : null
        return { id, version, unchanged: version === decision.revision }
      })
    },
    verify(edit: Edit) {
      const c = inspect(edit.id)
      return { matches: c.value === edit.value, version: c.version }
    },
    demonstration(name?: string) {
      if (name !== undefined)
        return (contract(name).demonstration?.changes ?? []).map((c) => ({
          ...c,
          current: inspect(c.id),
        }))
      const last = s.last
      if (rights.paused || last?.origin !== 'human') return []
      return last.changes
        .filter((c) => rights.allows(c.id) && s.has(c.id) && s.version(c.id) === last.revision)
        .map((c) => ({ ...c, current: inspect(c.id) }))
    },
  }
  return {
    tools,
    name,
    /** Host-only snapshot for optional inference adapters. */
    intentContext(ids: readonly string[], basedOn?: ViewRef) {
      if (!ids.length || ids.length > 100 || new Set(ids).size !== ids.length)
        throw Error('Invalid context')
      const last = s.last
      if (!last || last.origin !== 'human') throw Error('Expected a human demonstration')
      const epoch = contextEpoch
      const basis = basedOn && requireView(basedOn)
      if (requiredView !== undefined && basis?.name !== requiredView)
        throw Error('Required view missing')
      const fields = ids.map(rights.tools.inspect)
      const dependencies = fields.map(({ id, version }) => Object.freeze({ id, version }))
      const selected = new Set(ids)
      const changes = last.changes
        .filter((c) => selected.has(c.id))
        .map((c) => {
          if (c.nativeOnly || s.version(c.id) !== last.revision)
            throw Error('Stale or native-only change')
          return Object.freeze({ ...c, afterVersion: last.revision })
        })
      if (!changes.length) throw Error('Missing human changes')
      function check() {
        if (contextEpoch !== epoch || rights.paused || s.last !== last)
          throw Error('Stale intent context')
        if (basis) requireView(basis)
        for (const { id, version } of dependencies)
          if (inspect(id).version !== version) throw Error('Conflict: ' + id)
      }
      return {
        fields,
        changes: Object.freeze(changes),
        check,
        submit(
          edits: readonly Edit[],
          graph: NonNullable<Demonstration['graph']>,
          feedback?: (accepted: boolean) => void,
        ) {
          check()
          for (const { id } of edits)
            if (!rights.writable(id) || changes.some((c) => c.id === id))
              throw Error('Direct editing denied')
          const sample = Object.freeze({
            revision: last.revision,
            changes,
            mappings: Object.freeze([]),
            graph,
          })
          const request = propose(edits, dependencies, basis, sample)
          drafts.get(request.key)!.feedback = feedback
          return request
        },
      }
    },
    setViews(next: readonly View[]) {
      setViews(next)
      contextEpoch++
    },
    /** Replace all grants inside the existing read scope. Omitted writes default to none. */
    setContract(next: EditingContract) {
      const indexed = indexActions(next.actions)
      const writable = new Set(next.writable ?? [])
      const required = next.requiredView
      if (required !== undefined && !next.views?.some((v) => v.name === required))
        throw Error('Missing required view')
      setViews(next.views ?? [], true)
      actions = indexed
      rights.setWritable(writable)
      requiredView = required
      contextEpoch++
      generation = nextContract(s)
      for (const key of drafts.keys()) decide(key, [])
      return generation
    },
    setScope(next: readonly string[]) {
      rights.setScope(next)
      contextEpoch++
      for (const item of views.values()) if (!exposed(item.view)) item.revision = -1
      for (const record of drafts.values()) {
        for (const { id } of [
          ...(record.dependencies ?? record.edits),
          ...(record.sample?.changes ?? []),
        ])
          if (!rights.allows(id)) (record.revoked ??= new Set()).add(id)
      }
    },
    get selection() {
      return rights.selection
    },
    get paused() {
      return rights.paused
    },
    revoke() {
      rights.revoke()
      drafts.clear()
      decisions.clear()
    },
    pause(value = true) {
      rights.pause(value)
      contextEpoch++
    },
    demonstration(key: number) {
      draft(key)
      return drafts.get(key)!.sample
    },
    context(key: number) {
      const record = drafts.get(key)
      if (!record) throw Error('Unknown proposal')
      if (!record.basedOn) return
      requireView(record.basedOn)
      return tools.readView(record.basedOn.name)
    },
    review(key: number, ids?: readonly string[]) {
      const edits = draft(key, ids)
      return s.preview(edits)
    },
    reject(key: number) {
      if (!drafts.has(key)) return false
      const feedback = drafts.get(key)?.feedback
      decide(key, [])
      feedback?.(false)
      return true
    },
    accept(key: number, ids?: readonly string[]) {
      const edits = draft(key, ids)
      if (!edits.length) throw Error('Empty decision')
      const feedback = drafts.get(key)?.feedback
      const receipt = s.commit(edits, 'agent/' + name)
      decide(key, receipt?.changes.map((c) => c.id) ?? [])
      if (receipt) feedback?.(true)
      return receipt
    },
  }
}
