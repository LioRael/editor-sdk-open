import { access } from './access.js'
import type { connect } from './agent.js'
import type { Edit, Session } from './index.js'

export type Peer = Readonly<{
  name: string
  role: 'human' | 'agent'
  selection: readonly string[]
}>
type Grants = NonNullable<Parameters<typeof connect>[3]>

/** One authoritative session. The host authenticates clients and owns every controller. */
export function collaborate(editor: Session, { ttlMs = 30000, now = Date.now } = {}) {
  if (!Number.isSafeInteger(ttlMs) || ttlMs <= 0) throw Error('Invalid presence lifetime')
  type Controller = Pick<
    ReturnType<typeof access>,
    'name' | 'paused' | 'pause' | 'revoke' | 'selection' | 'setScope' | 'tools'
  >
  type Member = {
    role: Peer['role']
    host: Controller
    expires: number
    scope: Set<string>
  }
  const loading = new Map<string, symbol>()
  const members = new Map<string, Member>()
  const listeners = new Set<() => void>()
  let proposal = 0
  let closed = false
  let queued = false
  function invalidate() {
    if (queued || !listeners.size) return
    queued = true
    queueMicrotask(() => {
      queued = false
      for (const fn of [...listeners]) {
        try {
          fn()
        } catch {
          /* Host listeners are independent. */
        }
      }
    })
  }
  function remove(member: Member) {
    if (members.get(member.host.name) !== member) return
    members.delete(member.host.name)
    member.host.revoke()
    invalidate()
  }
  function sweep() {
    const time = now()
    for (const member of members.values()) if (member.expires <= time) remove(member)
  }
  const unsubscribe = editor.subscribe((receipt) => {
    if (receipt.bindings?.removed.length) {
      for (const member of members.values()) {
        if (receipt.bindings.removed.some((id) => member.scope.has(id))) {
          member.scope = new Set([...member.scope].filter(editor.has))
          member.host.setScope([...member.scope])
        }
      }
    }
    invalidate()
  })
  function join(role: Peer['role'], host: Controller, scope: readonly string[]) {
    const name = host.name
    if (closed || !name) throw Error('Cannot join room')
    sweep()
    loading.delete(name)
    const previous = members.get(name)
    if (previous) remove(previous)
    const member: Member = { role, host, scope: new Set(scope), expires: now() + ttlMs }
    members.set(name, member)
    invalidate()
    function check() {
      if (member.expires <= now()) remove(member)
      if (members.get(name) !== member) throw Error('Disconnected')
    }
    function active() {
      check()
      if (host.paused) throw Error('Access denied')
    }
    function guard<A extends unknown[], R>(fn: (...args: A) => R, notify = false) {
      return (...args: A) => {
        active()
        const result = fn(...args)
        if (notify) invalidate()
        return result
      }
    }
    function configure<A extends unknown[], R>(fn: (...args: A) => R) {
      return (...args: A) => {
        check()
        const result = fn(...args)
        invalidate()
        return result
      }
    }
    let sequence = -1
    const tools = {
      heartbeat: guard(() => {
        member.expires = now() + ttlMs
      }),
      peers: guard(() => {
        sweep()
        const peers: Peer[] = []
        for (const peer of members.values()) {
          if (peer === member || peer.host.paused) continue
          peers.push({
            name: peer.host.name,
            role: peer.role,
            selection: peer.host.selection.filter((id) => member.scope.has(id) && editor.has(id)),
          })
        }
        return peers
      }),
      select: guard((ids: string[], order: number) => {
        if (!Number.isSafeInteger(order) || order < 0 || !Array.isArray(ids) || ids.length > 100)
          throw Error('Invalid selection')
        if (order <= sequence) return false
        host.tools.select([...new Set(ids)])
        sequence = order
        invalidate()
        return true
      }),
      discover: guard(host.tools.discover),
      inspect: guard(host.tools.inspect),
      observe: guard(host.tools.observe),
    }
    const control = {
      leave: () => remove(member),
      pause(value = true) {
        check()
        host.pause(value)
        invalidate()
      },
      setScope(ids: readonly string[]) {
        check()
        host.setScope(ids)
        member.scope = new Set(ids)
        invalidate()
      },
    }
    return { tools, control, guard, configure }
  }
  return {
    human(name: string, scope: readonly string[], options: Pick<Grants, 'writable'> = {}) {
      const { tools, control, guard } = join(
        'human',
        access(editor, name, scope, options.writable),
        scope,
      )
      return {
        ...control,
        tools: {
          ...tools,
          commit: guard((edits: readonly Edit[]) => {
            if (!Array.isArray(edits) || !edits.length || edits.length > 100)
              throw Error('Invalid batch')
            const batch = edits.map(({ id, version, value }) => {
              if (!tools.inspect(id).direct) throw Error('Direct editing denied')
              return { id, version, value }
            })
            return editor.commit(batch)
          }),
        },
      }
    },
    async agent(name: string, scope: readonly string[], options: Grants = {}) {
      const ids = [...scope]
      const request = Symbol()
      loading.set(name, request)
      const { createConnection } = await import('./agent.js')
      if (loading.get(name) !== request) throw Error('Superseded connection')
      loading.delete(name)
      const host = createConnection(editor, name, ids, options, () => ++proposal)
      const { tools, control, guard, configure } = join('agent', host, ids)
      return {
        ...control,
        intentContext: guard((...args: Parameters<typeof host.intentContext>) => {
          const snapshot = host.intentContext(...args)
          return { ...snapshot, check: guard(snapshot.check), submit: guard(snapshot.submit, true) }
        }),
        setContract: configure(host.setContract),
        setViews: configure(host.setViews),
        demonstration: guard(host.demonstration),
        context: guard(host.context),
        review: guard(host.review),
        accept: guard(host.accept),
        reject: guard(host.reject, true),
        tools: {
          ...tools,
          contract: guard(host.tools.contract),
          views: guard(host.tools.views),
          readView: guard(host.tools.readView),
          actions: guard(host.tools.actions),
          inspectAction: guard(host.tools.inspectAction),
          proposeAction: guard(host.tools.proposeAction, true),
          inferRepeat: guard(host.tools.inferRepeat),
          proposeRepeat: guard(host.tools.proposeRepeat, true),
          propose: guard(host.tools.propose, true),
          decision: guard(host.tools.decision),
          demonstration: guard(host.tools.demonstration),
          verifyDecision: guard(host.tools.verifyDecision),
          verify: guard(host.tools.verify),
        },
      }
    },
    sweep,
    /** Host-only invalidation. Read each participant's filtered view before delivery. */
    subscribe(fn: () => void) {
      if (closed) throw Error('Room closed')
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
    close() {
      closed = true
      loading.clear()
      unsubscribe()
      listeners.clear()
      for (const member of members.values()) remove(member)
    },
  }
}
