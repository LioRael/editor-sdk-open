# Editor SDK

Create freely. Edit anything.

An open, composable editing framework for humans and agents. TypeScript, ESM, no runtime dependencies. This is a local engineering preview. No package has been published.

## Try the offline Folio demo

Install with `npm ci` and start the dev server with `npm run dev`. Open `http://localhost:5188/folio/`. Select a text layer and choose **Try Offline Demo**. Submit any text to stage a deterministic example proposal (no model or service is used). Preview both changes, deselect the position change, accept the text change and use Undo to restore it.

This repository is an engineering preview. It does not include model credentials, prior conversation records, or historical trial data.

## Browser quick start · human and agent review

For a browser editor with one pending suggestion, the following is the complete SDK setup. Use a bundler such as Vite. No server or MCP package is needed.

```js
import { session } from 'editor-sdk'
import { assign, expose } from 'editor-sdk/agent'
import { singleReview } from 'editor-sdk/tools'

const editor = session({
  width: { source: 'drawing', value: 80, min: 1 },
  height: { source: 'drawing', value: 80, min: 1 },
})
const square = assign('square', 'Set both sides', {
  size: { value: 80, min: 1, required: true, to: ['width', 'height'] },
})
const review = singleReview(expose(editor, 'designer', [square]))
editor.subscribe(() => console.log(editor.read('width')))
square.commit(editor, { size: 90 }) // human edit, one undo step
```

Forward only `review.call(name, args)` across a trusted adapter. After a call, render `review.pending?.changes` in your UI. Each change has id, before, value and version. Render strings as text. The host calls review.accept() or review.reject(), then redraws. Catch stale acceptance errors and redraw in finally. A stale review is rejected even after write and undo. review.revoke() clears the review and disables retained calls permanently. Keep the review object private.

```js
const { actions } = review.call('editor_actions', {})
const { key } = review.call('editor_propose', { ref: actions[0].ref, input: { size: 120 } })
const decision = review.call('editor_result', { key }) // pending until the author decides
```

