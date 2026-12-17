import {
  setChat,
  setText,
  setHex,
  mount,
  setBoards,
  setLayers,
  setReview,
  setPreview,
  setZoom as displayZoom,
} from './ui.tsx'
import { treeSession, action } from 'editor-sdk'
import { assign, expose } from 'editor-sdk/agent'
import { singleReview, treeReview, treeConversation } from 'editor-sdk/tools'

const $ = (id) => document.getElementById(id)
function svg(tag, attrs = {}, parent) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag)
  for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value)
  parent?.append(el)
  return el
}
const uid = () => 'f' + crypto.randomUUID().replaceAll('-', '')
const hex = (v) => typeof v === 'string' && /^#[0-9a-f]{6}$/i.test(v)
const ink = '#11110f'
const shape = (kind, name, x, y, width, height, color = ink) => ({
  id: uid(),
  kind,
  name,
  x,
  y,
  width,
  height,
  color,
})
function type(text, x, y, width, height, size, tracking = 0, weight = 700) {
  return {
    ...shape('type', 'Text', x, y, width, height),
    text,
    size,
    tracking,
    weight,
    font: 'Helvetica Neue',
  }
}
function poster(second) {
  const title = second ? 'Form' : 'Motion'
  return {
    id: uid(),
    name: title,
    background: second ? '#ffed64' : '#fff4db',
    layers: [
      {
        ...shape(second ? 'fan' : 'wave', second ? 'Radial study' : 'Kinetic wave', 25, 241, 550, 452),
        accent: true,
      },
      shape('line', 'Bottom rule', 28, 715, 544, 2),
      shape('star', 'Festival mark', 28, 736, 42, 42),
      type('Folio Design\nGallery', 83, 737, 167, 40, 20, -0.6),
      type(second ? '06.09—24.11' : '24.05—18.08', 302, 734, 270, 43, 51, -2.8),
      shape('line', 'Top rule', 28, 174, 544, 2),
      type('International Exhibition\nof Graphic Design', 28, 188, 181, 34, 16, -0.35),
      type(
        second ? 'Studies in Structure\nSeries No. 02' : 'Studies in Movement\nSeries No. 01',
        271,
        188,
        155,
        34,
        16,
        -0.35,
      ),
      type('Zürich, CH\n2026', 496, 188, 76, 34, 16, -0.35),
      type(title, 22, 24, 553, 132, 174, -11),
    ],
  }
}
const layerId = (id) => typeof id === 'string' && /^[a-zA-Z][a-zA-Z0-9_-]{0,63}$/.test(id)
const storageKey = 'folio.series.v1'
function restore() {
  try {
    const data = JSON.parse(localStorage.getItem(storageKey))
    if (
      data?.boards.length &&
      new Set(data.boards.flatMap((b) => [b.id, ...b.layers.map((l) => l.id)])).size ===
        data.boards.reduce((n, b) => n + 1 + b.layers.length, 0) &&
      data.boards.every(
        (b) =>
          /^f[a-f0-9]{32}$/.test(b.id) &&
          hex(data.colors[b.id]) &&
          hex(b.background) &&
          b.layers.every(
            (l) =>
              layerId(l.id) &&
              hex(l.color) &&
              [l.x, l.y, l.width, l.height].every(Number.isFinite) &&
              l.width > 0 &&
              l.height > 0 &&
              (l.kind !== 'type' || typeof l.text === 'string'),
          ),
      )
    )
      return data
  } catch {}
  const boards = [poster(false), poster(true)]
  return { boards, colors: { [boards[0].id]: '#ff5017', [boards[1].id]: '#173aea' } }
}
const initial = restore()
const layerNode = ({ id, ...props }) => ({ id, props })
const boardNode = ({ id, layers, name, background }, accent) => ({
  id,
  props: { name, background, accent },
  children: layers.map(layerNode),
})
const tree = treeSession(
  {
    id: 'series',
    props: {},
    children: initial.boards.map((b) => boardNode(b, initial.colors[b.id])),
  },
  (node, key) => {
    if (['width', 'height', 'size'].includes(key)) return { min: 1 }
    if (['color', 'background'].includes(key)) return { valid: hex }
    if (key === 'accent' && typeof node.props.accent === 'string') return { valid: hex }
  },
)
const { editor, field } = tree
const accentId = (id) => field(id, 'accent')
const accent = (id) => editor.read(accentId(id))
function read(changes = []) {
  return tree.read('series', changes).children.map(toBoard)
}
function toBoard({ id, props, children }) {
  return {
    id,
    ...props,
    layers: children.map(({ id, props }) => ({ id, ...props })),
  }
}
let active = initial.active,
  selected = initial.selected
