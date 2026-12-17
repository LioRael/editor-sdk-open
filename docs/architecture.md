# Implementation notes · 2026-12-14

The [source index](../evidence/sources.md) pins the default branch revisions inspected for this pass. This is a focused audit of specific execution paths. No upstream editor implementation was vendored. The product brief supersedes earlier ecosystem proposals.

## Composing native engines

The [publishing example](../examples/publishing.ts) keeps ProseMirror state, an outline Map and source text in their original representations. `federate` namespaces the scalar fields exposed by each engine. A commit groups edits by engine, prepares new snapshots, checks their projections and installs the entire set before notifying subscribers. Undo and redo restore recorded snapshots. Reducers must be synchronous and pure. Mutating a previous snapshot or writing to disk inside a reducer breaks this contract.

Use `snapshot` and `adopt` to bring a native edit into session history. Adoption requires a current base. A draft or action tracks versions of its dependencies, so an unrelated edit can coexist with review. An action is approved as a unit. Individual field proposals can also be accepted separately. A draft fork holds a separate set of proposed values within its declared fields.

Each session resolves field IDs and their readers when it mounts the engine. Each commit compares previous and proposed projections against session values and the approved batch. Native adoption does this once while collecting edits. Optional track readers compare immutable native identities with Object.is. A native-only change invalidates the same versions as a scalar edit, and its receipt carries no native object. Only host adoption can initiate this change. A reducer that replaces a tracked node outside its write set fails validation. Within an authorized field the host still owns the reducer and its formatting policy.

Generic reducers can change multiple projections and require full validation of the affected engine. `keyedMap` owns its reducer and can validate each edited key independently. `sourceText` replaces explicit UTF-16 ranges and adjusts following offsets. The host owns parsing and encoding.

## Reviewing a document tree

The host grants `treeReview` access to a subtree and supplies a policy for the proposed result. The provider receives a detached copy through `treeConversation`. The selection tells the provider which node the author is working on. The subtree and policy determine the permitted edits.

A follow-up replaces the pending proposal only after validation. The host can use `include` to preview selected operations in their original order. The SDK rechecks dependencies and policy before changing the preview. Acceptance commits the selected operations in one transaction. Changes to the document or the checked operations invalidate an outstanding response.

