import type { Value } from './session.js'

type Pair = { before: Value; value: Value }
export type LearnedRule =
  | { mode: 'wrap'; operand: { prefix: string; suffix: string } }
  | { mode: 'invert'; operand: true }
  | { mode: 'power'; operand: { min: number; max: number; base: number; exponent: number } }
  | {
      mode: 'affine' | 'quadratic'
      operand: { min: number; max: number; base: number; linear: number; curvature: number }
    }

/** @internal */
export function close(a: number, b: number) {
  return (
    Number.isFinite(a) &&
    Number.isFinite(b) &&
    Math.abs(a - b) <= 64 * Number.EPSILON * Math.max(Math.abs(a), Math.abs(b))
  )
}

/** @internal */
export function project(rule: LearnedRule, value: Value): Value | undefined {
  if (rule.mode === 'wrap')
    return typeof value === 'string' ? rule.operand.prefix + value + rule.operand.suffix : undefined
  if (rule.mode === 'invert') return typeof value === 'boolean' ? !value : undefined
  if (typeof value !== 'number' || value < rule.operand.min || value > rule.operand.max) return
  const { min, max, base } = rule.operand
  const t = (value - min) / (max - min)
  const result =
    rule.mode === 'power'
      ? base * (value / min) ** rule.operand.exponent
      : base + t * (rule.operand.linear + t * rule.operand.curvature)
  if (Number.isFinite(result)) return result
}

/** Fit with the outermost observations, leaving at least one independent input to check the model.
 * @internal */
export function learn(pairs: readonly Pair[]): LearnedRule[] {
  const first = pairs[0]
  if (!first || new Set(pairs.map((p) => p.before)).size < 2) return []
  if (typeof first.before === 'boolean')
    return pairs.every((p) => p.value === !p.before) ? [{ mode: 'invert', operand: true }] : []
  if (typeof first.before === 'string') {
    const value = String(first.value)
    const index = value.indexOf(first.before)
    if (!first.before || index < 0 || index !== value.lastIndexOf(first.before)) return []
    const prefix = value.slice(0, index),
      suffix = value.slice(index + first.before.length)
    return pairs.every((p) => prefix + p.before + suffix === p.value)
      ? [{ mode: 'wrap', operand: { prefix, suffix } }]
      : []
  }
  const xs = [...new Set(pairs.map((p) => Number(p.before)))].sort((a, b) => a - b)
  if (xs.length < 3) return []
  const ys = new Map(pairs.map((p) => [Number(p.before), Number(p.value)]))
  const min = xs[0],
    max = xs.at(-1)!,
    base = ys.get(min)!,
    end = ys.get(max)!
  if (!Number.isFinite(max - min)) return []
  const rules: LearnedRule[] = []
  function check(rule: LearnedRule) {
    if (!Object.values(rule.operand).every(Number.isFinite)) return
    if (pairs.every((p) => close(Number(project(rule, p.before)), Number(p.value)))) rules.push(rule)
  }
  check({ mode: 'affine', operand: { min, max, base, linear: end - base, curvature: 0 } })
  if (rules.length) return rules
  if (min > 0 && base > 0 && end > 0) {
    const exponent = Math.log(end / base) / Math.log(max / min)
    check({ mode: 'power', operand: { min, max, base, exponent } })
  }
  if (xs.length >= 4) {
    const mid = xs[Math.floor(xs.length / 2)]
    const t = (mid - min) / (max - min)
    const curvature = (ys.get(mid)! - base - t * (end - base)) / (t * (t - 1))
    // A pure square already has the simpler power representation.
    if (!rules.some((r) => r.mode === 'power' && close(r.operand.exponent, 2)))
      check({
        mode: 'quadratic',
        operand: { min, max, base, linear: end - base - curvature, curvature },
      })
  }
  return rules
}