let disconnected = !!initial.disconnected
let zoom = 1,
  drag
function current(boards) {
  if (!boards && active && editor.has(tree.order(active))) return toBoard(tree.read(active))
  boards ??= read()
  return boards.find((b) => b.id === active) || boards[0]
}
active = current(read()).id
if (selected === undefined) selected = current().layers.at(-1)?.id
const selection = (b) => b.layers.find((l) => l.id === selected)
const fill = (b, l) => (l.accent ? b.accent : l.color)
function save(snapshot = read()) {
  const colors = Object.fromEntries(snapshot.map((b) => [b.id, b.accent]))
  const boards = snapshot.map(({ accent, ...board }) => board)
  try {
    localStorage.setItem(storageKey, JSON.stringify({ boards, colors, active, selected, disconnected }))
  } catch {
    $('saved').textContent = 'Unsaved'
  }
}
function editLayer(change) {
  const l = selection(current())
  if (!l) return
  const next = { ...l }
  change(next)
  tree.patch(l.id, Object.fromEntries(Object.entries(next).filter(([k, v]) => l[k] !== v)))
}
function addBoard(copy) {
  if (busy) stop()
  const prior = current()
  const board = copy ? structuredClone(prior) : { name: 'Untitled', background: '#ffffff', layers: [] }
  board.id = uid()
  if (copy) {
    board.name += ' copy'
    board.layers.forEach((l) => (l.id = uid()))
  }
  active = board.id
  selected = board.layers.at(-1)?.id ?? null
  zoom = 1
  tree.transact([{ type: 'insert', parent: 'series', node: boardNode(board, accent(prior.id)) }])
  requestAnimationFrame(() => $('boards').lastElementChild?.scrollIntoView({ block: 'nearest' }))
}

const host = expose(editor, 'designer', [])
const structure = {
  root: 'series',
  description:
    'Series > 600 x 800 boards > layers, back to front. Insert a leaf on a board with a unique alphanumeric ID starting with a letter and exactly {kind: "rect" or "circle", name, x, y, width, height, color: "#rrggbb"}. Move or remove non-accent layers on any board. Set x, y, width, height, text on text layers, or color on non-accent layers. Keep boards intact. Use integer geometry. Index is zero-based after detaching.',
  allow({ before, after, operations }) {
    const boards = new Set(before.children.map((b) => b.id))
    const layers = new Map(before.children.flatMap((b) => b.children.map((l) => [l.id, l.props])))
    const geometry = ['x', 'y', 'width', 'height']
    const shapeKeys = ['kind', 'name', 'color', ...geometry]
    const touched = new Set()
    for (const op of operations) {
      if (op.type === 'insert') {
        const { id, props } = op.node
        if (
          !boards.has(op.parent) ||
          !layerId(id) ||
          !['rect', 'circle'].includes(props.kind) ||
          typeof props.name !== 'string' ||
          !props.name.trim() ||
          props.name.length > 80 ||
          Object.keys(props).length !== shapeKeys.length ||
          !shapeKeys.every((k) => Object.hasOwn(props, k))
        )
          return false
        touched.add(id)
        layers.set(id, props)
      } else {
        touched.add(op.id)
        const target = layers.get(op.id)
        if (!target) return false
        if (op.type === 'set') {
          for (const key of Object.keys(op.props)) {
            if (
              geometry.includes(key) ||
              (key === 'color' && !target.accent) ||
              (key === 'text' && target.kind === 'type')
            )
              continue
            return false
          }
        } else if (target.accent || (op.type === 'move' && !boards.has(op.parent))) return false
      }
    }
    return after.children.every((b) =>
      b.children.every((l) => {
        if (!touched.has(l.id)) return true
        const p = l.props
        return (
          !l.children.length &&
          hex(p.color) &&
          geometry.every((k) => Number.isSafeInteger(p[k]) && Math.abs(p[k]) <= 10000) &&
          (p.kind !== 'type' || p.text.length <= 4096)
        )
      }),
    )
  },
}
const review = treeReview(tree, structure, singleReview(host))
const conversation = treeConversation(review, async (input) => {
  const layers = input.document.children ?? []
  const title = layers.find((node) => node.id === input.selection && node.props.kind === 'type')
    ?? layers.find((node) => node.props.kind === 'type')
  if (!title) throw Error('Select a text layer for the local demo.')
  const text = title.props.text === 'Pulse' ? 'Echo' : 'Pulse'
  const x = title.props.x + (title.props.x > 9994 ? -6 : 6)
  return {
    message: 'Preview a sample title and position change. No data leaves this browser.',
    operations: [{ type: 'set', id: title.id, props: { text } }, { type: 'set', id: title.id, props: { x } }],
  }
})
let requestId = 0,
  busy = false,
  chatError = ''
