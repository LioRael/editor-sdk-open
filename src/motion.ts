export type Curve = readonly [number, number, number, number]
export const linear: Curve = Object.freeze([1 / 3, 1 / 3, 2 / 3, 2 / 3])

const mix = (a: number, b: number, t: number) => a + (b - a) * t
function cubic(a: number, b: number, t: number) {
  const s = 1 - t
  return 3 * s * t * (s * a + t * b) + t * t * t
}
function parameter(x: number, a: number, b: number) {
  if (x <= 0 || x >= 1 || (a === 1 / 3 && b === 2 / 3)) return x
  let lo = 0,
    hi = 1
  for (let i = 0; i < 32; i++) {
    const mid = (lo + hi) / 2
    if (cubic(a, b, mid) < x) lo = mid
    else hi = mid
  }
  return (lo + hi) / 2
}
export function progress([x1, y1, x2, y2]: Curve, x: number) {
  return cubic(y1, y2, parameter(x, x1, x2))
}
// Subdivide in parametric space so inserting a beat leaves the whole motion intact.
export function split([x1, y1, x2, y2]: Curve, x: number) {
  if (!(x > 0 && x < 1)) throw Error('Split inside the segment')
  const t = parameter(x, x1, x2)
  function axis(a: number, b: number) {
    const p = a * t,
      q = mix(a, b, t),
      r = mix(b, 1, t)
    const left = mix(p, q, t),
      right = mix(q, r, t),
      v = mix(left, right, t)
    return { v, l1: p / v, l2: left / v, r1: (right - v) / (1 - v), r2: (r - v) / (1 - v) }
  }
  const u = axis(x1, x2),
    v = axis(y1, y2)
  const unit = (n: number) => {
    if (!Number.isFinite(n) || n < -1e-7 || n > 1 + 1e-7)
      throw Error('This curve cannot be split here without changing its shape')
    return Math.max(0, Math.min(1, n))
  }
  return {
    value: v.v,
    left: [u.l1, v.l1, u.l2, v.l2].map(unit) as [number, number, number, number],
    right: [u.r1, v.r1, u.r2, v.r2].map(unit) as [number, number, number, number],
  }
}

export type Keyframe = { readonly time: number; readonly value: number; readonly curve?: Curve }
export function segment<T>(keys: readonly T[], time: number, at: (key: T) => number) {
  if (keys.length < 2 || !Number.isFinite(time))
    throw Error('Expected two or more ordered keys and a finite time')
  let lo = 1,
    hi = keys.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    if (time > at(keys[mid])) lo = mid + 1
    else hi = mid
  }
  const a = keys[lo - 1],
    b = keys[lo],
    start = at(a),
    end = at(b)
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start)
    throw Error('Expected increasing times')
  return { a, b, x: Math.min(1, Math.max(0, (time - start) / (end - start))) }
}
export function interpolate(from: number, to: number, x: number, curve: Curve = linear) {
  return mix(from, to, progress(curve, x))
}
export function sample(keys: readonly Keyframe[], time: number) {
  const { a, b, x } = segment(keys, time, (k) => k.time)
  return interpolate(a.value, b.value, x, b.curve)
}
