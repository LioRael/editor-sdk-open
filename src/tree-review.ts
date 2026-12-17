import type { treeSession, TreeNode, TreeOperation } from './tree.js'
import type { singleReview } from './tools.js'

type Tree = ReturnType<typeof treeSession>
type Policy = {
  root: string
  description: string
  allow: (batch: { before: TreeNode; after: TreeNode; operations: readonly TreeOperation[] }) => boolean
}

function record(v: unknown): v is Record<string, unknown> {
  return (
    !!v && typeof v === 'object' && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype
  )
}
function validKeys(v: Record<string, unknown>, keys: string[]) {
  return Object.keys(v).every((k) => keys.includes(k))
}
function identifier(v: unknown) {
  return typeof v === 'string' && v.length > 0 && v.length <= 256
}
function props(v: unknown) {
  return (
    record(v) &&
    Object.keys(v).length <= 100 &&
    Object.entries(v).every(
      ([key, value]) =>
        identifier(key) &&
        (typeof value === 'boolean' || typeof value === 'string' || Number.isFinite(value)),
    )
  )
}
function operation(v: unknown): v is TreeOperation {
  if (!record(v)) return false
  if (v.type === 'set')
    return validKeys(v, ['type', 'id', 'props']) && identifier(v.id) && props(v.props)
  if (v.type === 'remove') return validKeys(v, ['type', 'id']) && identifier(v.id)
  if (!identifier(v.parent) || ('index' in v && !Number.isSafeInteger(v.index))) return false
  if (v.type === 'move') return validKeys(v, ['type', 'id', 'parent', 'index']) && identifier(v.id)
  return (
    v.type === 'insert' &&
    validKeys(v, ['type', 'parent', 'index', 'node']) &&
    record(v.node) &&
    validKeys(v.node, ['id', 'props']) &&
    identifier(v.node.id) &&
    props(v.node.props)
  )
}