Use editor.commit([editor.edit(id, value)]) for independent human fields. editor.subscribe(render, id) watches one field. Render initial values yourself. editor.undo() and editor.redo() do nothing when history is empty. For text, use a public nonblank sample value and a valid predicate on both the field and the parameter. An omitted required input, invalid value, unchanged proposal or second pending proposal throws. For changing targets, keep the host returned by expose and [update its scope and contract](docs/guide.md#change-artboards-during-review). See the [review guide](docs/guide.md#review-one-proposal-in-a-browser) for details.

## Start with the editing contract

```ts
import { session } from 'editor-sdk'

const editor = session({
  title: { source: 'brief.md', value: 'Spring' },
  width: { source: 'figure', value: 320, min: 1 },
})
editor.commit([editor.edit('title', 'Summer'), editor.edit('width', 480)])
editor.undo()
```

| Need | Public entry |
| --- | --- |
| Refine a draft in chat and approve selected edits | [treeConversation](docs/guide.md#coauthor-in-the-editor) from `editor-sdk/tools` |
| Let an agent read a subtree and submit an ordered change for approval | [treeReview](docs/guide.md#review-structural-proposals) from `editor-sdk/tools`, optional `serveTree` from `editor-sdk/mcp` |
| Edit ordered nodes, move subtrees and review individual properties | [treeSession](docs/guide.md#edit-an-ordered-tree) from `editor-sdk` |
| Edit fields, declare behavior, compare alternatives | `session`, `action`, `draft` from `editor-sdk` |
| Expose named operations on an existing editor | `assign` and `expose` from `editor-sdk/agent`, optional `serve` from `editor-sdk/mcp` · [Guide](docs/guide.md#connect-an-agent-through-mcp) |
| Discover named actions, propose and check decisions from an agent | `actionTools`, `editingTools` from `editor-sdk/tools` · [CSS host](examples/mcp.mjs) |
| Expose named summaries, tables and visual representations | `view` from `editor-sdk` and `readView` on scoped tools |
| Infer rules and match a selection | `inferDemonstration`, `recording.infer`, `tools.inferRepeat` · [Example](examples/infer.ts) |
| Transfer anchored resizes and translations across native structures | `inferSpans` · [Example](examples/spans.ts) |
| Bind native records and carry preferences across task families | `bindGraph`, `bindObjects`, `job.compose` · [Example](examples/transfer.ts) |
| Adapt related text with one request and optional selective repair | `job.composeText` · [Example](examples/writing.ts) |
| Share a model call across related briefs with independent reviews | `composeTextBatch` from `editor-sdk/intent` · [Example](examples/briefs.ts) |
| Match object graphs, adapt model proposals and learn from reviews | `projectGraph`, `graphIntent`, `preferences` from `editor-sdk/intent` · [Example](examples/intent.ts) |
| Replay real edits across fields | `demonstrate`, `beginDemonstration` from `editor-sdk` |
| Replace live editing capabilities | `setContract` on the host returned by `connect` or `room.agent` |
| Compose native snapshots and explicit source ranges | `engine`, `federate`, `keyedMap`, `sourceText` from `editor-sdk/engines` |
| Save an existing UTF-8 file in Node | `textFile` from `editor-sdk/node` with `federate` and `persist` |
| Restore native undo and redo after reopening | `artifact`, `openHistory` from `editor-sdk/history` |
| Save asynchronously with a storage version | `autosave` from `editor-sdk/storage` |
| Share semantic selections and scoped edits | `collaborate` from `editor-sdk/collaboration` |
| Observe changed fields and delegate proposals with human approval | `connect` from `editor-sdk/agent` |
| Sample temporal data | `sample` from `editor-sdk/motion` |

[Guide](docs/guide.md) · [Edit by demonstration](examples/demonstrate.ts) · [ProseMirror, outline and HTML example](examples/publishing.ts) · [CSS file example](examples/stylesheet.ts) · [HTTP example](examples/remote-note.ts) · [Shared article](examples/shared.ts) · [Restart example](examples/history.ts) · [Report views](examples/report.ts) · [Agent skill](skills/editor-sdk/SKILL.md)

## Try the SDK in isolation

Use Node 22.12+ and npm. Run `npm ci` then `npm run verify:sdk`. The consumer check packs this project, installs the tarball offline into a temporary project, compiles with strict TypeScript and runs a standalone application. The example makes a native document edit during review, accepts a rename across three engines, checks rich marks and untouched source bytes, then reverses the transaction. A second proposal conflicts with a human formatting change even when the title text stays identical. A second consumer writes a CSS file, reopens it, undoes and redoes the edit, then detects a conflicting external write. Two clients then edit a note through a temporary loopback HTTP server. Two child processes exercise author and agent tools through separate IPC channels. Five fresh Node processes verify SQLite history recovery and external conflicts. A report consumer checks view-based review and rejects a stale headline. No browser, model, credentials or separate dev server are needed.


## Verify

| Command | Purpose |
| --- | --- |
| `npm run build` | Emit ESM and declarations, check the studio and compile the guide and static app to site |
| `npm test` | Atomic batches, scoped review, history, locks, competing file writers and SQLite rollback |
| `npm run test:consumer` | Install a tarball offline, type-check and run it outside the repo |
| `node tests/semantic-study.mjs && node --test tests/notice-checks.test.mjs` | Replay adaptive batches and compare local checks on 56 saved drafts |
| `npm run test:authoring` | With the dev server and Chrome, check blank creation, scoped proposals, takeover, reload, conflicting tabs and Markdown export |
| `npm run test:browser` | With local dev server and Google Chrome, exercise UI SDK discovery, motion, partial decisions, text composition, graph and mobile layout |
| `npm run test:motion` | Check insertion, curve editing, protection, independent SVG playback, import, undo and reload |
| `node tests/density.mjs` | Measure 1,203-key playback on the built app at 5190 |
| `npm run bench` | Run browser latency, 10k-record writes, React Flow and SVG measurements |

The last two commands consume model quota. Add `DYNAMIC=1` to the handoff or replay command to insert three keys, edit the title during the handoff and test takeover. They send synthetic fixture data to the configured service. The benchmark scripts refresh their corresponding evidence files. Use the same Chrome channel for comparisons. For a built app, serve site with `npx vite preview --outDir site --port 5190` and set `URL=http://localhost:5190` for browser, handoff or perf. The scale fixture runs on the dev server at 5188.


### Documentation

Run `npm ci` at the repository root to install both the editor and the isolated Docs Site dependencies. Run `npm run build:docs` to rebuild the guide after editing [guide.md](docs/guide.md). The chapter list in [site.mjs](docs/site.mjs) groups its headings into pages. The editor serves the result at [Documentation](http://localhost:5188/docs/) during development and includes it in the production build. The complete guide is available at `/guide.md`, with the Docs SDK index at `/llms.txt`.
