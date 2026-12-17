import { session, type Edit, type Value, type Field, type Session } from './session.js'

export type TreeNode = {
  id: string
  props: Readonly<Record<string, Value>>
  children?: readonly TreeNode[]
}
export type TreeOperation =
  | { type: 'insert'; parent: string; index?: number; node: TreeNode }
  | { type: 'remove'; id: string }
  | { type: 'move'; id: string; parent: string; index?: number }
  | { type: 'set'; id: string; props: Readonly<Record<string, Value>> }
type Position = { parent: string; index: number }
export type TreeChange =
  | { type: 'insert'; node: TreeNode; to: Position }
  | { type: 'remove'; node: TreeNode; from: Position }
  | { type: 'move'; node: TreeNode; from: Position; to: Position }
  | { type: 'set'; node: TreeNode; values: Record<string, { before: Value; value: Value }> }

function difference(before: TreeNode, after: TreeNode, operations: readonly TreeOperation[]) {
  function index(root: TreeNode) {
    const nodes = new Map<string, { node: TreeNode; position?: Position }>()
    function visit(node: TreeNode, position?: Position) {
      nodes.set(node.id, { node, position })
      node.children?.forEach((child, index) => visit(child, { parent: node.id, index }))
    }
    visit(root)
    return nodes
  }
  const old = index(before),
    next = index(after)
  const moves = new Set(operations.flatMap((op) => (op.type === 'move' ? [op.id] : [])))
  const changes: TreeChange[] = []
  for (const [id, { node, position: from }] of old) {
    const current = next.get(id)
    if (!current) {
      if (from) changes.push({ type: 'remove', node, from })
      continue
    }
    const to = current.position
    if (from && to && moves.has(id) && (from.parent !== to.parent || from.index !== to.index))
      changes.push({ type: 'move', node, from, to })
    const values = Object.fromEntries(
      Object.entries(node.props)
        .filter(([k, v]) => v !== current.node.props[k])
        .map(([k, before]) => [k, { before, value: current.node.props[k] }]),
    )
    if (Object.keys(values).length) changes.push({ type: 'set', node, values })
  }
  for (const [id, { node, position: to }] of next)
    if (to && !old.has(id)) changes.push({ type: 'insert', node, to })
  return changes
}

type Rules = Omit<Field, 'value' | 'source' | 'readonly'>
type Entry = { keys: string[]; children: string[] }
function name(id: string) {
  if (typeof id !== 'string' || !id.length) throw Error('Expected a nonempty name')
  return encodeURIComponent(id).replaceAll('.', '%2E')
}
const field = (id: string, key: string) => name(id) + '.' + name(key)
const order = (id: string) => '@' + name(id)

