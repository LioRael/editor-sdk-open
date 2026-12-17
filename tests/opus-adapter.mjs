import assert from 'node:assert/strict'
import { baselineHistory } from './writing-workspace.mjs'
import { assess, credit, hasTerm } from './strong-cases.mjs'
import { unknownNumber } from './creative-cases.mjs'
export { infer, system } from './opus-infer.mjs'
export function check(c, values) {
  assert.equal(typeof values, 'object')
  if (
    !values ||
    Array.isArray(values) ||
    Object.keys(values).sort().join() !== Object.keys(c.fields).sort().join()
  )
    return false
  for (const [k, f] of Object.entries(c.fields)) {
    const v = values[k]
    if (
      typeof v !== 'string' ||
      !v.trim() ||
      v === 'Draft' ||
      unknownNumber(v, c) ||
      Object.values(c.fields).some((x) => x.example === v) ||
      f.avoid?.some((t) => hasTerm(v, t)) ||
      (f.anyOf && !f.anyOf.some((t) => hasTerm(v, t)))
    )
      return false
  }
  return Object.values(assess(c, { ...values, palette: baselineHistory[0].accepted, credit })).every(
    Boolean,
  )
}
