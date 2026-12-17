import { createSignal, For, createEffect } from 'solid-js'
import { render } from '@solidjs/web'
import { Checkbox, CheckboxIndicator } from '@ui-sdk/solid/checkbox'
import { Button } from '@ui-sdk/solid/button'
import { Toggle } from '@ui-sdk/solid/toggle'
import { Toolbar, ToolbarButton, ToolbarSeparator } from '@ui-sdk/solid/toolbar'
import { Input } from '@ui-sdk/solid/input'
import { Textarea } from '@ui-sdk/solid/textarea'

const icons = {
  cursor: 'M5 3l15 10-7 1-4 7z',
  type: 'M4 7V4h16v3M12 4v16m-4 0h8',
  rect: 'M4 4h16v16H4z',
  circle: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0',
  undo: 'M9 5L4 10l5 5M4 10h10a6 6 0 0 1 6 6v3',
  redo: 'M15 5l5 5-5 5m5-5H10a6 6 0 0 0-6 6v3',
  minus: 'M5 12h14',
  plus: 'M5 12h14M12 5v14',
  download: 'M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5',
  copy: 'M9 9h12v12H9zM15 6V3H3v12h3',
  frame: 'M6 3v18M18 3v18M3 6h18M3 18h18',
  trash: 'M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7',
  lower: 'M4 4h12v12H4zM9 19v1h11V9h-1',
  raise: 'M8 8h12v12H8zM5 15H4V4h11v1',
  fontSize: 'M3 6h11M8.5 6v13M14 11h8m-4 0v8',
  spark: 'M10 4Q11 12 19 13Q11 14 10 22Q9 14 1 13Q9 12 10 4ZM19 2v6m-3-3h6',
  palette: 'M12 3a9 9 0 1 0 0 18c4 0-1-6 4-6h2c5 0 4-12-6-12ZM7 12h.4M10 8h.4M15 8h.4',
  cloud: 'M6 18a5 5 0 0 1-1-10 7 7 0 0 1 13 1 4.5 4.5 0 0 1 0 9M9 15l3 3 6-7',
  wave: 'M2 9q5-8 10 0t10 0M2 15q5-8 10 0t10 0',
  line: 'M3 12h18',
  star: 'M12 2v20M2 12h20M5 5l14 14M19 5L5 19',
}

function Icon(props: { name: keyof typeof icons }) {
  return (
    <svg
      class="icon"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="1.7"
      stroke-linecap="round"
      stroke-linejoin="round"
      aria-hidden="true"
    >
      <path d={icons[props.name]} />
    </svg>
  )
}
type Board = { id: string; name: string; accent: string; active: boolean; layers: Layer[] }
type Layer = {
  id: string
  kind: keyof typeof icons
  text?: string
  name: string
  color: string
  selected: boolean
}
const [boards, setBoards] = createSignal<Board[]>([])
const [layers, setLayers] = createSignal<Layer[]>([])
type Change = {
  layout: boolean
  id: string
  before: string
  value: string
  board: Board
  number: string
}
const selected = () => layers().find((l) => l.selected)
const [review, setReview] = createSignal({
  canCompose: false,
  pending: false,
  disconnected: false,
  status: '',
  choices: [] as { label: string; checked: boolean }[],
  details: [] as string[],
  changes: [] as Change[],
})
type Turn = { prompt: string; message: string; status: string }
const [chat, setChat] = createSignal({ turns: [] as Turn[], error: '', busy: false, canAsk: true })
export { setChat }
const [chatOpen, openChat] = createSignal(false)
const [inputs, setInputs] = createSignal<Record<string, string>>({})
const [text, setText] = createSignal('')
const [hex, setHex] = createSignal('')
export { setText, setHex }
const [preview, setPreview] = createSignal(false)
const [zoom, setZoom] = createSignal('')
export { setBoards, setLayers, setReview, setPreview, setZoom }

