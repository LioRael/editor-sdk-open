import type { TextBrief, TextGenerator, TextRequest } from './writing.js'
import type { graphIntent } from './intent.js'

type Job = Pick<ReturnType<typeof graphIntent>, 'composeText'>
export type TextBatchItem = Readonly<{ job: Job; spec: TextBrief }>
export type TextBatchRequest = Readonly<{
  prompt: string
  keys: readonly string[]
  attempt: 1 | 2
}>
export type TextBatchGenerator = (
  request: TextBatchRequest,
  signal?: { readonly aborted: boolean },
) => Promise<string>

/** @internal Recheck each scope immediately before sending a shared request. */
export const current = new WeakMap<TextRequest, () => void>()
/** @internal */
export const complexity = new WeakMap<TextRequest, number>()
export type TextBatchOptions = Readonly<{ adaptive?: boolean; maxItems?: number; maxChars?: number }>
type Waiting = { request: TextRequest; resolve: (raw: string) => void; reject: (error: unknown) => void }

/** Group explicitly related briefs. Proposals and review decisions stay independent. */
export function composeTextBatch(
  items: readonly TextBatchItem[],
  generate: TextBatchGenerator,
  signal?: { readonly aborted: boolean },
  options: TextBatchOptions = {},
) {
  if (!items.length || items.length > 32 || Array.from(items).some((i) => !i?.job || !i.spec))
    throw Error('Invalid text batch')
  const { adaptive = false, maxItems = 32, maxChars = 32768 } = options
  if (
    !Number.isSafeInteger(maxItems) ||
    maxItems < 1 ||
    maxItems > 32 ||
    !Number.isSafeInteger(maxChars) ||
    maxChars < 1 ||
    maxChars > 32768
  )
    throw Error('Invalid batch limits')
  function render(ready: [string, Waiting][]) {
    const keys = ready.map(([key]) => key)
    return [
      adaptive
        ? 'Independent JSON drafts by key: ' + keys.join(',')
        : 'Return one JSON object of independent drafts keyed by ' + keys.join(', ') + '.',
      ...ready.map(([key, { request }]) => key + '\n' + request.prompt),
    ].join('\n\n')
  }
  const pending = new Map<number, Waiting>()
  let active = items.length
  async function flush() {
    if (!active || pending.size !== active) return
    const entries = [...pending].sort(([a], [b]) => a - b)
    pending.clear()
    let group: [number, Waiting][] = []
    let cost = 0
    for (const entry of entries) {
      const weight = complexity.get(entry[1].request) ?? 6
      if (
        group.length &&
        (group.length >= maxItems ||
          (adaptive && cost + weight > 6) ||
          render([...group, entry].map(([i, slot]) => ['b' + i, slot])).length > maxChars)
      ) {
        await dispatch(group)
        group = []
        cost = 0
      }
      group.push(entry)
      cost += weight
    }
    await dispatch(group)
  }
  async function dispatch(entries: [number, Waiting][]) {
    const ready: [string, Waiting][] = []
    for (const [index, slot] of entries) {
      try {
        const check = current.get(slot.request)
        if (!check) throw Error('Expected a graph text request')
        check()
        ready.push(['b' + index, slot])
      } catch (error) {
        slot.reject(error)
      }
    }
    if (!ready.length) return
    try {
      const keys = ready.map(([key]) => key)
      const prompt = render(ready)
      if (prompt.length > maxChars) throw Error('Text batch too large')
      const attempt = ready[0][1].request.attempt
      const raw = await generate(Object.freeze({ keys: Object.freeze(keys), prompt, attempt }), signal)
      if (typeof raw !== 'string' || raw.length > 65536) throw Error('Invalid text batch response')
      const data = JSON.parse(raw)
      if (
        !data ||
        typeof data !== 'object' ||
        Array.isArray(data) ||
        Object.keys(data).some((k) => !keys.includes(k))
      )
        throw Error('Unexpected draft key')
      for (const [key, slot] of ready)
        slot.resolve(Object.hasOwn(data, key) ? JSON.stringify(data[key]) : '{}')
    } catch (error) {
      for (const [, slot] of ready) slot.reject(error)
    }
  }
  return Promise.allSettled(
    items.map(async ({ job, spec }, index) => {
      try {
        const enqueue: TextGenerator = (request) =>
          new Promise((resolve, reject) => {
            pending.set(index, { request, resolve, reject })
            void flush()
          })
        return await job.composeText(spec, enqueue, signal)
      } finally {
        active--
        void flush()
      }
    }),
  )
}
