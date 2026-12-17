import { session, type Field, type Value, type BindingChange } from 'editor-sdk'
import { interpolate, segment as interval, split, type Curve } from 'editor-sdk/motion'
export const axes = ['x1', 'y1', 'x2', 'y2'] as const
export const tracks = ['Rotation', 'Spread', 'Orbit']
export const duration = 4000
type Read = (id: string) => Value
const source = 'Orbit.svg'
const fields: Record<string, Field> = {
  Title: {
    source,
    value: 'Orbit',
    valid: (v) => typeof v === 'string' && v.trim().length > 0 && v.length <= 18,
  },
  Ink: { source, value: '#2448ee', valid: (v) => /^#[a-f0-9]{6}$/i.test(String(v)) },
  Offset: { source, value: 0, min: -100, max: 200 },
  Brief: {
    source: 'brief.md',
    value: '# Orbit\n\nA study in **periodic motion**.\n\nTry editing this line.',
  },
}
tracks.forEach((t, i) => {
  for (const axis of ['x', 'y'])
    fields[t + '.' + axis] = {
      source: 'graph',
      value: axis === 'x' ? i * 235 : 80 + (i % 2) * 110,
      min: -10000,
      max: 10000,
    }
  fields[t + '.parent'] = {
    source: 'graph',
    value: i ? tracks[i - 1] : '',
    choices: ['', ...tracks.filter((other) => other !== t)],
  }
})
export function curve(key: string, read: Read) {
  return axes.map((a) => Number(read(key + '.' + a))) as [number, number, number, number]
}
export function beat(key: string, time: number, value: number, controls: Curve) {
  const spread = key.startsWith('Spread.')
  const f: Record<string, Field> = {
    [key + '.time']: {
      source,
      value: time,
      min: 0,
      max: duration,
      valid: Number.isInteger,
      readonly: time === 0 || time === duration,
    },
    [key + '.value']: { source, value, min: spread ? 0 : -720, max: spread ? 60 : 720 },
  }
  if (time !== 0)
    axes.forEach((a, i) => (f[key + '.' + a] = { source, value: controls[i], min: 0, max: 1 }))
  return f
}
const order = new Map<string, string[]>()
export function keys(name: string) {
  return order.get(name)!
}
export function first(name: string) {
  return keys(name)[1]
}
function layout(name: string, read: Read, delta: BindingChange) {
  const removed = new Set(delta.removed)
  const added = delta.added
    .filter((id) => id.startsWith(name + '.') && id.endsWith('.time'))
    .map((id) => id.slice(0, -5))
  return [...keys(name).filter((k) => !removed.has(k + '.time')), ...added].sort(
    (a, b) => Number(read(a + '.time')) - Number(read(b + '.time')),
  )
}
export let saveFailed = false
export function isDraft(id: string) {
  return /^Draft\.[a-f0-9-]{36}$/.test(id)
}
function create(values: Record<string, Value> = {}, saved?: string | null) {
  const initial = Object.fromEntries(
    Object.entries(fields).map(([id, f]) => [id, { ...f, value: values[id] ?? f.value }]),
  )
  for (const [id, value] of Object.entries(values))
    if (isDraft(id) && typeof value === 'string') initial[id] = { source: id + '.md', value }
  tracks.forEach((name, i) => {
    const list: string[] = []
    const savedIds = Object.keys(values).filter(
      (id) => id.startsWith(name + '.') && /^[a-zA-Z]+\.\d+\.time$/.test(id),
    )
    const ids = savedIds.length ? savedIds.map((id) => id.split('.')[1]) : ['0', '1', '2', '3']
    if (!ids.includes('0') || !ids.includes('3')) throw Error('Missing endpoints')
    for (const id of ids) {
      const key = name + '.' + id,
        j = Number(id)
      const time =
        id === '0'
          ? 0
          : id === '3'
            ? duration
            : Number(values[key + '.time'] ?? [0, 900 + i * 150, 2450 + i * 175, 4000][j])
      const value = Number(
        values[key + '.value'] ??
          [
            [-32, 25, -65, -32],
            [19, 40, 8, 19],
            [0, 110, 230, 360],
          ][i][j],
      )
      const ease = Number(values[key + '.ease'] ?? (j === 1 ? 0.75 : 0.4))
      const defaults = [1 / 3, (1 - ease) / 3, 2 / 3, (2 + ease) / 3]
      const controls = axes.map((a, n) => Number(values[key + '.' + a] ?? defaults[n])) as [
        number,
        number,
        number,
        number,
      ]
      Object.assign(initial, beat(key, time, value, controls))
      list.push(key)
    }
    order.set(
      name,
      list.sort((a, b) => Number(initial[a + '.time'].value) - Number(initial[b + '.time'].value)),
    )
  })
  const state = session(initial, (read, changed, delta) => {
    if (changed.some((id) => id.endsWith('.parent')))
      for (const track of tracks) {
        const seen = new Set<string>()
        for (let node = track; node; node = String(read(node + '.parent'))) {
          if (seen.has(node)) throw Error('A track cannot depend on itself')
          seen.add(node)
        }
      }
    for (const name of tracks) {
      if (!delta && !changed.some((id) => id.startsWith(name + '.') && id.endsWith('.time'))) continue
      const list = delta ? layout(name, read, delta) : keys(name)
      for (let i = 1; i < list.length; i++)
        if (read(list[i] + '.time') <= read(list[i - 1] + '.time'))
          throw Error('Keyframes cannot cross or overlap')
    }
  })
  const all = new Set(Object.keys(initial))
  state.subscribe((r) => {
    if (r.bindings) {
      for (const name of tracks) order.set(name, layout(name, state.read, r.bindings))
      r.bindings.added.forEach((id) => all.add(id))
      r.bindings.removed.forEach((id) => all.delete(id))
    }
    try {
      // Refuse a known stale snapshot. localStorage cannot provide atomic compare-and-swap.
      if (saved !== localStorage.getItem('orbit-v1')) {
        saveFailed = true
        return
      }
      const next = JSON.stringify(Object.fromEntries([...all].map((id) => [id, state.read(id)])))
      localStorage.setItem('orbit-v1', next)
      saved = next
      saveFailed = false
    } catch {
      saveFailed = true
    }
  })
  return state
}
function restore() {
  try {
    const saved = localStorage.getItem('orbit-v1')
    return create(JSON.parse(saved ?? '{}'), saved)
  } catch {
    saveFailed = true
    return create()
  }
}
export const s = restore()
s.onError((error) => console.error('Observer failed', error))
export function motion() {
  const ids = ['Title', 'Ink', 'Offset']
  for (const t of tracks) for (const k of keys(t)) ids.push(k + '.time', k + '.value')
  for (const t of tracks) for (const k of keys(t).slice(1)) ids.push(...axes.map((a) => k + '.' + a))
  return ids
}
function segment(name: string, t: number, read: Read) {
  return interval(keys(name), t, (k) => Number(read(k + '.time')))
}
export function sample(name: string, t: number, read: Read) {
  const { a, b, x } = segment(name, t, read)
  return interpolate(Number(read(a + '.value')), Number(read(b + '.value')), x, curve(b, read))
}
export function insert(name: string, time: number) {
  const { a, b, x } = segment(name, time, s.read)
  if (x <= 0 || x >= 1) throw Error('Choose a time between two keys')
  const { value, left, right } = split(curve(b, s.read), x)
  let key: string
  do {
    key = name + '.' + (crypto.getRandomValues(new Uint32Array(1))[0] + 4)
  } while (s.has(key + '.time'))
  const next = Number(s.read(a + '.value')) * (1 - value) + Number(s.read(b + '.value')) * value
  s.rebind({
    add: beat(key, time, next, left),
    edits: axes.map((axis, i) => s.edit(b + '.' + axis, right[i])),
  })
  return key
}
export function remove(list: string[]) {
  if (list.some((k) => s.inspect(k + '.time').readonly)) throw Error('Keep the two endpoints')
  s.rebind({ remove: list.flatMap((k) => ['time', 'value', ...axes].map((a) => k + '.' + a)) })
}
export function shift(list: string[], delta: number) {
  return list
    .filter((k) => !s.inspect(k + '.time').readonly)
    .map((k) => s.edit(k + '.time', Number(s.read(k + '.time')) + delta))
}
