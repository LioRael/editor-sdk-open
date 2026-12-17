import type { IntentNode } from './intent.js'

const aliases = new Map([
  ['heading', 'title'],
  ['headline', 'title'],
  ['subheading', 'subtitle'],
  ['subheadline', 'subtitle'],
  ['colour', 'color'],
  ['text-color', 'color'],
  ['text-colour', 'color'],
  ['font-color', 'color'],
  ['text-size', 'font-size'],
  ['fontsize', 'font-size'],
  ['font-family', 'typeface'],
  ['image-description', 'alt-text'],
  ['alt', 'alt-text'],
])

function semantic(name: string) {
  const label = name
    .trim()
    .replace(/([a-z0-9])([A-Z])/g, '$1-$2')
    .replace(/[\s_-]+/g, '-')
    .toLowerCase()
  if (!label || label.length > 256) throw Error('Invalid semantic label')
  return aliases.get(label) ?? label
}

type Reader = { tools: { inspect(id: string): { role?: string; value: unknown } } }

/** Bind only explicitly selected session paths. Never enumerate arbitrary object properties. */
export function bindGraph(host: Reader, ids: readonly string[]): readonly IntentNode[] {
  if (!Array.isArray(ids) || !ids.length || ids.length > 100) throw Error('Invalid binding selection')
  type Branch = { id: string; role: string; fields: Map<string, string>; links: Map<string, Branch> }
  const nodes: Branch[] = []
  function branch(role: string) {
    if (nodes.length >= 100) throw Error('Invalid graph size')
    const node = {
      id: String(nodes.length),
      role,
      fields: new Map<string, string>(),
      links: new Map<string, Branch>(),
    }
    nodes.push(node)
    return node
  }
  const root = branch('document')
  for (const id of ids as readonly string[]) {
    const field = host.tools.inspect(id)
    const parts = id.replace(/\[(\d+)\]/g, '.$1').split(/[./]/)
    if (parts.some((part) => !part || /[\[\]]/.test(part))) throw Error('Unsupported binding path')
    const leaf = parts.pop()!
    const role = field.role ?? semantic(leaf)
    let parent = root
    for (const part of parts) {
      const indexed = /^\d+$/.test(part)
      const childRole = indexed ? parent.role : semantic(part)
      let child = parent.links.get(part)
      if (!child) {
        child = branch(childRole)
        parent.links.set(part, child)
      }
      parent = child
    }
    if (parent.fields.has(role)) throw Error('Ambiguous semantic binding: ' + role)
    parent.fields.set(role, id)
  }
  return nodes.map((n) => ({
    id: n.id,
    role: n.role,
    fields: Object.fromEntries(n.fields),
    links: [...n.links.values()].map((child) => ({ relation: child.role, to: child.id })),
  }))
}

function own(item: object, key: string): unknown {
  const descriptor = Object.getOwnPropertyDescriptor(item, key)
  return descriptor && 'value' in descriptor ? descriptor.value : undefined
}

/** Project selected native records without reading accessors or following private subtrees. */
export function bindObjects(
  host: Reader,
  objects: readonly object[],
  ids: readonly string[],
): readonly IntentNode[] {
  if (!objects.length || objects.length > 100 || ids.length > 100)
    throw Error('Invalid object selection')
  const identity = new Map<object, string>()
  const index = new Map<string, object>()
  for (const item of objects) {
    const id = own(item, 'id') ?? own(item, 'key')
    if (typeof id !== 'string' || !id || id.length > 256 || index.has(id))
      throw Error('Missing or duplicate object ID')
    identity.set(item, id)
    index.set(id, item)
  }
  const fields = new Map<object, Map<string, string>>()
  for (const id of ids as readonly string[]) {
    const field = host.tools.inspect(id)
    const dot = id.lastIndexOf('.')
    const item = index.get(id.slice(0, dot))
    const name = id.slice(dot + 1)
    if (dot < 1 || !item || own(item, name) !== field.value)
      throw Error('Unbound or stale native property: ' + id)
    const selected = fields.get(item) ?? new Map<string, string>()
    const role = field.role ?? semantic(name)
    if (selected.has(role)) throw Error('Ambiguous semantic binding: ' + role)
    selected.set(role, id)
    fields.set(item, selected)
  }
  let count = 0
  return objects.map((item) => {
    const type = own(item, 'type') ?? own(item, 'kind')
    const links: { relation: string; to: string }[] = []
    function link(name: string, value: unknown) {
      if (value === null || typeof value !== 'object') return
      const to = identity.get(value)
      if (!to) return
      if (++count > 400) throw Error('Invalid links')
      links.push({ relation: semantic(name), to })
    }
    for (const name of Object.keys(item)) {
      const ref = own(item, name)
      if (Array.isArray(ref)) {
        for (const key of Object.keys(ref)) if (/^\d+$/.test(key)) link(name, own(ref, key))
      } else link(name, ref)
    }
    return {
      id: identity.get(item)!,
      role: typeof type === 'string' ? semantic(type) : 'object',
      fields: Object.fromEntries(fields.get(item) ?? []),
      links,
    }
  })
}
