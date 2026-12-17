import assert from 'node:assert/strict'
import test from 'node:test'
import { treeSession } from 'editor-sdk'
import { treeReview, treeConversation } from 'editor-sdk/tools'

const set = (props, id = 'layer') => ({ type: 'set', id, props })
const answer = (...operations) => ({ message: 'Review', operations })
function setup(generate) {
  const tree = treeSession({
    id: 'series',
    props: {},
    children: [
      { id: 'board', props: {}, children: [{ id: 'layer', props: { x: 10, text: 'Title' } }] },
      { id: 'other', props: { text: 'Private' } },
    ],
  })
  const review = treeReview(tree, { root: 'series', description: 'Edit', allow: () => true })
  const chat = treeConversation(review, generate)
  return { tree, review, chat }
}
test('scoped refinement replaces only valid drafts and reports the accepted subset', async () => {
  const inputs = []
  const { tree, review, chat } = setup(async (input) => {
    inputs.push(input)
    if (input.prompt === 'bad') return answer(set({ x: 'oops' }))
    if (input.prompt === 'follow up') return answer(set({ x: 20 }), set({ text: 'Echo' }))
    if (input.prompt === 'first') return answer(set({ x: 20 }), set({ text: 'Draft' }))
    return answer()
  })
  const first = await chat.ask('first', 'board', 'layer')
  assert.equal(inputs[0].selection, 'layer')
  assert.doesNotMatch(JSON.stringify(inputs[0]), /Private/)
  await assert.rejects(chat.ask('bad', 'board'))
  assert.equal(review.pending.key, first.key)
  await chat.ask('why', 'board')
  assert.equal(review.pending.key, first.key)
  await chat.ask('follow up', 'board')
  assert.deepEqual(inputs.at(-1).draft, first.operations)
  assert.equal(chat.history('board')[0].status, 'superseded')
  review.include([1])
  assert.equal(review.inspect().after.children[0].children[0].props.x, 10)
  assert.deepEqual(tree.read('layer').props, { x: 10, text: 'Title' })
  review.accept()
  assert.deepEqual(tree.read('layer').props, { x: 10, text: 'Echo' })
  await chat.ask('next', 'board')
  assert.deepEqual(inputs.at(-1).history.at(-1).operations, [set({ text: 'Echo' })])
  assert.equal(inputs.at(-1).history.at(-1).status, 'accepted')
  await chat.ask('another', 'other')
  assert.equal(inputs.at(-1).history.length, 0)
  assert.doesNotMatch(JSON.stringify(inputs.at(-1)), /Title|Echo/)
  chat.clear('board')
  assert.equal(chat.history('board').length, 0)
  assert.equal(chat.history('other').length, 1)
  tree.editor.undo()
  assert.equal(tree.read('layer').props.text, 'Title')
})
test('subtree boundary, invalid selections, cancellation, stale replies and takeover', async () => {
  let release
  const { tree, review, chat } = setup(
    (input, signal) =>
      new Promise((resolve) => {
        release = () => resolve(answer(set({ x: 3 })))
      }),
  )
  await assert.rejects(chat.ask('move', 'board', 'other'), /selection/)
  const task = chat.ask('move', 'board')
  await assert.rejects(chat.ask('second', 'board'), /Already/)
  chat.cancel()
  release()
  await assert.rejects(task, /abort/i)
  const old = chat.ask('edit', 'board')
  tree.patch('layer', { x: 42 })
  release()
  await assert.rejects(old, /Refresh/)
  const pending = chat.ask('third', 'board')
  review.revoke()
  release()
  await assert.rejects(pending)
  assert(!review.pending)
  assert.equal(tree.read('layer').props.x, 42)
  assert.deepEqual(chat.history('board'), [])
})
test('a provider cannot move edits outside the requested subtree or orphan dependent edits', async () => {
  const { review, chat } = setup(async ({ prompt }) =>
    prompt === 'other'
      ? answer(set({ text: 'changed' }, 'other'))
      : answer(
          { type: 'insert', parent: 'board', node: { id: 'new', props: { x: 0 } } },
          set({ x: 5 }, 'new'),
        ),
  )
  await assert.rejects(chat.ask('other', 'board'), /Outside/)
  await chat.ask('insert', 'board')
  assert.throws(() => review.include([1]))
  assert.throws(() => review.include([]))
  assert.deepEqual(review.inspect().included, [0, 1])
  review.include([0])
  assert.equal(review.inspect().after.children[0].children[1].props.x, 0)
  review.reject()
})

test('questions retain a draft across history eviction and discard stale answers', async () => {
  const { review, chat, tree } = setup(async ({ prompt }) =>
    prompt === 'edit' ? answer(set({ x: 11 }), set({ text: 'Draft' })) : answer(),
  )
  const turn = await chat.ask('edit', 'board')
  for (let i = 0; i < 10; i++) await chat.ask('why', 'board')
  assert.equal(chat.history('board').length, 8)
  assert.equal(chat.history('board')[0].key, turn.key)
  const refinement = chat.ask('edit', 'board')
  review.include([1])
  await assert.rejects(refinement, /Refresh/)
  assert.deepEqual(review.inspect().included, [1])
  review.reject()
  const question = chat.ask('what', 'board')
  tree.patch('layer', { x: 42 })
  await assert.rejects(question, /Refresh/)
  const last = chat.ask('why', 'board')
  review.revoke()
  await assert.rejects(last, /Review changed/)
})
