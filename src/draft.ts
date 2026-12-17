import type { Session, Value, Edit, Change, Receipt } from './session.js'

export interface Draft {
  read(id: string): Value
  set(id: string, value: Value): void
  fork(): Draft
  conflicts(): string[]
  preview(): readonly Change[]
  commit(): Receipt | undefined
  discard(): void
}

/** Capture a bounded working set. Drafts share immutable base versions, never mutable engine state. */
export function draft(s: Session, ids: readonly string[]) {
  const base = new Map(ids.map((id) => [id, s.inspect(id)]))
  function field(id: string) {
    const f = base.get(id)
    if (!f) throw Error('Outside draft: ' + id)
    return f
  }
  function branch(pending = new Map<string, Value>()): Draft {
    let closed = false
    function open() {
      if (closed) throw Error('Draft closed')
    }
    function conflicts() {
      open()
      const stale: string[] = []
      for (const [id, f] of base) if (!s.has(id) || s.inspect(id).version !== f.version) stale.push(id)
      return stale
    }
    function edits(): Edit[] {
      const stale = conflicts()
      if (stale.length) throw Error('Conflict: ' + stale.join(', '))
      return [...pending].map(([id, value]) => ({ id, value, version: field(id).version }))
    }
    return {
      read(id: string) {
        open()
        return pending.get(id) ?? field(id).value
      },
      set(id: string, value: Value) {
        open()
        const f = field(id)
        if (f.readonly || f.locked) throw Error('Protected: ' + id)
        if (value === f.value) pending.delete(id)
        else pending.set(id, value)
      },
      fork() {
        open()
        return branch(new Map(pending))
      },
      conflicts,
      preview() {
        return s.preview(edits())
      },
      commit() {
        const batch = edits()
        closed = true
        try {
          return s.commit(batch)
        } catch (error) {
          closed = false
          throw error
        }
      },
      discard() {
        closed = true
        pending.clear()
      },
    }
  }
  return branch()
}