function updateChat() {
  const turns = conversation
    .history(active)
    .map((turn) => (turn.partial ? { ...turn, status: 'Partially accepted' } : turn))
  const pending = review.pending
  setChat({
    busy,
    error: chatError,
    turns,
    canAsk: !pending || turns.some((t) => t.key === pending.key),
  })
}
function stop() {
  requestId++
  conversation.cancel()
  busy = false
  updateChat()
}
async function ask(prompt) {
  if (busy || disconnected) return false
  const id = ++requestId
  busy = true
  chatError = ''
  updateChat()
  try {
    const turn = await conversation.ask(prompt, active, selected ?? undefined)
    if (id !== requestId) return false
    if (turn.key) {
      comparing = true
      setPreview(true)
      renderReview()
    }
    return true
  } catch (e) {
    if (id === requestId)
      chatError =
        e.message === 'Refresh tree'
          ? 'The document changed. Send again to use the latest version.'
          : e.message
    return false
  } finally {
    if (id === requestId) {
      busy = false
      updateChat()
    }
  }
}
function include(index, checked) {
  const batch = review.inspect()
  if (!batch || busy) return false
  try {
    review.include(checked ? [...batch.included, index] : batch.included.filter((i) => i !== index))
    chatError = ''
    renderReview()
    return true
  } catch {
    chatError =
      batch.included.length === 1 && !checked
        ? 'Keep at least one edit or reject the draft.'
        : 'These edits depend on each other. Keep the required steps.'
    updateChat()
    return false
  }
}
function describeOp(op, batch) {
  const layer = batch.before.children.flatMap((b) => b.children).find((l) => l.id === op.id)
  const name = layer?.props.text || layer?.props.name || op.id
  if (op.type === 'remove') return 'Remove ' + name
  if (op.type === 'insert')
    return (
      'Add ' +
      op.node.props.name +
      ' · ' +
      op.node.props.kind +
      ' at ' +
      op.node.props.x +
      ', ' +
      op.node.props.y +
      ' · ' +
      op.node.props.width +
      ' × ' +
      op.node.props.height +
      ' · ' +
      op.node.props.color +
      ' · ' +
      (op.index === undefined ? 'front' : '#' + (op.index + 1))
    )
  if (op.type === 'move')
    return 'Move ' + name + ' to ' + (op.index === undefined ? 'front' : '#' + (op.index + 1))
  return (
    name +
    ' · ' +
    Object.entries(op.props)
      .map(([k, v]) => k + ' ' + (layer?.props[k] ?? '') + ' → ' + v)
      .join(', ')
  )
}
function remix() {
  const { ref, document } = window.request('editor_tree', {})
  const board = document.children.find((b) => b.id === active)
  const rule = board.children.find(
    (l) => l.props.name === 'Bottom rule' || l.props.name === 'Series stripe',
  )
  const mark = board.children.find((l) => l.props.name === 'Festival mark')
  const operations = []
  if (rule) operations.push({ type: 'remove', id: rule.id })
  if (mark) {
    operations.push({ type: 'move', id: mark.id, parent: board.id })
    operations.push({ type: 'set', id: mark.id, props: { x: 30, y: 739, width: 36, height: 36 } })
  }
  const stripe = shape('rect', 'Series stripe', 28, 706, 544, 8, board.props.accent)
  operations.push({ type: 'insert', parent: board.id, index: 0, node: layerNode(stripe) })
  window.request('editor_propose_tree', { ref, operations })
}

