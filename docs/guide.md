
An open, composable editing framework for humans and agents. Local engineering preview.

[Native engine example](/publishing.ts) · [API declarations](/reference.txt) · [Agent guide](/llms.txt)

## Bind a parameter

Keep the original SVG, program or document. Choose one parameter you can reliably read and write. The source label identifies its owner. Your host applies committed values and persists the artifact.

```js
import { session } from 'editor-sdk'

const s = session({
  ink: { source: 'poster.svg', value: '#2544ee',
         valid: v => /^#[a-f0-9]{6}$/i.test(String(v)) }
})
s.subscribe(() => console.log(s.read('ink')), 'ink')
s.commit([s.edit('ink', '#cb3322')])
s.undo()
```

Use a pure validator. A second argument to session can read the prospective batch and throw on cross-field conflicts. No subscription runs before the whole batch passes. Register onError for observer failures. An observer cannot roll back a committed transaction.

## Edit an ordered tree

Use treeSession for an ordered hierarchy with stable IDs, such as a document with sections or a series of posters with layers. Each property has its own session version. Moving a node keeps its property IDs. Request a detached subtree with read. Pass reviewed changes as the second argument to draw a preview without changing history.

```ts
import { treeSession } from 'editor-sdk'

const posters = treeSession({
  id: 'series', props: {}, children: [
    { id: 'spring', props: { title: 'Spring' }, children: [
      { id: 'mark', props: { x: 20, width: 100 } }
    ] }
  ]
}, (_, key) => key === 'width' ? { min: 1 } : undefined)

const markX = posters.field('mark', 'x')
const proposedX = posters.editor.edit(markX, 32)
posters.patch('spring', { title: 'April' })
const scene = posters.read('mark', posters.editor.preview([proposedX]))
if (scene.props.x !== 32 || posters.editor.read(markX) !== 20) throw Error('Preview')
posters.editor.commit([proposedX])

posters.transact([
  { type: 'insert', parent: 'series', node: { id: 'summer', props: {} } },
  { type: 'move', id: 'mark', parent: 'summer', index: 0 },
  { type: 'set', id: 'mark', props: { width: 80 } },
  { type: 'remove', id: 'spring' }
])
posters.editor.undo()
if (posters.read('spring').props.title !== 'April' ||
    posters.editor.read(markX) !== 32) throw Error('Structural undo')
```

Node IDs are unique across the tree. Property names and IDs are nonempty strings. Values are strings, finite numbers or booleans. A node keeps its declared property keys and types for its lifetime. The optional rules function runs when binding each property. Use field(id, key) to obtain a target, including when names contain punctuation.

A structural batch runs in order and publishes once. Omit index to append. A move uses the destination index after detaching. Removing a node removes its descendants. Duplicate IDs, cycles, root removal, invalid indices or a failing field check abort the batch. For a delayed host operation pass the captured editor.revision as the second argument to transact to reject intervening edits.

Use tree operations for membership and order. Direct rebind and writes to structural metadata are blocked. An action that depends on sibling order should include tree.order(parentId) in its targets. An action on a specific node can depend on its properties alone. A removal followed by undo invalidates old property versions. The host owns structural commits. Use treeReview to let a collaborator propose structural changes.

## Review structural proposals

Give a collaborator a named subtree and a synchronous policy. The grant includes **all properties and descendants** of that node. Use a separate tree for private fields. The policy decides what can be proposed. Its description tells the agent how to use the grant. Only a host approval writes to the document.

```ts
import { treeReview } from 'editor-sdk/tools'

const artwork = treeReview(posters, {
  root: 'spring',
  description: 'Insert one mark with a numeric x and a positive width.',
  allow: ({ operations }) => {
    const op = operations[0]
    if (operations.length !== 1 || op.type !== 'insert' || op.parent !== 'spring') return false
    const { props } = op.node
    return Object.keys(props).length === 2 && typeof props.x === 'number'
      && typeof props.width === 'number' && props.width > 0
  }
})
const sendTree = artwork.call
const chapter = sendTree('editor_tree')
if (!('document' in chapter)) throw Error('Expected a subtree')
const submitted = sendTree('editor_propose_tree', {
  ref: chapter.ref,
  operations: [{ type: 'insert', parent: chapter.document.id,
    node: { id: 'badge', props: { x: 12, width: 16 } } }]
})
if (!('key' in submitted) || submitted.status !== 'pending') throw Error('Review required')
const treeProposal = artwork.inspect()
if (treeProposal?.changes[0].type !== 'insert') throw Error('Missing insertion')
artwork.reject()
```

Forward only call. In a Node host use `serveTree(artwork.call)` from editor-sdk/mcp for the structural tools over stdio. Keep the controller in the trusted host. Use the optional third argument of treeReview to share one pending slot with singleReview. The structural read grant is independent of the scalar contract. Call revoke on the combined controller to withdraw both.

| Tool | Result |
| --- | --- |
| editor_tree | Ordered document, policy description, revision and a single-use ref. A new read replaces the ref. |
| editor_propose_tree | Submit ref and operations. Returns a string key and pending status. Refresh after intervening edits. |
| editor_result | Pass the proposal key to check its status. For partial acceptance, `included` lists the zero-based indices that were committed. Each controller keeps the last 64 structural decisions. |

Each batch accepts 1–100 operations and up to 65,536 serialized characters. Insert a leaf with id and scalar props. To build a branch, insert children in later steps. Move takes id and parent. Insert and move can specify index. Remove takes id and drops its descendants. Set takes id and props. Each grant should validate allowed kinds, parents, contents and resulting structure.

`review.inspect()` returns detached before and after trees, all submitted operations, the included indices and the net effect of the selected changes. Positions are zero-based. A node shifted solely because a sibling was inserted is omitted from the moves. The host can draw after, reject, or accept the batch in one history step. Policy is rechecked on inspection and approval. Modified properties, affected orders, deleted content and moved subtrees are versioned. A conflicting edit followed by undo still invalidates approval. Unrelated property edits survive. Stale approval rejects the proposal and throws.

