import type { Demonstration } from './demonstration.js'
import type { Field, Session, Value, Edit } from './session.js'
import { validate } from './session.js'

type Parameter = Omit<Field, 'source'> & { required?: boolean }
type Scalar<T> = T extends string ? string : T extends number ? number : boolean
type Inputs<P extends Record<string, Parameter>> = {
  [K in keyof P]: Scalar<P[K]['value']>
}
export type Action = {
  readonly demonstration?: Demonstration
  readonly available?: (s: Session) => boolean
  readonly name: string
  readonly description: string
  readonly targets: readonly string[]
  readonly parameters: Readonly<Record<string, Omit<Parameter, 'valid'>>>
  plan: (s: Session, input: unknown) => readonly Edit[]
}

/** Plan with declared targets only. Inputs use the same constraints as fields. */
export function action<const P extends Record<string, Parameter>, const K extends string>(
  spec: { name: string; description: string; targets: readonly K[]; parameters: P },
  run: (input: Inputs<P>, read: (id: K) => Value) => Partial<Record<K, Value>>,
) {
  const targets = Object.freeze([...new Set(spec.targets)])
  const params = Object.entries(spec.parameters).map(([id, param]) => {
    const p = { ...param, choices: param.choices && Object.freeze([...param.choices]) }
    if (p.required !== undefined && typeof p.required !== 'boolean')
      throw Error('Invalid required flag: ' + id)
    validate(p, p.value, id)
    return [id, p] as const
  })
  const parameters = Object.freeze(
    Object.fromEntries(params.map(([id, { valid, ...p }]) => [id, Object.freeze(p)])),
  )
  function plan(s: Session, input: unknown) {
    if (!input || typeof input !== 'object' || Array.isArray(input))
      throw Error('Expected action inputs')
    const args: Record<string, Value> = Object.create(null)
    for (const key of Object.keys(input))
      if (!Object.hasOwn(parameters, key)) throw Error('Unknown input: ' + key)
    for (const [id, param] of params) {
      const supplied = Object.hasOwn(input, id)
      if (param.required && !supplied) throw Error('Missing input: ' + id)
      const value = supplied ? (input as Record<string, Value>)[id] : param.value
      validate(param, value, id)
      args[id] = value
    }
    function check(id: string) {
      if (!targets.includes(id as K)) throw Error('Undeclared target: ' + id)
      return id
    }
    const output = run(args as Inputs<P>, (id) => s.read(check(id)))
    return Object.entries(output).map(([id, value]) => s.edit(check(id), value as Value))
  }
  return Object.freeze({
    name: spec.name,
    description: spec.description,
    parameters,
    targets,
    plan,
    preview: (s: Session, input: Inputs<P>) => s.preview(plan(s, input)),
    commit: (s: Session, input: Inputs<P>) => s.commit(plan(s, input)),
  })
}