if (disconnected) review.revoke()
let comparing = false,
  canCompose = false,
  membership,
  deciding = false
let message = 'Preview a series-wide change.'
function syncReview(boards) {
  if (disconnected || deciding) return
  // The field version covers its value. A different layer can inherit that
  // same field, so rotate the contract when the visual targets change.
  const next = JSON.stringify(boards.map((b) => [b.id, b.layers.find((l) => l.accent)?.id]))
  const changed = membership !== next
  if (
    review.pending &&
    (review.pending.operations
      ? review.stale()
      : changed || review.pending.changes.some((c) => editor.read(c.id) !== c.before))
  ) {
    review.reject()
    message = 'Artwork changed. Request a new suggestion.'
  }
  if (!changed) return
  const ids = boards.map((b) => accentId(b.id))
  const recolor = assign('recolor', 'Set the main accent on every artboard', {
    color: { value: '#7056ee', required: true, valid: hex, to: ids },
  })
  const actions = [recolor]
  const art = boards.flatMap((b) => b.layers.filter((l) => l.accent))
  canCompose = art.length > 0 && art.length * 4 <= 100
  if (canCompose) {
    const boxes = art.map((l) => ['x', 'y', 'width', 'height'].map((k) => field(l.id, k)))
    actions.push(
      action(
        {
          name: 'compose',
          description: 'Scale the main artwork on each poster around its center, in percent',
          parameters: { percent: { value: 82, min: 50, max: 150, required: true } },
          targets: boxes.flat(),
        },
        ({ percent }, read) => {
          const result = {}
          for (const [x, y, w, h] of boxes) {
            const width = Math.max(1, Math.round((read(w) * percent) / 100))
            const height = Math.max(1, Math.round((read(h) * percent) / 100))
            result[x] = Math.round(read(x) + (read(w) - width) / 2)
            result[y] = Math.round(read(y) + (read(h) - height) / 2)
            result[w] = width
            result[h] = height
          }
          return result
        },
      ),
    )
  }
  host.setScope(actions.flatMap((a) => a.targets))
  host.setContract({ actions })
  membership = next
}
window.request = (name, args) => {
  if (disconnected) throw Error('Agent access revoked')
  if (busy && (name === 'editor_propose' || name === 'editor_propose_tree'))
    throw Error('Finish the current request first')
  const result = review.call(name, args)
  if (name === 'editor_propose' || name === 'editor_propose_tree') renderReview()
  return result
}
function decide(accept) {
  if (disconnected || !review.pending) return
  if (busy) stop()
  chatError = ''
  deciding = true
  try {
    if (accept) review.accept()
    else review.reject()
    message = accept ? 'Applied to the series.' : 'Suggestion rejected.'
  } catch {
    message = 'Could not apply this suggestion. Check for changes.'
  } finally {
    deciding = false
    render()
  }
}
function displayed() {
  if (!comparing || !review.pending) return read()
  return review.pending.operations
    ? review.inspect().after.children.map(toBoard)
    : read(review.pending.changes)
}
function compare(enabled) {
  comparing = enabled && !!review.pending
  setPreview(comparing)
  showArtwork(displayed())
}
function showArtwork(boards) {
  const b = current(boards)
  renderLists(boards, b)
  draw($('board'), b)
  inspect(b)
}
function describeStructure(batch) {
  const place = ({ parent, index }) =>
    batch.before.children.find((b) => b.id === parent).props.name + ' #' + (index + 1)
  return batch.changes.map((change) => {
    const { props, id } = change.node
    const name = props.text || props.name || id
    if (change.type === 'remove') return 'Remove ' + name + ' · ' + place(change.from)
    if (change.type === 'move')
      return 'Move ' + name + ' · ' + place(change.from) + ' → ' + place(change.to)
    if (change.type === 'insert')
      return (
        'Add ' +
        name +
        ' · ' +
        place(change.to) +
        ' · ' +
        Object.entries(props)
          .filter(([k]) => k !== 'name')
          .map(([k, v]) => k + ' ' + v)
          .join(', ')
      )
    const parent = batch.before.children.find((b) => b.children.some((l) => l.id === id))
    return (
      'Edit ' +
      name +
      ' · ' +
      parent.props.name +
      ' · ' +
      Object.entries(change.values)
        .map(([k, v]) => k + ' ' + v.before + ' → ' + v.value)
        .join(', ')
    )
  })
}
function renderReview(before = read()) {
  const pending = !disconnected && review.pending
  if (!pending && comparing) compare(false)
  let batch
  if (pending?.operations) {
    try {
      batch = review.inspect()
    } catch {
      review.reject()
      message = 'Artwork changed. Request a new suggestion.'
      return renderReview(before)
    }
  }
  const after = batch ? batch.after.children.map(toBoard) : pending ? read(pending.changes) : before
  if (comparing) showArtwork(after)
  const layout = pending && !batch && typeof pending.changes[0].value === 'number'
  const changes = []
  if (pending && !batch)
    after.forEach((board, i) => {
      const previous = before[i]
      const box = (b) => b.layers.find((l) => l.accent)
      const size = (l) => l.width + ' × ' + l.height
      if (layout && (!box(board) || size(box(board)) === size(box(previous)))) return
      if (!layout && previous.accent === board.accent) return
      changes.push({
        id: board.id,
        board,
        number: number(i),
        layout,
        before: layout ? size(box(previous)) : previous.accent,
        value: layout ? size(box(board)) : board.accent,
      })
    })
  updateChat()
  const conversational = batch && conversation.history(active).some((t) => t.key === batch.key)
  setReview({
    choices: conversational
      ? batch.operations.map((op, i) => ({
          label: describeOp(op, batch),
          checked: batch.included.includes(i),
        }))
      : [],
    disconnected,
    canCompose,
    details: batch && !conversational ? describeStructure(batch) : [],
    pending: !!pending,
    changes,
    status: disconnected
      ? 'You have control. Agent access revoked.'
      : pending
        ? batch
          ? 'Review layer changes'
          : layout
            ? 'Resize artwork around its center'
            : 'Proposed accent across all artboards'
        : message,
  })
}