function Thumbnail(props: {
  preview?: boolean
  board: Board
  draw: (svg: SVGSVGElement, board: Board, color: string) => void
}) {
  let node!: SVGSVGElement
  createEffect(
    () => props.board,
    (b) => props.draw(node, b, b.accent),
  )
  return (
    <svg
      ref={node}
      viewBox="0 0 600 800"
      aria-hidden="true"
      width={props.preview ? 30 : undefined}
      height={props.preview ? 40 : undefined}
      data-preview={props.preview ? undefined : ''}
    />
  )
}

type Actions = Record<
  | 'accept'
  | 'reject'
  | 'takeover'
  | 'remix'
  | 'compose'
  | 'propose'
  | 'zoom-in'
  | 'zoom-out'
  | 'zoom'
  | 'add-board'
  | 'duplicate-board'
  | 'select'
  | 'undo'
  | 'redo'
  | 'add-text'
  | 'add-shape'
  | 'add-circle'
  | 'raise'
  | 'lower'
  | 'export'
  | 'delete',
  () => void
> & {
  ask: (prompt: string) => Promise<boolean>
  include: (index: number, checked: boolean) => boolean
  resetChat: () => void
  stop: () => void
  draftText: (value: string) => void
  choose: (id: string) => void
  open: (id: string) => void
  preview: (enabled: boolean) => void
  draw: (svg: SVGSVGElement, board: Board, color: string) => void
}
export function mount(actions: Actions) {
  const board = () => boards().find((b) => b.active)
  const prompt = () => inputs()[board()?.id ?? ''] ?? ''
  function setPrompt(value: string) {
    const id = board()?.id
    if (id) setInputs({ ...inputs(), [id]: value })
  }
  function focusPrompt() {
    requestAnimationFrame(() => document.getElementById('prompt')?.focus())
  }
  async function send() {
    if (!prompt().trim() || !chat().canAsk || chat().busy) return
    const value = prompt(),
      id = board()?.id
    const sent = await actions.ask(value)
    if (board()?.id !== id) return
    if (sent && prompt() === value) setPrompt('')
    focusPrompt()
  }
  render(() => {
    let log!: HTMLDivElement
    createEffect(
      () => chat().turns.at(-1)?.message,
      () => {
        requestAnimationFrame(() => {
          log.scrollTop = log.scrollHeight
        })
      },
    )
    return (
      <>
        <header>
          <div class="brand">
            <svg width="26" height="28" viewBox="0 0 26 28" fill="currentColor">
              <path d="M2 2h24l-5 7H2zm0 9h18l-5 7H2zm0 9h11l-5 7H2z" />
            </svg>
            Folio
          </div>
          <div class="project">Exhibition Series</div>
          <span id="saved" title="Saved locally">
            <Icon name="cloud" />
          </span>
          <Toolbar aria-label="Editing tools">
            <ToolbarButton
              id="select"
              class="primary"
              title="Select (V)"
              aria-label="Select (V)"
              onClick={actions['select']}
            >
              <Icon name="cursor" />
            </ToolbarButton>
            <ToolbarButton
              id="add-text"
              title="Add text (T)"
              aria-label="Add text (T)"
              onClick={actions['add-text']}
            >
              <Icon name="type" />
            </ToolbarButton>
            <ToolbarButton
              id="add-shape"
              title="Add rectangle (R)"
              aria-label="Add rectangle (R)"
              onClick={actions['add-shape']}
            >
              <Icon name="rect" />
            </ToolbarButton>
            <ToolbarButton
              id="add-circle"
              title="Add circle (O)"
              aria-label="Add circle (O)"
              onClick={actions['add-circle']}
            >
              <Icon name="circle" />
            </ToolbarButton>
            <ToolbarSeparator />
            <ToolbarButton id="undo" title="Undo (⌘Z)" aria-label="Undo (⌘Z)" onClick={actions['undo']}>
              <Icon name="undo" />
            </ToolbarButton>
            <ToolbarButton
              id="redo"
              title="Redo (⇧⌘Z)"
              aria-label="Redo (⇧⌘Z)"
              onClick={actions['redo']}
            >
              <Icon name="redo" />
            </ToolbarButton>
          </Toolbar>
          <div class="actions">
            <Button id="zoom-out" title="Zoom out" aria-label="Zoom out" onClick={actions['zoom-out']}>
              <Icon name="minus" />
            </Button>
            <Button
              id="zoom"
              title="Fit to workspace"
              aria-label="Fit to workspace"
              onClick={actions['zoom']}
            >
              {zoom()}
            </Button>
            <Button id="zoom-in" title="Zoom in" aria-label="Zoom in" onClick={actions['zoom-in']}>
              <Icon name="plus" />
            </Button>
            <Button id="export" onClick={actions['export']}>
              <Icon name="download" />
              Export SVG
            </Button>
          </div>
        </header>
        <aside class="left">
          <section>
            <div class="row">
              <h2>Artboards</h2>
              <Button
                id="duplicate-board"
                title="Duplicate artboard"
                aria-label="Duplicate artboard"
                onClick={actions['duplicate-board']}
              >
                <Icon name="copy" />
              </Button>
              <Button
                id="add-board"
                title="New artboard"
                aria-label="New artboard"
                onClick={actions['add-board']}
              >
                <Icon name="plus" />
              </Button>
            </div>
            <div id="boards">
              <For each={boards()} keyed={(b) => b.id}>
                {(b, i) => (
                  <Button
                    data-board={b().id}
                    aria-pressed={b().active ? 'true' : 'false'}
                    class={b().active ? 'active' : ''}
                    onClick={() => actions.open(b().id)}
                  >
                    <span class="thumb">
                      <Thumbnail board={b()} draw={actions.draw} />
                    </span>
                    <b>
                      {String(i() + 1).padStart(2, '0')} {b().name}
                    </b>
                  </Button>
                )}
              </For>
            </div>
          </section>
          <div class="row layers-heading">
            <h2>Layers</h2>
            <span id="count">{layers().length}</span>
          </div>
          <div id="layers">
            <For each={layers()} keyed={(l) => l.id}>
              {(l) => (
                <Button
                  class={l().selected ? 'layer active' : 'layer'}
                  aria-pressed={l().selected ? 'true' : 'false'}
                  onClick={() => actions.choose(l().id)}
                >
                  <Icon name={l().kind} />
                  <span>{l().text || l().name}</span>
                  <i style={{ 'background-color': l().color }} />
                </Button>
              )}
            </For>
          </div>
        </aside>
        <main>
          <div id="stage">
            <div id="paper">
              <div class="caption">
                <span>
                  <Icon name="frame" />
                </span>
                <b id="name"></b>
                <span>600 × 800</span>
              </div>
              <svg
                id="board"
                data-preview
                xmlns="http://www.w3.org/2000/svg"
                viewBox="0 0 600 800"
              ></svg>
              <div id="outline" hidden>
                <i data-corner="nw"></i>
                <i data-corner="ne"></i>
                <i data-corner="sw"></i>
                <i data-corner="se"></i>
              </div>
            </div>
          </div>
        </main>
        <aside class="right">
          <section id="chat" data-agent-hidden="" hidden={!chatOpen() || review().disconnected}>
            <div class="row">
              <h2>
                <Icon name="spark" />
                Folio Agent
              </h2>
              <Button
                id="clear-chat"
                disabled={chat().busy || review().pending || !chat().turns.length}
                onClick={actions.resetChat}
              >
                Clear
              </Button>
              <Button id="back-properties" onClick={() => openChat(false)}>
                Properties
              </Button>
            </div>
            <div id="thread" aria-live="polite" ref={log}>
              <div hidden={!!chat().turns.length} class="welcome">
                <strong>What would you like to change?</strong>
                <p>Ask about this artboard or propose edits. You decide what to keep.</p>
                <Button
                  id="example"
                  onClick={() => {
                    setPrompt('Move the selected layer 12 px to the right and add a thin line below it.')
                    focusPrompt()
                  }}
                >
                  Move a layer and add a line
                </Button>
              </div>
              <For each={chat().turns}>
                {(turn) => (
                  <div class="turn">
                    <p>{turn.prompt}</p>
                    <div>{turn.message}</div>
                    <small>{turn.status}</small>
                  </div>
                )}
              </For>
            </div>
            <p id="chat-error" role="alert" hidden={!chat().error}>
              {chat().error}
            </p>
            <div class="context">
              <Icon name="frame" />
              <b>{board()?.name}</b>
              <span>{selected()?.text || selected()?.name || 'Artboard'}</span>
            </div>
            <Textarea
              id="prompt"
              aria-label="Ask Folio Agent"
              value={prompt()}
              rows="3"
              maxlength={4000}
              placeholder={
                chat().canAsk
                  ? review().pending
                    ? 'Refine this draft…'
                    : 'Describe an edit…'
                  : 'Review the proposal first'
              }
              disabled={chat().busy || !chat().canAsk}
              onValueChange={(v, d) => {
                if (d.source === 'agent') return d.cancel()
                setPrompt(v)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && e.keyCode !== 229) {
                  e.preventDefault()
                  void send()
                }
              }}
            />
            <div class="row chat-actions">
              <span>{chat().busy ? 'Working…' : 'Runs a sample proposal locally'}</span>
              <Button id="stop" hidden={!chat().busy} onClick={actions.stop}>
                Stop
              </Button>
              <Button
                id="send"
                class="primary"
                hidden={chat().busy}
                disabled={!prompt().trim() || !chat().canAsk}
                onClick={() => void send()}
              >
                Send
              </Button>
            </div>
          </section>
          <div id="properties" hidden={chatOpen() && !review().disconnected}>
            <section class="row">
              <h2>Properties</h2>
              <Button
                id="delete"
                disabled={!selected()}
                title="Delete layer"
                aria-label="Delete layer"
                data-agent-confirm="Delete the selected layer"
                onClick={actions['delete']}
              >
                <Icon name="trash" />
              </Button>
            </section>
            <div id="empty" hidden>
              Select a layer to edit its properties.
            </div>
            <div id="fields">
              <section>
                <div class="row">
                  <h3>Position & size</h3>
                  <Button
                    id="lower"
                    disabled={!selected() || !!layers().at(-1)?.selected}
                    title="Send backward"
                    aria-label="Send backward"
                    onClick={actions['lower']}
                  >
                    <Icon name="lower" />
                  </Button>
                  <Button
                    id="raise"
                    disabled={!selected() || !!layers()[0]?.selected}
                    title="Bring forward"
                    aria-label="Bring forward"
                    onClick={actions['raise']}
                  >
                    <Icon name="raise" />
                  </Button>
                </div>
                <div class="grid">
                  <label>
                    X<input type="number" id="x" aria-label="X position" />
                  </label>
                  <label>
                    Y<input type="number" id="y" aria-label="Y position" />
                  </label>
                  <label>
                    W<input type="number" min="1" id="width" aria-label="Width" />
                  </label>
                  <label>
                    H<input type="number" min="1" id="height" aria-label="Height" />
                  </label>
                </div>
              </section>
              <section id="typography">
                <h3>Typography</h3>
                <Textarea
                  id="text"
                  value={text()}
                  onValueChange={(v, d) => {
                    if (d.source === 'agent') return d.cancel()
                    setText(v)
                    actions.draftText(v)
                  }}
                  aria-label="Text"
                  rows="2"
                  spellcheck="false"
                ></Textarea>
                <select id="font" aria-label="Font">
                  <option>Helvetica Neue</option>
                  <option>Arial</option>
                  <option>Georgia</option>
                  <option>Courier New</option>
                </select>
                <div class="grid">
                  <select id="weight" aria-label="Weight">
                    <option value="400">Regular</option>
                    <option value="500">Medium</option>
                    <option value="700">Bold</option>
                    <option value="900">Black</option>
                  </select>
                  <label>
                    <span>
                      <Icon name="fontSize" />
                    </span>
                    <input id="font-size" aria-label="Font size" type="number" min="1" />
                  </label>
                </div>
              </section>
              <section>
                <h3>Fill</h3>
                <div class="fill">
                  <input id="color" type="color" aria-label="Fill color" />
                  <Input
                    id="hex"
                    value={hex()}
                    onValueChange={(v, d) => {
                      if (d.source === 'agent') return d.cancel()
                      setHex(v)
                    }}
                    aria-label="Hex value"
                    maxlength="7"
                  />
                  <span>100%</span>
                </div>
              </section>
            </div>
          </div>
          <section id="agent" data-agent-hidden="">
            <div class="row">
              <span>
                <Icon name="spark" />
              </span>
              <h2 hidden={!chatOpen() && !review().disconnected}>Review</h2>
              <Button
                id="ask-agent"
                hidden={chatOpen() || review().disconnected}
                onClick={() => {
                  openChat(true)
                  focusPrompt()
                }}
              >
                Try Offline Demo
              </Button>
              <Button
                id="takeover"
                title="Permanently disconnect agent"
                hidden={review().disconnected}
                onClick={actions['takeover']}
              >
                Take over
              </Button>
            </div>
            <p id="status" aria-live="polite">
              {review().status}
            </p>
            <div id="preview">
              <For each={review().choices} keyed={false}>
                {(choice, i) => (
                  <label class="choice">
                    <Checkbox
                      checked={choice().checked}
                      disabled={chat().busy}
                      aria-label={choice().label}
                      onCheckedChange={(next, d) => {
                        if (d.source === 'agent' || !actions.include(i, next === true)) d.cancel()
                      }}
                    >
                      <CheckboxIndicator>✓</CheckboxIndicator>
                    </Checkbox>
                    <span>{choice().label}</span>
                  </label>
                )}
              </For>
              <For each={review().details}>{(detail) => <p class="operation">{detail}</p>}</For>
              <For each={review().changes} keyed={(c) => c.id}>
                {(c) => (
                  <div>
                    <Thumbnail board={c().board} draw={actions.draw} preview />
                    {c().number} · {!c().layout && <i style={{ 'background-color': c().before }} />}
                    {c().before.toUpperCase()} →{' '}
                    {!c().layout && <i style={{ 'background-color': c().value }} />}
                    {c().value.toUpperCase()}
                  </div>
                )}
              </For>
            </div>
            <div class="suggestions" hidden={review().pending || review().disconnected || chat().busy}>
              <Button
                id="propose"
                hidden={review().pending || review().disconnected}
                onClick={actions['propose']}
              >
                Recolor
              </Button>
              <Button id="compose" hidden={!review().canCompose} onClick={actions.compose}>
                Layout
              </Button>
              <Button id="remix" onClick={actions.remix}>
                Remix
              </Button>
            </div>
            <Toggle
              id="compare"
              hidden={!review().pending}
              pressed={preview()}
              onPressedChange={actions.preview}
            >
              {preview() ? 'Show original' : 'Preview on artboards'}
            </Toggle>
            <div class="grid" id="decision" hidden={!review().pending}>
              <Button id="reject" onClick={actions['reject']}>
                Reject
              </Button>
              <Button id="accept" disabled={chat().busy} class="primary" onClick={actions['accept']}>
                {review().choices.length
                  ? 'Accept ' +
                    review().choices.filter((c) => c.checked).length +
                    ' of ' +
                    review().choices.length
                  : 'Accept'}
              </Button>
            </div>
          </section>
        </aside>
      </>
    )
  }, document.getElementById('folio')!)
}
