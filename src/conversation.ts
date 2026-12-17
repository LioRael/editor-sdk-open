import type { treeReview } from './tree-review.js'
import type { TreeNode, TreeOperation } from './tree.js'

type Review = ReturnType<typeof treeReview>
type Turn = {
  prompt: string
  message: string
  selection?: string
  key?: string
  operations: readonly TreeOperation[]
  partial?: boolean
  status: 'answered' | 'superseded' | 'pending' | 'accepted' | 'rejected' | 'expired'
}
export type TreePrompt = {
  prompt: string
  document: TreeNode
  selection?: string
  description: string
  history: Turn[]
  draft?: readonly TreeOperation[]
}
export type TreeReply = { message: string; operations: readonly TreeOperation[] }

function index(root: TreeNode, nodes = new Map<string, TreeNode>()) {
  nodes.set(root.id, root)
  for (const child of root.children ?? []) index(child, nodes)
  return nodes
}

/** Host-side conversation. The provider receives a detached subtree and never receives a review handle. */
export function treeConversation(
  review: Review,
  generate: (input: TreePrompt, signal: AbortSignal) => Promise<TreeReply>,
) {
  const threads = new Map<string, Turn[]>()
  let running: AbortController | undefined
  function history(scope: string): Turn[] {
    return structuredClone(threads.get(scope) ?? []).map((turn) => {
      if (turn.key && turn.status !== 'superseded') {
        try {
          const result = review.call('editor_result', { key: turn.key })
          if ('status' in result) {
            turn.status = result.status
            if ('included' in result && result.included) {
              turn.partial = true
              turn.operations = result.included.map((i) => turn.operations[i])
            }
          }
        } catch {
          turn.status = 'expired'
        }
      }
      return turn
    })
  }
  async function ask(prompt: string, scope: string, selection?: string) {
    prompt = prompt.trim()
    if (!prompt || prompt.length > 4000) throw Error('Expected 1–4000 characters')
    if (running) throw Error('Already generating')
    const context = review.call('editor_tree')
    if (!('document' in context)) throw Error('Missing tree')
    const document = index(context.document).get(scope)
    if (!document) throw Error('Unknown scope')
    const ids = index(document)
    if (selection !== undefined && !ids.has(selection)) throw Error('Unknown selection')
    const turns = history(scope)
    const prior = review.inspect()
    if (review.pending && (!prior || !turns.some((t) => t.key === prior.key)))
      throw Error('Decide the current proposal first')
    const draft = prior?.included.map((i) => prior.operations[i])
    if (prior) {
      const active = turns.find((t) => t.key === prior.key)
      if (active) active.operations = draft!
    }
    const controller = (running = new AbortController())
    try {
      const reply = await generate(
        structuredClone({
          prompt,
          document,
          selection,
          description: context.description,
          history: turns,
          draft,
        }),
        controller.signal,
      )
      controller.signal.throwIfAborted()
      if (
        !reply ||
        typeof reply.message !== 'string' ||
        !reply.message.trim() ||
        reply.message.length > 4000 ||
        !Array.isArray(reply.operations)
      )
        throw Error('Invalid response')
      const { message, operations } = structuredClone(reply)
      for (const op of operations) {
        if ('parent' in op && !ids.has(op.parent)) throw Error('Outside selected subtree')
        if (op.type === 'insert') {
          if (ids.has(op.node.id)) throw Error('Duplicate ID')
          ids.set(op.node.id, op.node)
        } else if (!ids.has(op.id) || (op.id === scope && op.type !== 'set'))
          throw Error('Outside selected subtree')
      }
      const key = review.revise(context.ref, operations, prior?.key)?.key
      const stored = threads.get(scope) ?? []
      if (key && prior) {
        const previous = stored.find((t) => t.key === prior.key)
        if (previous) previous.status = 'superseded'
      }
      const turn: Turn = {
        prompt,
        selection,
        message,
        operations,
        key,
        status: key ? 'pending' : 'answered',
      }
      const next = [...stored, turn]
      // Keep the active draft reachable across a long sequence of questions.
      if (next.length > 8) {
        const keepFirst = prior && !key && next[0].key === prior.key
        next.splice(keepFirst ? 1 : 0, 1)
      }
      threads.set(scope, next)
      return structuredClone(turn)
    } finally {
      if (running === controller) running = undefined
    }
  }
  function cancel() {
    running?.abort()
    running = undefined
  }
  return {
    ask,
    history,
    cancel,
    clear(scope?: string) {
      cancel()
      if (scope === undefined) threads.clear()
      else threads.delete(scope)
    },
  }
}