// Text boxes scale independently on each axis. Keep the text live in exports.
function drawLayer(parent, l, background, color) {
  const g = svg('g', { fill: color, transform: `translate(${l.x} ${l.y})` }, parent)
  if (parent === $('board')) g.setAttribute('data-layer', l.id)
  if (l.accent && parent.hasAttribute('data-preview')) g.classList.add('accent')
  const { width: w, height: h } = l
  if (l.kind === 'type') {
    const lines = l.text.split('\n')
    const longest = Math.max(1, ...lines.map((line) => line.length))
    const block = svg(
      'g',
      {
        'font-family': l.font + ', Arial, sans-serif',
        'font-size': l.size,
        'font-weight': l.weight,
        'letter-spacing': l.tracking,
        transform: `scale(1 ${h / (l.size * (lines.length - 0.24))})`,
      },
      g,
    )
    lines.forEach((line, i) => {
      const text = svg(
        'text',
        {
          x: 0,
          y: (i + 0.73) * l.size,
          textLength: (w * line.length) / longest,
          lengthAdjust: 'spacingAndGlyphs',
          'xml:space': 'preserve',
        },
        block,
      )
      text.textContent = line
    })
  } else if (l.kind === 'wave') {
    const stack = svg(
      'g',
      { transform: `scale(${w / 550} ${h / 452})`, stroke: background, 'stroke-width': 6 },
      g,
    )
    for (let i = 12; i >= 0; i--) {
      const t = i / 12,
        x = 275 - 98 * Math.sin(2 * Math.PI * t),
        y = 70 + 312 * t
      svg('ellipse', { cx: x, cy: y, rx: 181, ry: 55, transform: `rotate(-14 ${x} ${y})` }, stack)
    }
  } else if (l.kind === 'fan') {
    const fan = svg('g', { transform: `translate(${w / 2} ${h / 2}) scale(${w / 550} ${h / 452})` }, g)
    for (let i = 0; i < 32; i++)
      svg(
        'path',
        { d: 'M0 0Q100 -114 220 -9L220 17Q98 -66 0 0', transform: `scale(1.24 1) rotate(${i * 11.25})` },
        fan,
      )
  } else if (l.kind === 'star') {
    for (let i = 0; i < 6; i++)
      svg(
        'rect',
        { x: w * 0.42, width: w * 0.16, height: h, transform: `rotate(${i * 30} ${w / 2} ${h / 2})` },
        g,
      )
  } else if (l.kind === 'circle') svg('ellipse', { cx: w / 2, cy: h / 2, rx: w / 2, ry: h / 2 }, g)
  else svg('rect', { width: w, height: h }, g)
  if (parent === $('board') && l.kind === 'type')
    svg('rect', { width: w, height: h, fill: 'transparent' }, g)
}
function draw(parent, b, accent = b.accent) {
  parent.replaceChildren()
  svg('rect', { width: 600, height: 800, fill: b.background }, parent)
  b.layers.forEach((l) => drawLayer(parent, l, b.background, l.accent ? accent : l.color))
}
const number = (n) => String(n + 1).padStart(2, '0')
function renderLists(boards, b) {
  setBoards(boards.map((item) => ({ ...item, active: item.id === active })))
  setLayers(
    b.layers
      .slice()
      .reverse()
      .map((l) => ({ ...l, selected: l.id === selected, color: fill(b, l) })),
  )
}
const geometry = ['x', 'y', 'width', 'height']
function outline(l) {
  $('outline').hidden = !l
  if (!l) return
  Object.assign($('outline').style, {
    left: l.x / 6 + '%',
    top: l.y / 8 + '%',
    width: l.width / 6 + '%',
    height: l.height / 8 + '%',
  })
  for (const k of geometry) $(k).value = l[k]
}
function inspect(b) {
  const l = selection(b)
  outline(l)
  $('empty').hidden = !!l
  $('fields').hidden = !l
  if (!l) return
  $('typography').hidden = l.kind !== 'type'
  if (l.kind === 'type') {
    setText(l.text)
    for (const k of ['font', 'weight']) $(k).value = l[k]
    $('font-size').value = l.size
  }
  $('color').value = fill(b, l)
  setHex(fill(b, l).toUpperCase())
}
mount({
  ask,
  stop,
  include,
  resetChat() {
    if (!review.pending && !busy) {
      conversation.clear(active)
      chatError = ''
      updateChat()
    }
  },
  draftText(value) {
    const b = comparing ? current(displayed()) : current(),
      l = selection(b)
    if (!l) return
    l.text = value
    draw($('board'), b)
  },
  accept: () => decide(true),
  reject: () => decide(false),
  takeover: () => {
    disconnected = true
    stop()
    conversation.clear()
    review.revoke()
    save()
    renderReview()
  },
  remix,
  compose: () => {
    const { actions } = window.request('editor_actions', {})
    const { ref } = actions.find((a) => a.name === 'compose')
    try {
      window.request('editor_propose', { ref, input: { percent: 82 } })
    } catch (error) {
      if (error.message !== 'No changes') throw error
      message = 'Artwork is already at its minimum size.'
      renderReview()
    }
  },
  propose: () => {
    const { actions } = window.request('editor_actions', {})
    const color = accent(active).toLowerCase() === '#7354ed' ? '#00a478' : '#7354ed'
    window.request('editor_propose', { ref: actions[0].ref, input: { color } })
  },
  'zoom-in': () => setZoom(zoom * 1.2),
  'zoom-out': () => setZoom(zoom / 1.2),
  zoom: () => setZoom(1),
  'add-board': () => addBoard(false),
  'duplicate-board': () => addBoard(true),
  select: () => choose(null),
  undo: () => editor.undo(),
  redo: () => editor.redo(),
  'add-text': () => addLayer('type'),
  'add-shape': () => addLayer('rect'),
  'add-circle': () => addLayer('circle'),
  raise: () => moveLayer(1),
  lower: () => moveLayer(-1),
  export: () => {
    const b = current()
    const art = svg('svg', { viewBox: '0 0 600 800', width: 600, height: 800 })
    draw(art, b)
    const data = new XMLSerializer().serializeToString(art)
    const link = document.createElement('a')
    link.href = URL.createObjectURL(new Blob([data], { type: 'image/svg+xml;charset=utf-8' }))
    link.download = 'Folio-' + b.name + '.svg'
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 10000)
  },
  delete: removeLayer,
  choose,
  draw,
  preview: compare,
  open(id) {
    if (busy) stop()
    chatError = ''
    active = id
    selected = current().layers.at(-1)?.id ?? null
    zoom = 1
    render()
  },
})
const workspace = document.querySelector('main')
function resize() {
  const scale =
    Math.max(0.1, Math.min((workspace.clientWidth - 96) / 600, (workspace.clientHeight - 96) / 800)) *
    zoom
  $('paper').style.width = 600 * scale + 'px'
  $('paper').style.height = 800 * scale + 'px'
  displayZoom(Math.round(scale * 100) + '%')
}
function setZoom(value) {
  zoom = Math.max(0.35, Math.min(4, value))
  resize()
  workspace.scrollLeft = (workspace.scrollWidth - workspace.clientWidth) / 2
  workspace.scrollTop = (workspace.scrollHeight - workspace.clientHeight) / 2
}
window.addEventListener('resize', resize)