/** Ordered nodes with stable property targets. Indices refer to the list after detaching a moved node. */
export function treeSession(root: TreeNode, rules?: (node: TreeNode, key: string) => Rules | undefined) {
  const rootId = root.id
  function flatten(
    node: TreeNode,
    fields: Record<string, Field>,
    seen: Set<string>,
    existing?: Session,
  ) {
    if (seen.has(node.id) || existing?.has(order(node.id))) throw Error('Duplicate node: ' + node.id)
    seen.add(node.id)
    const children = node.children ?? []
    const entry: Entry = { keys: Object.keys(node.props), children: children.map((c) => c.id) }
    fields[order(node.id)] = { source: node.id, value: JSON.stringify(entry) }
    for (const key of entry.keys) {
      fields[field(node.id, key)] = {
        role: key,
        ...rules?.(node, key),
        source: node.id,
        value: node.props[key],
      }
    }
    for (const child of children) flatten(child, fields, seen, existing)
  }
  const initial: Record<string, Field> = {}
  flatten(root, initial, new Set())
  const editor: Session = session(initial)
  const { rebind, commit, preview: previewFields } = editor
  // Only structural operations may change membership. History uses the session's original transactions.
  function properties(edits: readonly Edit[]) {
    if (edits.some((e) => e.id.startsWith('@'))) throw Error('Use tree operations for structure')
    return edits
  }
  editor.rebind = () => {
    throw Error('Use tree operations for structure')
  }
  editor.commit = (edits, origin) => commit(properties(edits), origin)
  editor.preview = (edits) => previewFields(properties(edits))
  const entry = (id: string): Entry => JSON.parse(editor.read(order(id)) as string)
  function read(id = rootId, overlay: readonly Pick<Edit, 'id' | 'value'>[] = []): TreeNode {
    const values = new Map(overlay.map((c) => [c.id, c.value]))
    function visit(id: string): TreeNode {
      const { keys, children } = entry(id)
      return {
        id,
        props: Object.fromEntries(
          keys.map((k) => {
            const target = field(id, k)
            return [k, values.get(target) ?? editor.read(target)]
          }),
        ),
        children: children.map(visit),
      }
    }
    return visit(id)
  }
  function patch(id: string, props: Readonly<Record<string, Value>>) {
    return editor.commit(Object.entries(props).map(([k, v]) => editor.edit(field(id, k), v)))
  }
  function transact(
    operations: readonly TreeOperation[],
    expectedRevision = editor.revision,
    origin = 'human',
  ) {
    if (expectedRevision !== editor.revision) throw Error('Conflict: tree revision')
    const add: Record<string, Field> = {}
    const remove = new Set<string>()
    const edits = new Map<string, Edit>()
    const entries = new Map<string, Entry>()
    const inserted = new Set<string>()
    function get(id: string) {
      const key = order(id)
      if (remove.has(key)) throw Error('Removed node: ' + id)
      if (!entries.has(id)) entries.set(id, add[key] ? JSON.parse(add[key].value as string) : entry(id))
      return entries.get(id)!
    }
    function write(target: string, value: Value) {
      if (add[target]) add[target].value = value
      else edits.set(target, editor.edit(target, value))
    }
    function detach(id: string) {
      if (id === rootId) throw Error('Cannot detach root')
      function find(parent: string): boolean {
        const list = get(parent).children
        const i = list.indexOf(id)
        if (i < 0) return list.some(find)
        list.splice(i, 1)
        return true
      }
      if (!find(rootId)) throw Error('Unknown node: ' + id)
    }
    function drop(id: string) {
      const { keys, children } = get(id)
      for (const child of children) drop(child)
      entries.delete(id)
      for (const target of [order(id), ...keys.map((k) => field(id, k))]) {
        if (add[target]) delete add[target]
        else remove.add(target)
        edits.delete(target)
      }
    }
    for (const op of operations) {
      if (op.type === 'set') {
        const { keys } = get(op.id)
        for (const [k, v] of Object.entries(op.props)) {
          if (!keys.includes(k)) throw Error('Unknown property: ' + k)
          write(field(op.id, k), v)
        }
      } else if (op.type === 'remove') {
        detach(op.id)
        drop(op.id)
      } else if (op.type === 'insert' || op.type === 'move') {
        const list = get(op.parent).children
        let id: string
        if (op.type === 'insert') {
          id = op.node.id
          flatten(op.node, add, inserted, editor)
        } else {
          id = op.id
          const contains = (node: string): boolean =>
            node === op.parent || get(node).children.some(contains)
          if (contains(id)) throw Error('Cyclic move')
          detach(id)
        }
        const index = op.index ?? list.length
        if (!Number.isSafeInteger(index) || index < 0 || index > list.length)
          throw Error('Invalid child index')
        list.splice(index, 0, id)
      } else throw Error('Unknown operation')
    }
    for (const [id, record] of entries) {
      const target = order(id),
        value = JSON.stringify(record)
      if (add[target] || editor.read(target) !== value) write(target, value)
    }
    if (expectedRevision !== editor.revision) throw Error('Conflict: tree revision')
    return rebind({ add, remove: [...remove], edits: [...edits.values()] }, origin)
  }
  function preview(operations: readonly TreeOperation[], id = rootId) {
    const before = read(id)
    const copy = treeSession(before, rules)
    const receipt = copy.transact(operations)
    if (!receipt) throw Error('No changes')
    for (const key of receipt.bindings?.added ?? []) if (editor.has(key)) throw Error('Duplicate target')
    const after = copy.read()
    return { before, after, receipt, changes: difference(before, after, operations) }
  }
  return { editor, field, order, read, patch, transact, preview }
}
