import type { Session } from './session.js'

export type SaveStatus = Readonly<{
  phase: 'saved' | 'queued' | 'saving' | 'failed' | 'conflict' | 'closed'
  version: string
  revision: number
  savedRevision: number
  error?: unknown
}>

/** Start from the loaded document. Keep one write in flight and coalesce newer local revisions. */
export function autosave<State>(
  editor: Session,
  options: {
    version: string
    /** Batch edits for this long after the first change. Flush bypasses the delay. */
    delayMs?: number
    capture: () => State
    /** Conditionally replace the complete document. Return a new token or false on conflict. */
    write: (snapshot: State, expected: string) => Promise<string | false>
  },
) {
  const { capture, write, delayMs = 0 } = options
  if (!Number.isSafeInteger(delayMs) || delayMs < 0 || delayMs > 2147483647)
    throw Error('Invalid save delay')
  let timer: ReturnType<typeof setTimeout> | undefined
  let version = options.version
  if (typeof version !== 'string' || !version) throw Error('Missing storage version')
  let revision = editor.revision
  let savedRevision = revision
  let phase: SaveStatus['phase'] = 'saved'
  let error: unknown
  let job: Promise<void> | undefined
  const listeners = new Set<(status: SaveStatus) => void>()
  function status(): SaveStatus {
    return Object.freeze({ phase, version, revision, savedRevision, error })
  }
  function publish() {
    if (!listeners.size) return
    const value = status()
    for (const fn of [...listeners]) {
      try {
        fn(value)
      } catch {
        /* Observers cannot change the result of a write. */
      }
    }
  }
  async function drain() {
    try {
      while (savedRevision !== revision) {
        phase = 'saving'
        publish()
        const target = revision
        const snapshot = capture()
        const next = await write(snapshot, version)
        if (next === false) {
          phase = 'conflict'
          error = Error('Storage conflict')
          return
        }
        if (typeof next !== 'string' || !next || next === version)
          throw Error('Expected a new storage version')
        version = next
        savedRevision = target
      }
      phase = 'saved'
    } catch (cause) {
      error = cause
      phase = 'failed'
    } finally {
      job = undefined
      publish()
    }
  }
  function start() {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    job = Promise.resolve().then(drain)
  }
  function schedule() {
    phase = 'queued'
    if (delayMs) timer = setTimeout(start, delayMs)
    else start()
    publish()
  }
  const unsubscribe = editor.subscribe((receipt) => {
    if (phase === 'closed') return
    revision = receipt.revision
    if (phase === 'saved') schedule()
    else if (phase === 'failed' || phase === 'conflict') publish()
  })
  async function flush(): Promise<SaveStatus> {
    // Allow earlier subscribers in the same commit to request a flush.
    await Promise.resolve()
    while (timer !== undefined || job) {
      if (timer !== undefined) start()
      await job
    }
    if (phase === 'closed') throw Error('Autosave closed')
    if (phase === 'failed' || phase === 'conflict') throw error
    return status()
  }
  return {
    status,
    flush,
    async retry(): Promise<SaveStatus> {
      if (phase !== 'failed') throw Error('Only failed writes can be retried')
      error = undefined
      schedule()
      return flush()
    },
    subscribe(fn: (status: SaveStatus) => void) {
      if (phase === 'closed') throw Error('Autosave closed')
      listeners.add(fn)
      return () => {
        listeners.delete(fn)
      }
    },
    close({ discardPending = false } = {}) {
      if (job) throw Error('Wait for flush before closing')
      if (!discardPending && savedRevision !== revision) throw Error('Unsaved edits')
      if (timer !== undefined) clearTimeout(timer)
      timer = undefined
      unsubscribe()
      phase = 'closed'
      listeners.clear()
    },
  }
}