function render() {
  if (deciding) return
  drag = null
  const boards = read(),
    b = current(boards)
  if (active !== b.id) {
    active = b.id
    selected = b.layers.at(-1)?.id ?? null
  }
  if (!selection(b)) selected = null
  syncReview(boards)
  $('name').textContent = number(boards.indexOf(b)) + '  /  ' + b.name
  if (!comparing) showArtwork(boards)
  resize()
  renderReview(boards)
  save(boards)
}
function choose(id) {
  if (comparing && review.pending?.operations) compare(false)
  selected = current().layers.some((l) => l.id === id) ? id : null
  const committed = read()
  const boards = comparing ? displayed() : committed
  const b = current(boards)
  renderLists(boards, b)
  inspect(b)
  save(committed)
}
function addLayer(kind) {
  const b = current()
  const l =
    kind === 'type'
      ? type('New text', 165, 365, 270, 55, 68, -2)
      : shape(kind, kind === 'circle' ? 'Circle' : 'Rectangle', 207, 307, 186, 186, accent(b.id))
  if (kind !== 'type' && !b.layers.some((item) => item.accent)) l.accent = true
  selected = l.id
  tree.transact([{ type: 'insert', parent: b.id, node: layerNode(l) }])
  $('layers').scrollTop = 0
  if (kind === 'type') $('text').select()
}
function removeLayer() {
  if (selected) tree.transact([{ type: 'remove', id: selected }])
}
function moveLayer(delta) {
  const b = current(),
    i = b.layers.findIndex((l) => l.id === selected)
  if (i >= 0 && b.layers[i + delta])
    tree.transact([{ type: 'move', id: selected, parent: b.id, index: i + delta }])
}
for (const key of [...geometry, 'font-size', 'text', 'weight', 'font']) {
  $(key).onchange = () => {
    const value = $(key).value
    editLayer((l) => {
      if (!l) return
      if (key === 'text' || key === 'font') l[key] = value
      else if (value && Number.isFinite(+value)) {
        const n = Math.min(10000, Math.max(['x', 'y'].includes(key) ? -10000 : 1, Math.round(+value)))
        if (key === 'font-size') {
          for (const k of ['width', 'height', 'tracking']) l[k] = Math.round((l[k] * n) / l.size)
          l.width = Math.max(1, l.width)
          l.height = Math.max(1, l.height)
          l.size = n
        } else l[key] = n
      }
    })
    inspect(current())
  }
}
function setColor(value) {
  const b = current(),
    l = selection(b)
  if (!l) return
  if (!hex(value) || fill(b, l) === value) return inspect(b)
  if (l.accent) editor.commit([editor.edit(accentId(b.id), value)])
  else tree.patch(l.id, { color: value })
}
$('color').oninput = () => {
  const b = current(),
    l = selection(b)
  if (!l) return
  l.color = $('color').value
  setHex(l.color.toUpperCase())
  draw($('board'), b, l.accent ? l.color : accent(b.id))
}
$('color').onchange = () => setColor($('color').value)
$('hex').onchange = () => setColor('#' + $('hex').value.replace(/^#/, ''))
const canvas = $('board')
const paper = $('paper')
paper.onpointerdown = (e) => {
  if (e.button !== 0 || drag) return
  if (comparing) compare(false)
  const corner = e.target.dataset.corner
  if (!corner && !canvas.contains(e.target)) return
  if (!corner) choose(e.target.closest('[data-layer]')?.dataset.layer ?? null)
  const l = selection(current())
  if (!l) return
  const group = Array.from(canvas.querySelectorAll('[data-layer]')).find((g) => g.dataset.layer === l.id)
  drag = {
    corner,
    group,
    l,
    id: e.pointerId,
    x: e.clientX,
    y: e.clientY,
    scale: 600 / canvas.getBoundingClientRect().width,
  }
  paper.setPointerCapture(e.pointerId)
}
function transform(e) {
  const { l, x, y, scale, group, corner } = drag
  const dx = Math.round((e.clientX - x) * scale),
    dy = Math.round((e.clientY - y) * scale)
  const next = { x: l.x + dx, y: l.y + dy, width: l.width, height: l.height }
  if (corner) {
    const left = corner.endsWith('w'),
      top = corner.startsWith('n')
    next.width = Math.max(1, l.width + (left ? -dx : dx))
    next.height = Math.max(1, l.height + (top ? -dy : dy))
    next.x = left ? l.x + l.width - next.width : l.x
    next.y = top ? l.y + l.height - next.height : l.y
  }
  group.setAttribute(
    'transform',
    `translate(${next.x} ${next.y}) scale(${next.width / l.width} ${next.height / l.height})`,
  )
  outline(next)
  return next
}
paper.onpointermove = (e) => {
  if (e.pointerId === drag?.id) transform(e)
}
paper.onpointerup = (e) => {
  if (e.pointerId !== drag?.id) return
  const next = transform(e)
  drag = null
  tree.patch(selected, next)
}
paper.onlostpointercapture = paper.onpointercancel = () => {
  if (drag) render()
}
document.addEventListener('keydown', (e) => {
  if (e.target.matches('input,textarea,select') || e.altKey) return
  const key = e.key.toLowerCase()
  if (drag) {
    if (key === 'escape') render()
    return
  }
  if (e.metaKey || e.ctrlKey) {
    if (key !== 'z' && key !== 'y') return
    e.preventDefault()
    $(e.shiftKey || key === 'y' ? 'redo' : 'undo').click()
    return
  }
  const delta = { arrowup: [0, -1], arrowdown: [0, 1], arrowleft: [-1, 0], arrowright: [1, 0] }[key]
  if (delta && selected && !e.target.closest('[role=toolbar]')) {
    e.preventDefault()
    const step = e.shiftKey ? 10 : 1
    editLayer((l) => {
      l.x += delta[0] * step
      l.y += delta[1] * step
    })
    return
  }
  const id = {
    v: 'select',
    escape: 'select',
    t: 'add-text',
    r: 'add-shape',
    o: 'add-circle',
    delete: 'delete',
    backspace: 'delete',
  }[key]
  if (id) {
    e.preventDefault()
    $(id).click()
  }
})
editor.subscribe(render)
render()