In [Folio](http://localhost:5188/folio/), Remix stages a local example for the active poster. Use Preview on artboards and Show original to compare. An external agent can read the series and submit a different batch using the same calls. Folio grants insertion of circles and rectangles, selected property changes, and movement or removal of non-accent layers. The separate Layout and Recolor actions stay available.

## Coauthor in the editor

Use treeConversation to connect a host review to an async provider. Each ask sends a detached subtree, the optional selected node ID, the policy description, up to eight turns for that subtree and any checked draft operations. The selection guides the provider. The subtree limits which nodes it can edit. Keep the description safe to share with every scope.

```ts
import { treeConversation } from 'editor-sdk/tools'

const slide = treeSession({ id: 'cover', props: { title: 'May' } })
const slideReview = treeReview(slide, {
  root: 'cover',
  description: 'Suggest a replacement title.',
  allow: ({ operations }) => operations.length === 1 && operations.every(op =>
    op.type === 'set' && op.id === 'cover' &&
    Object.keys(op.props).length === 1 && typeof op.props.title === 'string')
})
const chat = treeConversation(slideReview, async ({ prompt, document }) => ({
  message: 'Preview the new title.',
  operations: [{ type: 'set', id: document.id, props: { title: prompt } }]
}))
await chat.ask('June', 'cover')
const previewTitle = slideReview.inspect()?.after.props.title
// In the host's approval handler
slideReview.accept()
```

Replace the title example with your provider. Forward its second argument, an AbortSignal, to fetch. Return a message and an empty operations array for a question. For a refinement return a complete replacement batch against the committed document. The current draft survives failed validation, questions and cancellation. Call chat.cancel() when switching documents. Discard late replies and ask again if the document changed.

Use review.inspect().operations to list choices. Pass their zero-based indices to review.include(indices). The host validates the subset in original order and keeps the prior choice if it fails. Preview inspect().after, then call accept() to commit the checked changes as one undo step or reject() to discard the draft. Keep these controls in trusted UI. Read chat.history(scope) for outcomes and use chat.clear(scope) after deciding to forget the local conversation.

### Try a two-turn edit in Folio

Start the development server with `npm run dev` and sign in to the local Codex CLI. Open [Folio](http://localhost:5188/folio/), select the title on the first poster and choose **Ask Agent**.

1. Ask “Move this title right by 6 px and rename it Pulse. Keep the edits separate.”
2. While the preview is open, ask “Keep the offset and use Echo.”
3. Uncheck the move and accept the remaining edit. The title should read Echo in its original position.
4. Choose **Undo** to restore the original title.

Each request uses your Codex account and sends the active poster and conversation context to the model. Folio stores chat history in memory. The local adapter runs only during development. A deployed editor needs its own authenticated provider endpoint.

## Compose native engines

The same session can coordinate several independent sources. Here the title exists in two places. The source adapter owns the exact text ranges and the map adapter owns a native map. Only their explicit bindings participate in edits.

```ts
import { action, draft } from 'editor-sdk'
import { federate, keyedMap, sourceText } from 'editor-sdk/engines'
import { connect } from 'editor-sdk/agent'

const editor = federate({
  page: sourceText('page.html', '<title>Spring</title>', { title: [7, 13] }),
  outline: keyedMap('outline', new Map([['label', 'Spring']])),
})
const rename = action({
  name: 'rename',
  description: 'Update the page and its outline together.',
  targets: ['page.title', 'outline.label'],
  parameters: { title: { value: 'Spring', valid: v => /^[a-z ]+$/i.test(String(v)) } },
}, ({ title }) => ({ 'page.title': title, 'outline.label': title }))

rename.commit(editor, { title: 'Summer' })
const html = editor.snapshot('page').state.text
editor.undo()
```

The adapter for source text uses non-overlapping half-open UTF-16 offsets. Keep the original encoding, syntax validation, escaping and durable writes in the host. For a file write, check the original revision again before replacing it. An engine name owns its dotted prefix. Engine bindings are fixed for this session. Extra session fields may be added outside those prefixes.

For a custom engine, pass its initial immutable snapshot, named readers and a pure synchronous reducer to engine. The reducer receives one batch of local IDs. It must return a new native snapshot without mutating the previous one. Each declared reader is checked against the reviewed projection. An exception or unintended field change aborts the whole batch before observers run. History retains the native snapshots. Large objects should use structural sharing. keyedMap specializes independent scalar entries. A generic reducer requires a full projection check.

For local high-frequency input, keep the native editing loop. Capture a base with editor.snapshot(name), then call editor.adopt(base, nextState) when a projected value changes. A newer version of the same engine invalidates that base, including after undo. Selection-only updates and other unprojected changes stay with the host. When formatting matters, add an optional track reader to the field. Return a stable immutable token such as the ProseMirror node for that block. The host compares tokens with Object.is. Avoid allocating a fresh token on every read. A changed token with unchanged text produces a nativeOnly change, updates the field version and participates in locks, history and subscriptions. An old proposal for that block becomes stale. The token stays in the host. Expose a separate scalar field if agents need to read or edit the formatting itself.

[Read the complete TypeScript example](/publishing.ts). It keeps ProseMirror marks during a concurrent edit, revises an HTML title and updates a native outline in one decision.

## Save a native file

Use the optional Node entry in a trusted host. The [stylesheet example](/stylesheet.ts) binds a single color and checks the CSS value before writing. This smaller example binds plain text in a known UTF-8 fixture.

```ts
import { textFile } from 'editor-sdk/node'

function openNote(path: string) {
  const file = textFile(path)
  const note = sourceText(path, file.text, { body: [0, file.text.length] })
  return federate({ note }, {
    persist({ note }) {
      if (!note) throw Error('Missing note')
      return file.replace(note.before.text, note.after.text)
    },
  })
}
```

Call persist only through the session. The SDK validates every affected engine first, then passes the changed engines together to this synchronous callback. Return true after a successful storage transaction. Throw or return false on failure. Preview and review never write. A failed save leaves the active revision, undo stack and pending proposal intact. After a file conflict, reopen the current file, review the differences and create a new proposal. Undo, redo and native adoption also go through persistence.

Use one file handle per session. The text property is the opening snapshot. Read subsequent text from the engine. The helper replaces one regular UTF-8 file using an exclusive sibling lock and rename. Use a trusted local directory and cooperating writers. It cannot exclude an external program that writes between the last check and rename. A crash may leave a .editor-sdk.lock file. Confirm no writer is active and inspect the staged contents before recovery.

For multiple documents, commit all writes in one storage transaction with a revision check for each document. Independent file replacements can partially succeed. Keep synchronous storage off the high-frequency input path. Ordinary sessions keep history in memory. Use the history entry below to retain it across restarts.

## Reopen with undo and redo

Use artifact to describe each current source, how to reopen it and how to serialize native state. The [HTML and CSS example](/history.ts) restores coordinated edits across two sources. Here a single in-memory record stands in for a transactional store.

```ts
import { artifact, openHistory } from 'editor-sdk/history'

let row: { text: string, history?: string } = { text: 'Spring' }
function resume() {
  let base = row
  const title = artifact(base.text,
    text => sourceText('title', text, { value: [0, text.length] }),
    state => state.text)
  return openHistory({ title }, {
    key: 'title/v1',
    limit: 50,
    history: base.history,
    save({ after, history }) {
      if (base !== row) return false
      row = base = { text: after.title, history }
      return true
    },
  })
}
const originalSession = resume()
originalSession.commit([originalSession.edit('title.value', 'Summer')])
resume().undo()
if (resume().read('title.value') !== 'Spring') throw Error('History restore failed')
```

Store the history string alongside all native sources in a single conditional transaction. Compare a durable version for every save, including undo and redo. Use a stable key per document and binding schema. Keep the same limit when reopening. The default is 100 edits. Older edits roll into the baseline. A new edit after undo replaces the redo branch.

Use fixed bindings and a lossless deterministic codec. For persisted history, track must return a stable value that survives decoding, such as a formatting flag. A newly allocated node identity cannot round-trip. When adopting multiple native edits together, pass an array of { base, next } pairs to adoptAll. Only one update per engine is allowed.

Open only trusted history. It may contain deleted text. Recovery validates the sources at the saved position before returning the editor. On mismatch, preserve both copies for review. Reconnect clients using fresh versions, reapply locks and establish permissions anew. Proposals and private drafts stay local. This synchronous path records committed changes only.

## Save asynchronously

Attach autosave immediately after loading a document and its storage version. The [HTTP example](/remote-note.ts) uses a strong ETag and sends If-Match on every write. The server must check the expected version and replace the entire snapshot atomically. It must issue a new version on success.

```ts
import { autosave } from 'editor-sdk/storage'
import { session } from 'editor-sdk'

const note = session({ body: { source: 'note', value: 'Spring' } })
let stored = { text: 'Spring', version: 1 }
const saves = autosave(note, {
  version: String(stored.version),
  delayMs: 200,
  capture: () => String(note.read('body')),
  async write(text, expected) {
    if (String(stored.version) !== expected) return false
    stored = { text, version: stored.version + 1 }
    return String(stored.version)
  },
})
note.commit([note.edit('body', 'Summer')])
await saves.flush()
if (stored.text !== 'Summer') throw Error('Save failed')
saves.close()
```

Local commits and Agent approval take effect immediately. Use saves.status() or saves.subscribe() to show storage progress separately. The first edit starts a fixed batching window. The default delay is zero. One write runs at a time. While it runs, further edits coalesce into the next full snapshot. Capture must synchronously return immutable data. Keep heavy serialization in a worker.

Call flush before closing. It skips the delay and waits for outstanding writes. A failed request pauses automatic writes and retains local changes. Use retry after a transient failure. It sends the latest snapshot with the last acknowledged version. Return false on a version conflict. The controller then blocks retries. Keep the local copy, load the current document separately and review the differences before applying a merged edit in the new session. Only after preserving pending work should you call close({ discardPending: true }) on the old controller.

Storage versions belong to the backend. savedRevision refers to the latest acknowledged local edit. A crash can lose changes that exist only in memory. Use synchronous persist when publication must wait for durable storage.

## Delegate behavior

Continue with the editor and rename action above. The host grants access to that action and denies raw writes. Read permissions cover the declared dependencies. The agent sees only the tools.

```ts
const controller = connect(editor, 'copy-editor', rename.targets, {
  writable: [],
  actions: [rename],
})
const agent = controller.tools
const spec = agent.inspectAction('rename')
const proposal = agent.proposeAction('rename', { title: 'Autumn' }, spec.targets)
const changes = controller.review(proposal.key)
// The host presents the changes and waits for approval.
controller.accept(proposal.key)
const decision = agent.decision(proposal.key)
```

Use actions(offset) to list available names. Each page contains up to twenty. inspectAction returns parameter defaults, declared constraints and versioned dependencies. Custom validators run in the host. Refresh the contract after a conflict. A named action is one decision. Direct proposals support selective approval. Omit writable only when direct proposals for every scoped field are intended. Neither API grants automatic acceptance.

## Edit by demonstration

A designer changes a title from 20 to 30. For a second title starting at 16, copy gives 30, delta gives 26 and ratio gives 24. Choose a relationship explicitly or supply more evidence for inference. The SDK reads the actual before and after values from committed changes.

The [slide layout example](/demonstrate.ts) applies three properties to two slides. The first proposal allows selective approval. The second is a named operation approved as one unit. Both paths leave the original demonstration intact.

```ts
import { beginDemonstration } from 'editor-sdk'

const deck = session({
  cover: { source: 'deck', value: 20, min: 8, max: 72 },
  closing: { source: 'deck', value: 16, min: 8, max: 72 },
})
const recording = beginDemonstration(deck, ['cover'])
deck.commit([deck.edit('cover', 24)])
deck.commit([deck.edit('cover', 30)])
const resize = recording.finish({
  name: 'match-cover',
  description: 'Apply the cover size ratio to the closing slide',
  mappings: [{ from: 'cover', to: 'closing', mode: 'ratio' }],
})
const localPreview = resize.preview(deck)
if (localPreview[0].value !== 24) throw Error('Wrong transfer')
```

For one transaction, call demonstrate(editor, spec) immediately after the human edit. For a recording, finish or cancel it explicitly. Cancel stops observation and leaves the actual human edits in place. A recording can watch up to 100 fields. It folds multiple changes to a field into the first before value and the last after value. It refuses intervening agent writes, undo, redo, lock cycles and binding replacement on watched fields.

Copy accepts matching scalar types. Delta and ratio require numeric fields. A ratio needs a nonzero starting value. Formatting-only edits require a domain action. A named demonstration remains usable after unrelated commits. Changing a source invalidates it, including after undo. Repeating delta or ratio acts on the destination's current value each time.

## Infer intent from a selection

The [installed deck example](/infer.ts) passes only a destination selection to the agent. The SDK finds the corresponding properties and tests which rule explains all observed edits. No model, prompt or field-pair table is required.

```ts
import { inferDemonstration } from 'editor-sdk'

const titles = session({
  'cover.size': { source: 'deck', value: 20 },
  'intro.size': { source: 'deck', value: 16 },
  'end.size': { source: 'deck', value: 24 },
})
titles.commit([titles.edit('cover.size', 30), titles.edit('intro.size', 24)])
const inferred = inferDemonstration(titles, ['end.size'])
const intent = inferred.decisions[0]
if (intent.reason !== 'matched' || intent.candidates[0].value !== 36)
  throw Error('Review the examples')
```

Within a source, the default role is the path after the first dot. For example, cover.title.size matches end.title.size. Undotted IDs use the entire ID. Give different names the same field role to declare aliases. Crossing source labels requires matching explicit roles. Types and units must agree. Scalar inference does not convert units.

A single numeric edit usually has several explanations. Each candidate reports its mode, operand, projected value and validity against public field bounds and choices. Copy uses the new value, delta adds the operand and ratio multiplies by it. A zero baseline excludes ratio. Multiple explanations stay ambiguous even if bounds exclude some outcomes. Review the alternatives, add another example with a different baseline, or use an explicit mapping. A host may assign the same intentGroup to related fields such as duration and delay. Changing 200 to 100 and 40 to 20 together then establishes a shared factor of 0.5 while each destination still matches its own role.

Read decisions for every destination. Only matched entries enter mappings. Check for protected, unmatched, ambiguous, inconsistent, invalid and unchanged entries before applying a subset. The session checks custom validators, joint constraints and native projections at preview and proposal time.

For one human transaction, pass inferred.mappings to demonstrate. During a recording call recording.infer(targets) before recording.finish. A new watched edit requires fresh inference. Each action pins all supporting examples. Its destinations remain live after binding.

For a scoped agent call tools.inferRepeat(targets) or use tools.inferRepeat() with the current selection. Pass the returned revision and intact mappings to tools.proposeRepeat, including a required view reference when applicable. The report contains only visible evidence and suggests only directly writable targets. Up to 100 visible changes and 100 selected fields are supported. Inference never commits edits. The host must review proposals and retain control of approval.

## Learn a rule from several examples

When copy, delta and ratio cannot explain the edits, inference checks additional rules. A text wrapper preserves each target's own text between a shared prefix and suffix. Boolean inversion requires both directions. Each needs two distinct inputs.

Numeric rules use the full observed range. Affine and power rules require at least three distinct starting values. Power fitting requires positive inputs and outputs. A quadratic needs at least four distinct inputs. At least one input remains available to check the fitted rule, and every observation must agree. An input outside the demonstrated range produces `outside-domain` and no automatic mapping. Inspect the candidates before approving. The host derives coefficients from the original changes again when binding a transfer.

## Transfer intent across different structures

A selection can describe the same interval using two endpoints, a start and length, or a center and length. The [native example](/spans.ts) learns a resize from millisecond endpoint pairs in an array. It updates a nested object and a Map in seconds, preserving each interval's center. The client receives a named action with no direct write access.

```ts
import { inferSpans } from 'editor-sdk'

const ranges = session({
  'a.start': { source: 'sheet', value: 0 },
  'a.end': { source: 'sheet', value: 4 },
  'b.start': { source: 'sheet', value: 10 },
  'b.end': { source: 'sheet', value: 18 },
  'out.center': { source: 'chart', value: 50 },
  'out.length': { source: 'chart', value: 10 },
})
ranges.commit([
  ranges.edit('a.start', 1), ranges.edit('a.end', 3),
  ranges.edit('b.start', 12), ranges.edit('b.end', 16),
])
const resizeSpan = inferSpans(ranges, {
  name: 'resize-span', description: 'Resize around the observed anchor',
  examples: ['a.start', 'a.end', 'b.start', 'b.end'],
  targets: ranges.discover('out.'),
})
if (resizeSpan.reason !== 'matched') throw Error('Review the examples')
const spanPreview = resizeSpan.action.preview(ranges)
if (spanPreview.length !== 1 || spanPreview[0].value !== 5) throw Error('Invalid resize')
```

Call inferSpans on the host immediately after one human transaction. Select complete intervals including unchanged coordinates. A dotted path identifies the parent. Its final segment or explicit field role identifies start, end, center or length. For irregular paths pass arrays of explicit pairs such as `[{ start: 'left', end: 'right' }]` instead. Use positive lengths, matching units within each pair and at most 50 spans in total. The interval adapter converts ms and s. Other units must match.

A translation preserves each length. A resize preserves a common fractional anchor from 0 at the start to 1 at the end. A single resize can have several plausible length rules. Check the reason and candidates. Invalid bindings, protected writes and failed constraints throw. Only a match returns an action. Inspect action.demonstration.spans for the normalized examples, inferred intent and projected positions.

Install the action via setContract and require the complete decision. The action pins every input, even an unchanged center. After an edit to any of those fields, capture a fresh demonstration. A single undo restores the accepted batch across engines.

## Transfer an edit across object graphs

Use the optional editor-sdk/intent entry on the host. Pass a selected graph of examples and one of destinations. Labels on nodes, fields and directed links describe their meaning. The [installed consumer](/intent.ts) translates between a document and a card, with cycles, reordered nodes and different native field names.

```ts
import { graphIntent, preferences } from 'editor-sdk/intent'

const canvas = session({
  ink: { source: 'sheet', value: 'grey' },
  fill: { source: 'poster', value: 'blue' },
})
const graphReviewer = connect(canvas, 'layout', ['ink', 'fill'], { writable: ['fill'] })
canvas.commit([canvas.edit('ink', 'navy')])
const taste = preferences()
const transferJob = graphIntent(graphReviewer, {
  examples: [{ id: 'a', role: 'title', fields: { color: 'ink' } }],
  targets: [{ id: 'b', role: 'title', fields: { color: 'fill' } }],
  preferences: taste,
})
const offer = transferJob.propose()
if (graphReviewer.review(offer.key)[0].value !== 'navy') throw Error('Unexpected proposal')
graphReviewer.reject(offer.key)
```

For native objects call projectGraph(roots, describe). Return a role, semantic fields bound to session IDs and links containing relation and to. Each to is another native object. Identity preserves cycles and shared children. Only references returned by the host are traversed. Use one node for each shared object. Each graph allows 100 nodes and 400 links. Select at most 100 distinct bound fields across the two graphs.

Include unchanged siblings to distinguish repeated roles. Matching compares incoming and outgoing labeled neighborhoods, using the deepest shared context and falling back to roles. Ties stay unresolved. Inspect decisions before calling propose. It includes matched fields by default. For an ambiguous numeric change, pass an explicit list of target and mode pairs such as `[{ to: 'px', mode: 'ratio' }]`. Use scalar inference for fitting several observations to one curve. Graph matching resolves one source per destination.

Create a job after a human commit. Supply basedOn when the contract requires a view. The host checks the selected read scope and direct grants. Inspect host.demonstration(key).graph and host.review(key) together. Every selected coordinate is a dependency. Approval is atomic. Keep topology changes reflected in versioned fields or replace the contract when external links change.

## Bind selected paths and records

The [transfer example](/transfer.ts) learns a sizing preference on a cover and a poster, then applies it to a catalog. Pass authorized field IDs directly to graphIntent to derive the two graphs. Inspect job.bindings before sending a request to a model or reviewing a transfer.

```ts
import { bindGraph } from 'editor-sdk/intent'

const spread = session({
  'page.heading.fontSize': { source: 'page', value: 20, unit: 'px' },
  'card/title/text_size': { source: 'card', value: 16, unit: 'px' },
})
const spreadHost = connect(spread, 'artist', spread.discover(), { writable: ['card/title/text_size'] })
spread.commit([spread.edit('page.heading.fontSize', 30)])
const selected = ['page.heading.fontSize']
const projected = bindGraph(spreadHost, selected)
const layoutJob = graphIntent(spreadHost, {
  examples: selected,
  targets: ['card/title/text_size'],
  task: 'catalog',
  preferences: taste,
})
const adjustment = layoutJob.propose([{ to: 'card/title/text_size', mode: 'ratio' }])
if (spreadHost.review(adjustment.key)[0].value !== 24) throw Error('Unexpected sizing')
spreadHost.reject(adjustment.key)
```

Paths accept dots, slashes and bracketed numeric indices. Indexed siblings have the same role, so position alone cannot resolve a tie. Camel case, spaces, underscores and hyphens are normalized. A small vocabulary groups aliases such as heading and title, colour and color, or textSize and fontSize. An explicit field role overrides the leaf name. Conflicting aliases in one node require explicit bindings. Keep units consistent.

Use bindObjects(host, records, ids) for native records. Each selected record has a unique string id or key. Its type or kind supplies the node role. Bind an own scalar property with the path recordID.property. The adapter compares the value with the live session, skips getters and follows direct references or array members only among selected records. Object IDs, roles and relationship names become model-visible metadata. Choose records accordingly. Use projectGraph for custom identity or relationship schemes. Native topology changes still require a new projection and a contract update or a versioned dependency.

## Transfer a preference across tasks

Pass a stable task family such as poster or catalog, along with the same author profile. Feedback is partitioned by task, node role, property role, value type and unit. Repeating one task cannot establish a cross-task preference. Only positive, unique winners vote. At least two other families must agree and no other winner may disagree. A local review of an eligible choice blocks fallback, including a rejection. A local recommendation needs a unique net score of at least two. Unlabeled legacy profiles stay separate.

Inspect preference or style on the decision. A transferred recommendation has scope transfer and a count of contributing tasks. The profile stores labels and counts. Preset names resolve to the new document's declared choices. Avoid putting private content in task labels. The profile learns from the host's actual review decisions, so use a separate profile for automated evaluation.

For a compound edit call job.compose(parts, generate, signal). Each part declares to, an optional instruction and optional usePreference. The generator receives a detached example and destination for one field and returns a scalar value and a reason. Only explicitly enabled parts use a recommended preset or rule. If the recommended value is already present the SDK skips the part. A request with no changes cannot produce a proposal. The host checks every destination before invoking the generator and rechecks the context between calls. All parts are reviewed together. Keep the per-field instruction self-contained, since the generator receives no other fields.

## Write several fields from one demonstration

In the [writing example](/writing.ts), a forest poster becomes the form reference for a rooftop concert invitation. The first draft has a good title but omits Sunday. The second request asks only for the invitation. The host inspects both fields, accepts them together and undoes the change in one step.

Use job.composeText(spec, generate, signal) on a graph job with unique writable matches. The host chooses a brief and short public aliases such as title and invitation. Each entry in fields names its destination with to. Only free text is eligible. Give each field a short public purpose such as “Invite guests to the rooftop”. Add include for required phrases, maxChars for Unicode code points and minWords for whitespace-separated words. For Chinese text prefer maxChars. Keep exclude local to catch known carryover. Matching ignores case, Unicode canonical differences and repeated whitespace. Latin terms use word boundaries. These checks cannot determine truth or tone.

The adapter receives prompt, keys and attempt. Return a JSON string mapping each requested alias to a string. The prompt contains the brief, aliases, purposes, required terms and approximate length and final punctuation of each example. By default the SDK checks exact bounds locally and only sends a missed bound on retry. Set restrictNumbers to true to reject digit sequences missing from the brief, required phrases and alternatives. This catches many invented times or prices. Spelled-out quantities and the meaning of a number still require review. Choose these public inputs carefully. The SDK leaves original strings, field paths, exclude terms and review history out of the request. The packaged Skill includes an optional single writing cue. Compare it against a bare request on your own model. Load integration instructions separately when building a host.

Set repair to true to allow one more request for failed fields. The default is one request. An optional synchronous validate(draft) sees the complete, frozen text by alias after per-field checks. Return an array of aliases to rewrite or an empty array to proceed. For example, check that a button and a paragraph describe the same action. The retry carries a generic hint. Put all public facts needed to resolve a conflict in the brief. Invalid JSON, extra keys, non-string values and stale authorizations stop the operation. Budget and cancel work in the adapter across both attempts.

List any additional destinations under preferences to resolve recommended rules or presets locally. A missing recommendation stops the job before generation. Inspect host.review before choosing accept or reject. A passing validator still requires review for meaning and style.

## Transfer the intent of a rewrite

Supply an audience such as festival visitors to give the model a reader and show the field limits up front. The SDK compares the original and edited examples locally. It can detect a newly introduced question, exclamation, direct address, first-person plural, shorter phrasing or multi-line layout. The provider receives short hints in place of the original text. Address and voice detection use a small English and Chinese vocabulary. Tone, translation quality and the meaning of exceptions still require review.

Set preserveForm to true when a newly introduced question mark, exclamation mark or line count must carry over. This also enables compact instructions without an audience. Direct address and shorter phrasing remain suggestions. Use anyOf for public alternatives when a fact has several acceptable expressions. Keep avoid local to one field, for example to prevent a confirmation button from saying “Cancel” while allowing the body to explain cancellation. Use validate to check relationships across fields.

### Check a claim before review

A direction to use the garden gate can omit the reason. When the closure matters, add a local check to the notice field.

```ts
const notice = {
  to: 'event.card.notice',
  include: ['garden gate'],
  checks: [{
    test: (text: string) => /west entrance (?:is )?closed\b/i.test(text),
    hint: 'State that the west entrance is closed',
  }],
}
```

Each field accepts up to 16 synchronous checks. A test receives the original nonblank string and must return a boolean. Keep tests pure. With repair enabled, only failed checks add their public hints (up to 256 UTF-16 units each) to the retry. Keep private data out of hints. The adapter never receives the test function or rejected copy. A thrown error stops that job. A second failure leaves the document untouched.

Use include for literal terms and validate for relationships between fields. A pattern can reject valid paraphrases or accept misleading context. Review the result before applying it.

## Combine related briefs

In the [two-venue example](/briefs.ts), the same public program supplies two different sets of admission rules. The SDK sends both briefs in one request. Only the second venue needs a new paragraph. The first venue accepts its proposal and the second declines.

Call composeTextBatch from editor-sdk/intent with up to 32 pairs of job and spec, a generator and an optional signal. Return a JSON object keyed by the supplied aliases b0, b1 and so on, each containing a draft. The aliases keep their original indices on retry. Results follow input order. Inspect each settled result and review every fulfilled proposal through its own host. An invalid outer envelope fails the waiting group. Invalid individual drafts fail independently. A shared request is never an atomic transaction across sessions.

Set transferConstraints on a TextBrief to infer constraints separately for each demonstrated field. For example, removing “today” and adding “may” teaches the next draft to omit relative dates and preserve uncertainty. The SDK sends short instructions and checks the draft locally. Enable repair to retry failed fields once. English and Chinese phrase checks can miss paraphrases or accept a qualifier attached to the wrong claim. Review actors, conditions and exceptions against the target before approval.

Use composeTextBatch(items, generate, signal, { adaptive: true, maxItems: 8, maxChars: 8192 }) to group short requests and isolate complex ones. The planner estimates work from pending fields, prompt length, constraints and validation. It recomputes groups on repair. maxChars counts UTF-16 units including the envelope. An oversized single request fails before dispatch. Keep provider token limits in the adapter.

Only group inputs that may share one model context. Instructions in one brief can affect another. Keep confidential workspaces separate and treat every draft as untrusted. The adapter owns context limits, cancellation and transport. This optimization has no effect on deterministic edits.

## Ask a model for a novel edit

Call job.reason(adapter, instruction, signal) explicitly. The adapter gets a detached request containing the two declared graphs, scoped field metadata, selected human changes, candidate decisions and the optional instruction. Supply only labels, sources and fields the chosen provider may receive. Treat field text as untrusted content. Keep credentials and network access inside your own adapter.

Return a JSON string with exactly one edits array. Every entry cites a changed example ID, a writable destination ID, a scalar value and a short reason. For example, the response for a title adaptation could be

```json
{"edits":[{"from":"name","to":"caption","value":"Summer glow","reason":"Carry the light motif into the new season"}]}
```

The model may propose values outside the deterministic candidates. The SDK checks types, grants, versions, constraints and native projections before returning a pending proposal. It cannot verify the model's interpretation. Review reasons as plain text. Cancellation discards late output. Forward the signal inside the adapter to interrupt provider work. An invalid response or stale context fails the call. No provider is bundled or invoked by default.

## Learn from review

Create a separate preferences() profile per author and workspace. Pass it to graphIntent. Explicit acceptance and rejection count once per rule and semantic context per proposal. Contract replacement and abandoned drafts contribute nothing. The score is acceptances minus rejections. A unique leader with a score of at least two appears as a recommendation. Ambiguous transfers still need a choice.

Optionally map destination IDs to named presets in styles, for example `{ fill: { coral: '#f55' } }`. Values must belong to the field's declared choices. A reviewed model proposal can teach a named preset, never arbitrary output text. Only context labels, rule or preset names and counts are retained. Keep these labels non-sensitive. The profile caps history at 512 entries. Persist profile.snapshot() in host storage, restore with preferences(saved), or call clear() to forget. Clear also prevents outstanding feedback from repopulating the profile. Undoing a document edit does not retract an explicit review decision.

## Replace an editing contract

Continue with the recorded action. The host keeps the same connection and replaces its capabilities. The client discovers the new action and requests a proposal. Only the host decides.

```ts
const presenter = connect(deck, 'layout', ['cover', 'closing'], { writable: [] })
presenter.setContract({ actions: [resize] })
const layout = presenter.tools
const recipe = layout.inspectAction('match-cover')
const request = layout.proposeAction(recipe.name, {}, recipe.targets)
const basis = presenter.demonstration(request.key)
const preview = presenter.review(request.key)
// After human approval
presenter.accept(request.key)
const verified = layout.verifyDecision(request.key)
presenter.setContract({})
if (layout.actions().length || !verified[0].unchanged) throw Error('Unexpected contract')
```

Host-only setContract replaces actions, views, requiredView and writable together inside the existing read scope. Omitted lists are empty. Use setScope separately to change what a participant can read. A replacement rejects outstanding proposals and invalidates old action specifications and view references. A duplicate action or view name or a missing required view fails before installation. Read tools.contract().version after a change, refresh cached permissions and always forward the complete targets returned by inspectAction, including their contract versions. A contract update does not change document history.

For one-off repetition, use tools.demonstration() to inspect the latest human change. Pass the source's current.version and up to 100 mappings to tools.proposeRepeat. Each mapping contains from, to, mode and the inspected destination version. The host calculates all values, enforces direct write grants and can approve only selected destinations. Pass the required view reference as the third argument when needed. For named actions use tools.demonstration(name) to inspect the captured changes and current constraints. A client can send data mappings. Only trusted host code installs executable actions and views.

## Choose the right representation

Use view to share a pure, named projection between a host and its scoped tools. The [report example](/report.ts) exposes the same 90 daily measurements as a JSON summary, a Markdown table and an SVG trend. The client requests just the summary to propose a headline. The host rejects an outdated headline when a measurement changes.

```ts
import { view } from 'editor-sdk'

const report = session({
  visits: { source: 'day.csv', value: 42 },
  title: { source: 'report.md', value: 'Today' },
})
const summary = view({
  name: 'summary', description: 'Daily count',
  mediaType: 'text/plain', targets: ['visits'],
}, read => read('visits') + ' visits')

const reviewer = connect(report, 'writer', ['visits', 'title'], {
  views: [summary], requiredView: 'summary', writable: ['title'],
})
const tools = reviewer.tools
const [choice] = tools.views(0, 'visits')
const data = tools.readView(choice.name)
if (data.unchanged || typeof data.content !== 'string') throw Error('Expected text')
const title = tools.inspect('title')
const suggestion = tools.propose(
  [{ id: title.id, value: data.content, version: title.version }],
  { name: data.name, version: data.version },
)
const evidence = reviewer.context(suggestion.key)
const edits = reviewer.review(suggestion.key)
// The host shows the evidence and edits together before approval.
reviewer.accept(suggestion.key)
const proof = tools.verifyDecision(suggestion.key)
if (!proof[0].unchanged) throw Error('The accepted field has changed')
```

Use discover(offset, prefix) to narrow the field list. Call views(offset, target) or actions(offset, target) to find related capabilities. Omit the target to browse all available choices. Each page has up to 20 entries. Listing views never runs the renderer. Keep the version returned by readView and pass it as the second argument on subsequent reads. An unchanged response omits the content. Discard cached versions when reconnecting.

Pass the view name and version as the second argument of propose or fourth argument of proposeAction. Set requiredView on a connection to enforce this for every proposal. The host rechecks the view at review and acceptance. A change to any declared input, including a lock or undo, requires fresh evidence. The host can replace the active list with setViews. Replacing a renderer invalidates proposals based on it. The verifyDecision tool compares each visible accepted field’s current version with its commit revision. An unchanged value alone cannot establish that no other edit occurred.

Register only trusted synchronous renderers. Read declared fields through the supplied function and return JSON-compatible data. Keep external state out of a renderer. Replace the view when its logic changes. All input fields must be readable by the caller. A view grants no write access. A current view reference establishes freshness. The host still reviews the proposed interpretation and validates all writes.

## Refresh only changed fields

Call observe with up to 100 distinct scoped IDs. Omit versions for the first read. Keep the returned versions in your integration. Further reads return current values for changed versions and the IDs of removed bindings. The result includes lock changes and undo. A scope reduction or pause can deny the request. Refresh the permitted targets before retrying.

```ts
const start = agent.observe([{ id: 'page.title' }, { id: 'outline.label' }])
const watch = start.changed.map(({ id, version }) => ({ id, version }))
editor.lock('page.title')
const delta = agent.observe(watch)
if (delta.changed.length !== 1 || !delta.changed[0].locked) throw Error('Expected lock')
editor.lock('page.title', false)
```

This is a pull API for the latest state. Intermediate edits can coalesce. Use session subscriptions in the host to handle every committed receipt. Always seek a new decision after a proposal conflict.

## Share an editing session

Create one room on a trusted host. Each connection gets a host-assigned name and a list of field IDs it can see. Share only that participant’s tools through its authenticated connection. Keep room membership, approval and scope changes on the host. See the [shared article example](/shared.ts).

```ts
import { collaborate } from 'editor-sdk/collaboration'

const article = session({
  heading: { source: 'article', value: 'Spring' },
  notes: { source: 'private', value: 'Draft' },
})
const room = collaborate(article)
const writer = room.human('Writer', ['heading', 'notes'])
const copy = await room.agent('Copy editor', ['heading'])
writer.tools.select(['heading', 'notes'], 1)
const visible = copy.tools.peers()[0].selection
if (visible.length !== 1 || visible[0] !== 'heading') throw Error('Invalid selection')
const heading = copy.tools.inspect('heading')
const edit = copy.tools.propose([{ id: heading.id, value: 'Summer', version: heading.version }])
const review = copy.review(edit.key)
// Only the host can accept a reviewed proposal.
copy.accept(edit.key)
room.close()
```

Human tools can commit versioned edits to writable fields. Pass writable as an empty list for a viewer. Agent tools can propose edits and read demonstrations. The agent module loads at the first agent join. Use a monotonically increasing selection number per connection. A late selection returns false. Everyone in a room can see other active participants’ names and roles. Only shared field IDs appear in selections.

Call tools.heartbeat() more frequently than the configured ttlMs, which defaults to 30 seconds. Use leave on disconnect. The host can call room.sweep() periodically to expire silent clients. Reads of peers also check expiry. Rejoining with the same name replaces the old connection and clears its proposals. Use distinct names for simultaneous tabs. Request fresh versions and restart selection numbering on reconnect.

Use room.subscribe for host invalidation after commits, selections, membership changes, proposals and decisions. Notifications in one turn coalesce. Send each client its own filtered peers and observe results. Refresh after a host lock change as well. Never forward raw session receipts to every participant. A removed field needs an explicit new grant after it returns. Restoring a grant cannot resurrect the affected proposal.

## Compare alternatives

Capture only the fields the draft depends on. Preview validates against the current session. Commit rechecks the captured versions and writes one history entry. Intermediate changes are private to the draft.

```ts
const option = draft(editor, ['page.title', 'outline.label'])
option.set('page.title', 'Winter')
option.set('outline.label', 'Winter')
const other = option.fork()
other.set('page.title', 'Snow')
other.set('outline.label', 'Snow')
const alternative = other.preview()
option.commit()
const stale = other.conflicts()
other.discard()
```

A draft is a trusted host tool. Pass only scoped tools to an external actor. A change outside the captured set can proceed while the draft is open. A change inside it requires a fresh decision.

## Change a binding during editing

Use rebind for a trusted host action that changes the set of fields. The third argument of the session validator lists added and removed IDs. Read the candidate state during validation. A removal invalidates old versions even if undo brings the field back. Existing subscriptions for that ID also run on removal, so check has before reading.

```js
const sequence = session({ end: { source: 'clip', value: 1000 } })
sequence.rebind({
  add: { beat: { source: 'clip', value: 600, min: 0 } },
  edits: [sequence.edit('end', 1200)]
})
sequence.undo()
```

The host controls the schema. Give the controller a fresh list of allowed IDs with setScope after a binding change. Agents only receive tools.

## Delegate one action

```js
import { connect } from 'editor-sdk/agent'
const host = connect(s, 'assistant', ['ink'])
const t = host.tools
const { id, version } = t.inspect('ink')
const edit = { id, version, value: '#233344' }
const { key } = t.propose([edit])
host.review(key)
// Only after a person approves
host.accept(key)
t.verify(edit)
```

Give the caller only scoped tools. Never pass the controller, session, DOM or a shell. Authenticate the caller separately. The browser exposes window.motionTools after Review opens in the motion workspace for local harnesses. In a trusted page, call discover(offset) in pages of twenty, inspect(id), demonstration(), select(ids) to place up to six trusted controls in Review, then propose(edits). The Review panel also accepts a JSON array. Treat same-page code as trusted. Production agents need an isolated transport.

Use decision(key) to check pending, accepted or rejected proposals. Accepted IDs identify the approved subset. The connection keeps its last 64 decisions. Take over permanently revokes existing handles and clears pending drafts. Connect tools starts a new connection. A lock freezes the field even for history. Pause disables agent operations. An intervening write invalidates an old proposal even if undo restores the value. Inspect again after a conflict and ask for a new decision. A proposal is an independent parameter draft, not a fork of the entire native artifact.

## Review one proposal in a browser

Call singleReview(host) from editor-sdk/tools on a dedicated connection created by expose. This gives the UI a single pending review. Use the same named action for human edits through its commit method. The browser quick start in the package README shows the complete setup.

| Operation | Behavior |
| --- | --- |
| review.call('editor_actions', {}) | Returns actions with name, parameters and ref. Use a fresh ref for each submission. |
| review.call('editor_propose', { ref, input }) | Returns key and pending status. The private review.pending contains key and changes. A second proposal throws until the first is resolved. |
| review.call('editor_result', { key }) | Returns status. For an accepted key inspect verification to check each field after later edits. |
| review.accept() | Rechecks dependencies. A failed preflight rejects the stale proposal and throws. A storage error during commit leaves it pending for reconciliation. |
| review.reject() | Drops the proposal without editing. Both decision methods return false if there is nothing pending. |
| review.revoke() | Discards pending work and permanently denies calls, including retained functions. |

Keep approval buttons and the review object inside the host. The call method can be passed as a standalone function. Treat a same-page client as trusted. For production isolate the transport from the DOM. This helper owns its connection. Use actionTools with your own queue when handling multiple outstanding proposals. With that lower-level API, failed acceptance leaves the proposal pending until the host decides.

## Change artboards during review

In [Folio](http://localhost:5188/folio/), try Recolor, then Preview on artboards. Switch posters, edit a title, and accept. One undo restores both original colors and keeps your title. Export always reads the committed poster. The Layout button submits the compose action with a preset scale of 82 percent. A caller can choose 50 to 150 percent. Each main artwork contributes four geometry targets. Changing its color preserves that proposal. Changing its position invalidates it, even after undo. Both buttons call the same interface available to an agent. No model runs on the page.

Keep one connection for the lifetime of the collaborator. Store each board's accent in a separate session field. Folio inserts a board subtree with tree.transact and gets its color target from tree.field(board.id, 'accent'). Once the fields exist, install the action from trusted host state.

```js
import { assign, expose } from 'editor-sdk/agent'
import { singleReview } from 'editor-sdk/tools'

const host = expose(editor, 'designer', [])
const review = singleReview(host)

function installAccents(ids) {
  const recolor = assign('recolor', 'Change every artboard accent', {
    color: {
      value: '#7354ed', required: true, to: ids,
      valid: value => typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value)
    }
  })
  review.reject()
  host.setScope(ids)
  host.setContract({ actions: [recolor] })
}
```

Call installAccents initially and whenever an artboard or its accent layer changes identity, including undo and redo. Replacing a layer can reuse a field with exactly the same color and version. Replacing the contract invalidates discovery references in that case. Reject first to clear the pending preview in singleReview. Keep the contract stable during unrelated title and position edits so the user can still approve the color. After takeover, stop updating the connection. The session keeps accepting human edits.

## Connect an agent through MCP

Start with an existing session or federated editor. For example, the [stylesheet editor](/stylesheet.ts) binds a single CSS declaration to css.ink. Its file checks, undo and persistence stay in place. Install @modelcontextprotocol/sdk in the Node host only when using editor-sdk/mcp. The [palette example](/mcp.mjs) uses the same API.

```js
import { assign, expose } from 'editor-sdk/agent'
import { serve } from 'editor-sdk/mcp'

const ink = assign('recolor', 'Change the ink color', {
  color: { to: 'css.ink', value: '#123456' },
})
const host = expose(editor, 'designer', [ink])
const server = await serve(host, review => { reviewQueue.push(review) })
```

Supply your own trusted review queue. Show review.changes to the author. Call review.accept() or review.reject() only on their decision. A stale acceptance throws. Review callbacks stay inside the host. Call host.revoke() to invalidate pending requests and await server.close() to stop serving. Use one connection per client and reserve stdout for MCP.

Each assign parameter maps to its own name by default. Set `to` to a field ID or an array of IDs to rename a parameter or write it to multiple fields. The value is a public default applied when the input omits that parameter. For assign or action, set required to true to reject omission. The sample value is still public and must pass validation. Declare only defaults that are safe to display and apply. Use action for computed edits, conditional writes or custom reads.

The fourth argument to expose is an optional view that becomes mandatory context. The connection can read all declared action and view targets and cannot write directly. Give remote clients only the MCP transport. For multiple views, mixed grants or a separate read scope, use connect. Existing hosts that queue proposal keys can use serveTools(host.tools, notify) from editor-sdk/mcp.

| Tool | Request | Response |
| --- | --- | --- |
| editor_actions | {} or an offset | Up to 20 actions with parameter defaults, one-use refs and any required context |
| editor_propose | ref and an input object | Proposal key and current decision |
| editor_result | key | Pending, rejected or accepted with per-field version checks |

For a synchronous review, the notification callback can return { discover: true } after approval to include the next set of actions. Reuse next.actions and next.context directly. Poll pending keys. If an accepted result already verifies every expected field as unchanged, the edit is confirmed at that revision. Storage acknowledgement is separate. Reinspect conflicts and stop on rejection or revocation.

The bridge retains the latest 64 unused references. A reference pins the original target versions, action contract and required view. Refresh after a failed submission or reconnect. A lost notification can leave a pending key. Check its decision before retrying. To use another transport, expose editingTools and call actionTools(host.tools) once per connection. Dispatch requests through its call(name, args) method and forward new proposal keys to your host review UI. Keep the controller private.

## Revise two notices together

The [two-page example](/relocate.ts) binds three ranges in two known Markdown templates. The planner can propose one relocation. Only the guest meeting time changes. The crew time, headings, credits and whitespace stay outside the writable ranges.

```js
const { editor, host } = notices(guests, crew)
const tools = host.tools
const { targets } = tools.inspectAction('relocate')
const request = tools.proposeAction('relocate', { gate: 'Lake Gate', time: '19:15' }, targets)
const changes = host.review(request.key)
```

Show the changes to the author. Accept the key after approval or reject it. One editor.undo() restores both snapshots. This example keeps the edits in memory. Publishing to two files needs a separate storage transaction. The example expects unique terms in controlled templates. For arbitrary documents, derive approved ranges from a selection or parser.

## Write a document in the studio

Open the [text workspace](/#text/Brief) and choose New document. The first line labels the document in the picker. Write several paragraphs, then select Connect writing tools. Edit the suggested Markdown and choose Propose edit. Review the proposed source alongside the live document. Accept creates one workspace undo step. Reject leaves the document alone.

An external adapter on the page can use the same connection while it is enabled. This example appends a paragraph for review.

```js
const writer = window.textTools
const [id] = writer.discover()
const { version, value } = writer.inspect(id)
writer.propose([{ id, version, value: value + '\n\nDoors open at noon.' }])
```

Edit the original during review to make the proposal stale. Take over discards the pending proposal and revokes the connection. Changing documents or leaving Text also disconnects it. The studio runs no model by default.

Reload the current URL in the same browser to reopen the local document. The URL identifies a field and contains no document text. Use Download Markdown to keep a portable copy, especially if saving fails. Undo history, pending proposals and connections end at reload. The workspace stores one local snapshot and refuses a write if it detects a newer snapshot from another tab. Simultaneous writes can still race.

## Recreating Interfaces · Orbit

Drag the second diamond on Rotation. Shift-click another track to move multiple beats. Space plays, arrows move ten milliseconds and Shift increases that to one hundred. Snap rounds a drag to tenths of a second. The first and last times are fixed. Double-click a lane to insert a key or scrub to a time between beats and press + on the selected track. Drag either Bézier handle, type its coordinates, or choose Linear or Smooth. Every segment uses the curve of its ending key. Delete removes the selected interior keys in one transaction.

Save SVG exports a four-second, script-free looping animation. Use Save still frame for the visible frame. Open Orbit SVG reads the native timing, splines, transforms, title, offset and ink of files exported by this study. The existing document and graph stay in place. Undo reverses the import. The reader requires Orbit bindings and ignores unrelated markup. Keep the original file if it contains other material.

Open Review and choose Repeat timing delta. This local rule transfers the last time change. Compare Preview with Original, uncheck a track, then Accept. Unchecked changes are discarded. Save still frame captures the current frame, including any visible preview. Bound values persist locally on this device.

## Sample a motion track outside the browser

The motion entry works with ordinary arrays. Times may be frames, milliseconds or seconds, as long as the units match and keys are sorted with strictly increasing finite times. Each ending key owns its incoming curve. Coordinates are in the unit square. Sampling outside the range holds the closest endpoint.

```js
import { sample } from 'editor-sdk/motion'
const phase = [
  { time: 0, value: 0 },
  { time: 12, value: 0.25, curve: [0.42, 0, 0.58, 1] },
  { time: 48, value: 1, curve: [0.42, 0, 0.58, 1] }
]
const phaseAtFrameSix = sample(phase, 6)
```

Use segment(keys, time, readTime) with engine-owned keys, then interpolate the two values. This path does a binary search and reads only the active segment. split(curve, x) takes a normalized interior time and returns the normalized value plus the two incoming curves. It throws when the exact subdivision needs handles outside the supported range.

## Other engines

Text uses ProseMirror with CommonMark serialization after idle or blur. Use the native selection and formatting shortcuts. Graph uses React Flow. Drag a node, connect its ports, undo its position or double-click it to open the corresponding motion track. The C++ example accepts two numeric arguments and renders frames in a separate process.

## Boundaries

This build has three tracks, editable interior keyframes and a single local history. It does not execute submitted programs, synchronize peers over a network, or reconstruct source from pixels. Model calls are absent during ordinary editing. The optional Codex CLI study requires a configured account. The local model studies run separately with an external model file and runtime.