Folio keeps separate conversations for each poster. The public demo provider stages a local example proposal without sending the poster or the conversation to a remote service. See the [coauthoring example](guide.md#coauthor-in-the-editor).

## Storage boundary

The optional persist callback receives one batch of native before and after snapshots keyed by affected engine. Preparation and review are pure. During commit the session remains busy at the previous revision until the host acknowledges storage with true. Rejecting or throwing leaves the old snapshots, revision, proposals and history untouched. The same callback runs for native adoption and both history directions. The host must guarantee all-or-nothing storage. The [SQLite test](../tests/storage.test.mjs) demonstrates a conditional update and rollback across two documents. Its value comparison cannot detect an intervening edit that restored the same value. Use monotonic storage versions when this matters.

The [Node helper](../src/node.ts) is a synchronous single-file implementation for trusted local directories. It checks the expected file identity, metadata and exact bytes, syncs a staged sibling and renames it over the destination. The sibling is also the exclusive writer lock. The file must be regular, UTF-8 and have one link. It preserves ordinary permission bits. Ownership, ACLs, extended attributes, directory fsync and recovery of in-memory history after a crash are outside this contract. An uncooperative writer can still race the final rename. Use a transactional backend for stronger isolation. Never accept file paths from agent input.

## Recoverable native history

The optional history entry wraps federate with a bounded log. Its baseline holds one serialized copy of each native source. Each entry stores the origin, target IDs and one UTF-16 replacement per affected source. A cursor records the split between undo and redo. Common prefixes and suffixes are omitted. Widely separated changes can still store most of a source. The codec and storage calls run synchronously at semantic commit boundaries. The host must save the native documents and log together using a storage revision check.

Reopening builds a private session from the baseline, adopts each batch of decoded states, checks the resulting targets, and undoes to the cursor. No storage callback runs during recovery. The serialized result must match each current source. Malformed entries, changed projections or mismatched source contents can block reopening. The log is trusted host data and requires the same protection as archived document contents. There is no cryptographic integrity check. A new session has new local revisions. Do not reuse old edits or replay permissions across sessions.

## Background saves

The optional storage module subscribes to committed receipts. It treats the session at attachment as the loaded baseline. The controller holds a local revision, an acknowledged revision and an opaque backend token. Lock-only changes do not produce document writes. A single asynchronous writer sends full snapshots, skipping intermediate revisions during bursts. Acknowledging an older write advances only its captured revision. While newer work exists the writer continues with the returned token. This design requires a backend that checks the token atomically. History, drafts and unpublished work stay in process memory.

A transient error stops scheduling until retry. A lost acknowledgement can mean a write succeeded remotely. Retrying with the last known token lets the backend reject stale writes. The host must reconcile a conflict explicitly. A local approval remains accepted even if a later save fails. Use a separate storage status for the UI and external acknowledgements.

## Demonstrations and contract lifetime

A demonstration turns selected human changes into a named action on the same session. Its evidence holds only mapped source changes and the allowed destination mappings. Source versions remain pinned. Destination values are read during planning and their versions are checked again at approval. A scoped client can also propose one-off mappings from the last human transaction. The host calculates transfers from real receipts and validates each selected edit through the same session. This path requires direct grants. A named operation can instead grant one specific behavior without raw writes.

Inference runs on demand over a bounded selection. The host supplies roles, units and optional groups through ordinary field bindings. The agent path filters the receipt by read scope before matching. Copy requires equality. Delta and ratio rules must reproduce every example within eight machine epsilons relative to the larger magnitude. Candidate operands explain the result. Only one consistent rule can produce an automatic mapping. Supporting examples become versioned dependencies during binding and approval. Client mappings remain untrusted requests. Hosts recompute values and enforce permissions even for manually authored mappings.

The optional span adapter runs at a transaction boundary. An explicit selection supplies the readable axis and its native projections. The adapter normalizes positions, solves for a common translation or fractional anchor, then fits a length rule. It accepts no client code. All coordinates become dependencies of one named action, including unchanged context. The session checks native round trips before publication. A failed match creates no action.

Fitted curves share the scalar and interval implementation. For x in the observed interval, t = (x − min) / (max − min). Affine and quadratic outputs use base + t × (linear + t × curvature). The power model uses base × (x / min) ^ exponent. At least one distinct observation beyond the fitting points must agree. The fit compares finite values within 64 machine epsilons relative to the larger magnitude. These rules perform interpolation on consistent examples. No statistical confidence estimate is implied.

The optional intent module projects host-selected references into a bounded directed graph. Refinement assigns the same color to nodes with matching previous colors and sorted incoming and outgoing relation multisets across the two graphs. It stops when the partition stabilizes. This supports cycles, shared references and reordered siblings. Symmetric graphs can remain indistinguishable. Hosts define semantic roles and track external link changes through versioned bindings or contract replacement.

Automatic binding projects selected paths into a tree or selected native records into an identity graph. Explicit field roles win over canonical names. Field values are used to check native freshness and never establish identity. Repeated sibling labels can remain ambiguous. Hosts decide which metadata and links can be shared.

Cross-task learning uses a bounded table of per-task review counts. A context key consists of node role, property role, scalar type and unit. With no relevant local review, at least two distinct task families must have the same positive winner. Conflicting winners suppress the recommendation. A named style is resolved against the destination's own declared choices. Composition can apply a recommendation only to a part the host opts in. Each remaining part receives just its source example and destination field. An intervening scope change invalidates the batch before another part is generated.

Graph jobs capture a scoped controller context before inference. The optional model receives detached data without session methods or approval capabilities. Returning JSON never installs behavior. The controller checks the context again on completion, including pause and scope cycles, and submits one atomic proposal. Human decisions can update opt-in counts for transfer rules and named presets. Revocation and contract replacement bypass feedback. The bounded profile belongs to the host. No provider or preference store is imported on the session path.

The [text composer](../src/writing.ts) loads on the first composeText call. The graph job resolves evidence, grants and local recommendations before the adapter runs. The default hints describe length and terminal punctuation. Reader-aware requests derive form changes from the paired human edit. The [batch adapter](../src/text-batch.ts) waits for each active job to finish or request its next round, rechecks scopes before dispatch and returns independent results. No shared queue persists between calls. The host supplies public constraints, owns provider selection and accounts for the token budget. The composer caches valid fields inside one call, rechecks the complete draft locally and offers at most one repair. It discards all draft state after a failure. Both compose paths use the same versioned proposal and decision tracking. No model dependency enters the package.

The recorder observes committed changes only while explicitly active. It preserves the first before and last after value for each watched field. The host is trusted to mark human origins correctly. In a shared session the origin identifies a human role and does not distinguish two human authors. Record only fields under the demonstrator's control. Human gestures remain separate history entries. An accepted transfer is one new undo step.

A complete contract replacement validates the proposed registries first. It installs a fresh generation and closes every pending proposal with a rejection. The generation travels in inspected action targets so an older request cannot invoke a new operation under the same name. Narrower updates through setScope and setViews retain their existing targeted invalidation behavior. Scope, grants and pending approvals belong to a connection and are never serialized into native document history.

## Task-specific representations

A view declares field IDs, a media type and a synchronous renderer. A host can use the same view directly or expose it through connect. The catalog returns only metadata for views whose complete read set is in scope. Discovery and conditional reads avoid rendering unused content. Dependency validation still scans the declared fields. Each mutation in one session advances a shared revision, so every new change to a view input advances the maximum version in its read set. The controller associates that maximum with an issued reference. Registry replacement, lost access and reconnect invalidate old references.

A proposal may depend on a view even when none of the fields it writes appear in the view. A requiredView grant enforces the read on that connection. Direct-write grants, named actions, versioned field checks and approval remain independent. The controller retains only the name and version. It renders the current evidence on request and rejects stale references. This requires deterministic renderers. The reference does not establish that the client understood the content or that the resulting change is correct. The decision check reports whether the session fields still have their accepted versions. Asynchronous storage acknowledgement remains separate.

## Shared sessions

One host serializes edits through the existing session. The optional collaboration entry adds scoped human commits and lazily loads agent proposal handling. Both use the same field access and version checks. Room membership and selections are transient. They never increment the document revision, enter undo history or trigger saves. A selection is a list of field IDs and a per-connection sequence number. Viewers see the intersection of both scopes. Room membership itself is visible to all participants.

A connection expires on missed heartbeats. The host schedules sweeps and owns transport authentication, rate limits and identity assignment. A replacement connection invalidates the previous handle, including pending decisions. Proposal keys are unique for the lifetime of the room. The host must drop messages from prior room instances. Revoking a field invalidates pending writes to it and named actions depending on it. A direct proposal can still be accepted for unaffected fields. Concurrent changes to the same field require fresh inspection and review.

The [two-process fixture](../tests/room-consumer.mjs) passes explicit IPC methods to deterministic clients. It has no public server, replicated history, offline merge or distributed presence service.

## Where a transaction ends

- ProseMirror State applies a filtered root transaction and may append more transactions from plugins. Lexical transforms dirty leaves and elements before committing pending state. CodeMirror maps effects across changes. Flattening those into setter calls would lose positional and composition semantics. Keep the editor state, selection mapping and synchronous input in the engine. Expose a Markdown snapshot on idle or blur here. A native step adapter is still needed for concurrent text rebasing.
- Tiptap ExtensionManager orders plugins and keymaps, BlockNoteEditor caches block identity and exposes grouped transactions, Milkdown coordinates internal and user plugins with cleanup. No fourth plugin lifecycle was needed. The text view owns setup and disposal. Existing ProseMirror history remains local while focused. Cross-engine history has coarser granularity.
- In Docs SDK at local revision 5fd7c8ccd, packages/editor/src/document-surface.ts groups contiguous source spans, guards beforeinput around noneditable atoms and defers work during composition. caret-presentation.ts schedules visual updates and follows composition events. cjk-input.ts avoids rewriting composed text for spacing. A replacement would need to retain source gaps, immutable islands, caret presentation and source-aware Markdown edits. The new text sample only establishes the independent engine boundary. No changes were made to Docs SDK.
- tldraw Store batches atomically and distinguishes remote changes in its history accumulator. Excalidraw separates immediate, eventual and uncaptured changes. React Flow computes element diffs by identity against a lookup. Here drag previews remain local until release. Graph positions and links are parameters, node measurement and visibility remain React Flow concerns.
- Loro finalizes pending edits at fork boundaries. Yjs carries origin and dispatches changed-type and after-transaction observers. Either could transport collaborative data. Neither determines whether a timing override was authorized. This version uses host-owned field revisions and scoped proposals. It has no replica transport, long-lived branch merge or distributed lock protocol.

## Contract and trust

The root module handles explicit scalar fields, synchronous constraints, receipts, per-field subscriptions and session history. A field is a host-owned projection. Neither a source label nor an observed DOM attribute authorizes a write to the original program. A source adapter must retain its own spans, fingerprints and write checks. The C++ adapter passes numeric arguments only. No command text comes from proposals. A child process is not a sandbox for untrusted code.

The optional agent module separates the review controller from callable tools. A proposal snapshots values and versions and does not mutate the artifact. Accepting selected edits revalidates that subset, then closes the entire proposal. Lock transitions change versions, even after unlock. Undo increments versions. Unrelated fields can change independently. One process serializes commits. Without persist the atomic boundary ends at the in-memory session. Subscribers and renderer failures occur after publication. Keep validation pure. Session owners must enforce authentication, quotas, storage policy and revocation.

UI SDK separates its store from the agent snapshot and confirmation bridge. Use its buttons and toggle for surface behavior. The test-only bridge checks accessible discovery. Do not give a remote agent an unrestricted browser with human approval controls. The public Artideck extension reports harness events via a process boundary. Its public artifact skill describes comments and version checks. No inference about private storage or synchronization follows. json-render builds a catalog from a schema and can resolve action confirmations. The current surface only needs a short list of approved field IDs. A host renders inputs from actual field metadata. Consider a catalog when richer generated layouts need composition. No generated JS or arbitrary component names are evaluated.

## Single-proposal review

The [browser helper](../src/tools.ts) owns a dedicated connection and exposes the same three calls as the general bridge. The UI alone receives the pending changes. A second proposal cannot replace an unresolved one. Approval rechecks the original proposal with host.review. If preflight throws, the helper rejects the proposal, removes it from the UI state and propagates the error. A failed commit after that check leaves it pending, including when storage refuses the write. Use the helper for all decisions and revocation on that connection. The lower-level controller keeps its independent queue semantics.

An action parameter marked required still carries a public, validated sample value for discovery. Omission fails before planning. Assignments use the same check for local and remote calls. Explicit false and zero values count as supplied.

## Tool transport

The [action bridge](../src/tools.ts) takes a subset of scoped tools. Discovery holds versioned targets on the host and returns a connection-local reference for each named action. A required view is read once per page. The bridge delegates action planning, conflict checks and decisions to the original connection. Its three calls grant no access to arbitrary writes, approval or contract replacement. Discard the bridge with its connection. References are short lookup keys, never authentication credentials.

The [host helpers](../src/agent.ts) compile assignment mappings into ordinary actions. The read scope is the union of declared targets, including those of the optional required view. Only the three transport tools should cross the process boundary. Raw scoped tools can inspect individual source values. The existing controller still owns contract replacement, pause and revocation.

The [optional MCP entry](../src/mcp.ts) adapts the bridge to one stdio client and suppresses native error text. The host callback queues a proposal or resolves it. Follow-up discovery is explicit because a new required view can disclose more data. The [synthetic study host](../tests/authoring-host.mjs) scripts review for two specific documents. Its fixture writes are sequential, with no multi-file durability guarantee.

## Dynamic motion bindings

The temporal entry has no browser dependencies. The studio searches sorted stable IDs, reads only the active segment and evaluates its incoming cubic Bézier. The media fixture samples ordinary numeric keys in frame units and supplies the resulting phase to C++. Both callers keep their own representation.

Insertion subdivides the curve at the playhead. One host-only rebind transaction adds the new fields and updates the next segment. Validation sees the prospective field set. A removed target disappears from discovery and undo restores it at a fresh revision. Locks reject structural removal. The graph resolves a track’s first beat by current time order. The controller updates its allowlist after structural changes. Proposals can edit the new fields but cannot introduce bindings or run code.

The SVG loop exports animate and animateTransform elements with native values, keyTimes and keySplines. Named bindings identify the track and key order. Import reads known parameters from detached XML and checks the derived Spread animations. The host never inserts imported markup. Unbound content has no round-trip guarantee. Opening a study is a single undoable transaction.

## Limits and next tests

- Orbit retains three tracks and a four-second duration. Its cubic handles are bounded by the unit square. A split that would leave those bounds fails before committing. General binding discovery, annotations, arbitrary source editing and a full media timeline remain open.
- Durable edits use browser storage. Locks, presence, history and drafts are process-local. Tab concurrency, authenticated remote presence, background workers and interruption of running model jobs remain open. Pause denies tools and acceptance. Take over revokes retained handles and clears pending work. Reconnecting creates a new controller. This does not terminate an external process.
- The Docs SDK compiler produces a local guide with a live workspace preview and Markdown projection. Type declarations supply the reference. A multi-edition reference site, more examples and a packaged Docs SDK showcase remain open.
- No claims of parity with mature editors, token savings, accessibility conformance, production readiness or universal performance. See the measurement notes.