/** The explicit subtree is a separate read grant. Only call crosses the transport. */
export function treeReview(tree: Tree, policy: Policy, scalar?: ReturnType<typeof singleReview>) {
  const { editor, order, field } = tree
  const { root, description, allow } = policy
  if (!identifier(root) || !editor.has(order(root))) throw Error('Expected explicit tree root')
  let revoked = false,
    deciding = false,
    sequence = 0
  let ticket: { ref: string; revision: number } | undefined
  type Decision = { key: string; status: 'accepted' | 'rejected'; revision: number; included?: number[] }
  const decisions = new Map<string, Decision>()
  let draft:
    | {
        key: string
        operations: TreeOperation[]
        included: number[]
        versions: Map<string, number>
        added: string[]
      }
    | undefined
  function decide(status: Decision['status']) {
    const { key, included, operations } = draft!
    draft = undefined
    decisions.set(key, {
      key,
      status,
      revision: editor.revision,
      ...(status === 'accepted' && included.length !== operations.length ? { included } : {}),
    })
    if (decisions.size > 64) decisions.delete(decisions.keys().next().value!)
  }
  function reject() {
    if (deciding) return false
    if (!draft) return scalar?.reject() ?? false
    decide('rejected')
    return true
  }
  function check(operations: TreeOperation[]) {
    const revision = editor.revision
    const { before, after, receipt, changes } = tree.preview(operations, root)
    if (allow(structuredClone({ before, after, operations })) !== true) throw Error('Structure denied')
    if (editor.revision !== revision) throw Error('Conflict: policy changed document')
    return { before, after, receipt, changes }
  }
  function stale() {
    if (!draft) return false
    for (const [id, version] of draft.versions)
      if (!editor.has(id) || editor.version(id) !== version) return true
    return draft.added.some((id) => editor.has(id))
  }
  function selected() {
    return draft!.included.map((i) => draft!.operations[i])
  }
  function include(indices: readonly number[]) {
    if (!draft || deciding || stale()) throw Error('No current tree proposal')
    const sorted = [...new Set(indices)].sort((a, b) => a - b)
    if (
      !sorted.length ||
      sorted.some((i) => !Number.isSafeInteger(i) || i < 0 || i >= draft!.operations.length)
    )
      throw Error('Invalid selection')
    check(sorted.map((i) => draft!.operations[i]))
    draft.included = sorted
    ticket = undefined
  }
  function inspect() {
    if (!draft) return
    if (stale()) throw Error('Conflict: structure')
    const { before, after, changes } = check(selected())
    return {
      key: draft.key,
      before,
      after,
      changes,
      included: [...draft.included],
      operations: structuredClone(draft.operations),
    }
  }
  function consume(ref: unknown) {
    if (!ticket || ref !== ticket.ref || ticket.revision !== editor.revision) throw Error('Refresh tree')
    ticket = undefined
  }
  function propose(args: Record<string, unknown>) {
    consume(args.ref)
    const ops = structuredClone(args.operations)
    if (
      !Array.isArray(ops) ||
      !ops.length ||
      ops.length > 100 ||
      !ops.every(operation) ||
      JSON.stringify(ops).length > 65536
    )
      throw Error('Invalid tree operations')
    const { receipt, before } = check(ops)
    const keys = new Set([
      order(root),
      ...receipt.changes.map((c) => c.id),
      ...(receipt.bindings?.removed ?? []),
    ])
    const moved = new Set<string>()
    for (const op of ops) {
      if (op.type === 'move') moved.add(op.id)
      if (op.type === 'move' || op.type === 'insert') keys.add(order(op.parent))
      if (op.type === 'set') for (const k of Object.keys(op.props)) keys.add(field(op.id, k))
    }
    // A moved subtree must still contain the content that the reviewer saw.
    function pin(node: TreeNode, inside = false) {
      const moving = inside || moved.has(node.id)
      if (moving) {
        keys.add(order(node.id))
        for (const key of Object.keys(node.props)) keys.add(field(node.id, key))
      }
      for (const child of node.children ?? []) {
        if (moved.has(child.id)) keys.add(order(node.id))
        pin(child, moving)
      }
    }
    pin(before)
    const versions = new Map<string, number>()
    for (const id of keys)
      if (editor.has(id)) {
        const target = editor.inspect(id)
        if (target.locked || target.readonly) throw Error('Protected target')
        versions.set(id, target.version)
      }
    const key = 'tree-' + ++sequence
    if (draft) decide('rejected')
    draft = {
      key,
      operations: ops,
      included: ops.map((_, i) => i),
      versions,
      added: [...(receipt.bindings?.added ?? [])],
    }
    return { key, status: 'pending' as const }
  }
  function call(name: string, args: unknown = {}) {
    if (revoked) throw Error('Agent access revoked')
    if (!record(args)) throw Error('Invalid arguments')
    if (name === 'editor_tree' && !Object.keys(args).length) {
      const document = tree.read(root)
      ticket = { ref: crypto.randomUUID(), revision: editor.revision }
      return { ...ticket, description, document }
    }
    if (name === 'editor_result' && typeof args.key === 'string' && validKeys(args, ['key'])) {
      if (draft?.key === args.key) return { key: args.key, status: 'pending' as const }
      const decision = decisions.get(args.key)
      if (!decision) throw Error('Unknown proposal')
      return structuredClone(decision)
    }
    if ((name === 'editor_propose_tree' || name === 'editor_propose') && (draft || scalar?.pending))
      throw Error('Review the pending proposal first')
    if (name === 'editor_propose_tree' && validKeys(args, ['ref', 'operations'])) return propose(args)
    if (!scalar) throw Error('Unknown tool')
    const result = scalar.call(name, args)
    if (name === 'editor_actions') return { ...result, structure: 'editor_tree' }
    return result
  }
  return {
    call,
    get pending() {
      return draft ? { key: draft.key, operations: structuredClone(draft.operations) } : scalar?.pending
    },
    stale,
    include,
    inspect,
    // Only the host can replace a reviewed draft. The remote call still has one pending slot.
    revise(ref: string, operations: unknown, prior?: string) {
      if (revoked || deciding || scalar?.pending || draft?.key !== prior || stale())
        throw Error('Review changed')
      if (Array.isArray(operations) && operations.length === 0) {
        consume(ref)
        return
      }
      return propose({ ref, operations })
    },
    reject,
    accept() {
      if (deciding) return false
      if (!draft) return scalar?.accept() ?? false
      deciding = true
      try {
        inspect()
        tree.transact(selected(), editor.revision, 'agent/tree')
      } catch (e) {
        if (draft) decide('rejected')
        throw e
      } finally {
        deciding = false
      }
      if (draft) decide('accepted')
      return true
    },
    revoke() {
      revoked = true
      draft = undefined
      ticket = undefined
      decisions.clear()
      scalar?.revoke()
    },
  }
}
