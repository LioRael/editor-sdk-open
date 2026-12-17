import type { Session } from './session.js'

export function access(
  s: Session,
  name: string,
  scope: readonly string[],
  writable?: readonly string[],
) {
  let direct = writable && new Set(writable)
  let allowed = new Set(scope)
  let ids = [...allowed]
  for (const id of ids) s.inspect(id)
  let revoked = false,
    paused = false,
    selection: string[] = []
  function authorize(id: string) {
    if (paused || !allowed.has(id) || !s.has(id)) throw Error('Access denied')
    return id
  }
  const inspect = (id: string) => s.inspect(authorize(id))
  function describe(id: string) {
    const c = inspect(id)
    return { ...c, direct: !c.readonly && !c.locked && (!direct || direct.has(id)) }
  }
  const tools = {
    discover(offset = 0, prefix = '') {
      if (paused) return []
      if (!prefix) return ids.slice(offset, offset + 20)
      const matches: string[] = []
      for (const id of ids) {
        if (id.startsWith(prefix) && offset-- <= 0) matches.push(id)
        if (matches.length === 20) break
      }
      return matches
    },
    inspect: describe,
    /** Poll a bounded read set. Omit version on the first read. */
    observe(targets: readonly { id: string; version?: number }[]) {
      if (paused) throw Error('Access denied')
      if (!Array.isArray(targets) || !targets.length || targets.length > 100)
        throw Error('Invalid observation size')
      const changed: ReturnType<typeof describe>[] = []
      const removed: string[] = []
      const seen = new Set<string>()
      for (const { id, version } of targets) {
        if (!allowed.has(id)) throw Error('Access denied')
        if (seen.has(id) || (version !== undefined && (!Number.isSafeInteger(version) || version < 0)))
          throw Error('Invalid observation')
        seen.add(id)
        if (!s.has(id)) removed.push(id)
        else {
          const current = describe(id)
          if (current.version !== version) changed.push(current)
        }
      }
      return { changed, removed }
    },
    select(ids: string[]) {
      if (paused) throw Error('Access denied')
      selection = ids.map(authorize)
    },
  }
  return {
    tools,
    name,
    authorize,
    inspect,
    allows: (id: string) => allowed.has(id),
    writable: (id: string) => !direct || direct.has(id),
    setWritable(next: Set<string>) {
      direct = next
    },
    setScope(next: readonly string[]) {
      for (const id of next) s.inspect(id)
      allowed = new Set(next)
      ids = [...allowed]
      selection = selection.filter((id) => allowed.has(id))
    },
    get selection() {
      return [...selection]
    },
    get paused() {
      return paused
    },
    revoke() {
      revoked = true
      paused = true
      selection = []
    },
    pause(value = true) {
      if (revoked) throw Error('Connection revoked')
      paused = value
      if (value) selection = []
    },
  }
}
