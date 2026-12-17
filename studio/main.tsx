import React, { lazy, Suspense, useState, useEffect, useRef } from 'react'
import { createRoot } from 'react-dom/client'
import { Button } from '@ui-sdk/react/button'
import { Toggle } from '@ui-sdk/react/toggle'
import {
  Plus,
  Trash2,
  Play,
  Pause,
  Undo2,
  Redo2,
  SkipBack,
  Magnet,
  Download,
  FolderOpen,
  ImageDown,
  Orbit,
  RotateCw,
  MoveHorizontal,
  Diamond,
  Lock,
  LockOpen,
  BookOpen,
} from 'lucide-react'
import {
  s,
  saveFailed,
  first,
  keys as trackKeys,
  insert,
  remove,
  tracks,
  duration,
  shift,
} from './model'
import type { Edit, Value } from 'editor-sdk'
import { animatedSVG, loadSVG } from './svg'
import { Artwork } from './artwork'
import './style.css'
import { CurveEditor } from './curve-editor'
const Text = lazy(() => import('./text')),
  Graph = lazy(() => import('./graph')),
  Review = lazy(() => import('./review'))
const pages = ['Motion', 'Text', 'Graph']
if (location.search === '?test')
  import('@ui-sdk/react/agent').then(({ createAgent }) => {
    Object.assign(window, { bridge: createAgent(), editor: s })
  })
function save(svg: string, filename: string) {
  const a = document.createElement('a')
  a.download = filename
  a.href = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }))
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
function App() {
  const [page, setPage] = useState(location.hash.startsWith('#text/') ? 'Text' : 'Motion'),
    [documentId, selectDocument] = useState(location.hash.slice('#text/'.length)),
    [revision, refresh] = useState(s.revision),
    [keyframes, select] = useState([first('Rotation')]),
    [snap, setSnap] = useState(true),
    [zoom, setZoom] = useState(1),
    [time, seek] = useState(900),
    [playing, play] = useState(false),
    [draft, preview] = useState<readonly Edit[]>([]),
    [message, notice] = useState(''),
    [review, toggle] = useState(false)
  const [loaded, loadReview] = useState(false)
  const file = useRef<HTMLInputElement>(null)
  const track = useRef<HTMLDivElement>(null)
  const key = keyframes[0]
  const name = key.split('.')[0]
  function add(track: string, t: number) {
    play(false)
    attempt(() => {
      const k = insert(track, t)
      select([k])
      seek(t)
      toggle(false)
    })
  }
  const read = (id: string) => draft.find((e) => e.id === id)?.value ?? s.read(id)
  const attempt = (fn: () => unknown) => {
    try {
      fn()
      notice('')
    } catch (e) {
      notice((e as Error).message)
    }
  }
  useEffect(
    () =>
      s.subscribe((r) => {
        if (r.bindings)
          select((old) => {
            const remaining = old.filter((k) => s.has(k + '.time'))
            return remaining.length ? remaining : [first(old[0].split('.')[0])]
          })
        refresh(r.revision)
        preview([])
      }),
    [],
  )
  useEffect(() => {
    if (!playing) return
    let frame = 0,
      start = performance.now()
    function tick(now: number) {
      seek(Math.round(time + now - start) % duration)
      frame = requestAnimationFrame(tick)
    }
    frame = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(frame)
  }, [playing])
  useEffect(() => {
    function shortcut(e: KeyboardEvent) {
      const el = e.target as HTMLElement
      if (el.closest('input,textarea,select,[contenteditable]') || page !== 'Motion' || e.isComposing)
        return
      if (e.key === ' ' && !el.closest('button')) play((p) => !p)
      else if (e.key === 'Delete' || e.key === 'Backspace') attempt(() => remove(keyframes))
      else if (e.key === 'Escape') {
        preview([])
        play(false)
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z')
        attempt(e.shiftKey ? s.redo : s.undo)
      else if (['ArrowRight', 'ArrowLeft'].includes(e.key))
        attempt(() =>
          s.commit(shift(keyframes, (e.key === 'ArrowRight' ? 1 : -1) * (e.shiftKey ? 100 : 10))),
        )
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [keyframes, page])
  function drag(e: React.PointerEvent, k: string) {
    if (e.button !== 0) return
    play(false)
    const keys = e.shiftKey
      ? [k, ...keyframes.filter((a) => a !== k)]
      : keyframes.includes(k)
        ? [k, ...keyframes.filter((a) => a !== k)]
        : [k]
    select(keys)
    const t = Number(s.read(k + '.time'))
    seek(t)
    const el = e.currentTarget as HTMLElement,
      w = track.current!.clientWidth
    if (s.inspect(k + '.time').readonly) return
    el.setPointerCapture(e.pointerId)
    const base = shift(keys, 0)
    let edits: Edit[] = []
    el.onpointermove = (event) => {
      edits = []
      const x = t + ((event.clientX - e.clientX) * duration) / w
      const delta = Math.round(x / (snap ? 100 : 1)) * (snap ? 100 : 1) - t
      attempt(() => {
        const next = base.map((a) => ({ ...a, value: Number(a.value) + delta }))
        s.preview(next)
        edits = next
        preview(next)
        seek(Math.max(0, Math.min(duration, t + delta)))
      })
    }
    el.onlostpointercapture = () => {
      el.onpointermove = null
      el.onpointerup = null
      preview([])
      el.onlostpointercapture = null
    }
    el.onpointerup = () => {
      attempt(() => s.commit(edits))
      el.onpointerup = null
    }
  }
  function input(label: string, id: string, type = 'number') {
    const c = s.inspect(id)
    return (
      <label>
        {label}
        <input
          key={id + c.version}
          type={type}
          disabled={c.readonly || c.locked}
          min={c.min}
          max={c.max}
          step={id.endsWith('value') ? 'any' : 1}
          defaultValue={String(c.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape') e.currentTarget.value = String(c.value)
            if (['Enter', 'Escape'].includes(e.key)) e.currentTarget.blur()
          }}
          onBlur={(e) => {
            const value = e.currentTarget.value
            attempt(() =>
              s.commit([
                {
                  id,
                  version: c.version,
                  value: type === 'number' ? e.currentTarget.valueAsNumber : value,
                },
              ]),
            )
            e.currentTarget.value = String(s.read(id))
            preview([])
          }}
          onChange={(e) => {
            if (type === 'color') preview([s.edit(id, e.target.value)])
          }}
        />
      </label>
    )
  }
  // Playback advances the needle without rebuilding every key on the timeline.
  const lanes = React.useMemo(
    () =>
      tracks.map((n) => (
        <div
          className="lane"
          key={n}
          onDoubleClick={(e) => {
            if (e.target !== e.currentTarget) return
            const bounds = e.currentTarget.getBoundingClientRect()
            const grid = snap ? 100 : 1
            add(n, Math.round(((e.clientX - bounds.left) * duration) / bounds.width / grid) * grid)
          }}
        >
          {trackKeys(n).map((k) => {
            return (
              <button
                key={k}
                aria-label={k}
                aria-pressed={keyframes.includes(k)}
                style={{ left: Number(read(k + '.time')) / 40 + '%' }}
                onPointerDown={(e) => drag(e, k)}
                onClick={(e) => {
                  if (!e.detail) {
                    select([k])
                    seek(Number(s.read(k + '.time')))
                  }
                }}
              >
                <Diamond fill="currentColor" />
              </button>
            )
          })}
        </div>
      )),
    [keyframes, revision, draft, snap],
  )
  const locked = s.inspect(key + '.time').locked
  return (
    <>
      <header>
        <strong>
          <i />
          Editor SDK
        </strong>
        <nav>
          {pages.map((p) => (
            <Button
              key={p}
              aria-current={p === page ? 'page' : undefined}
              onClick={() => {
                if (p !== page) {
                  if (page === 'Text')
                    history.replaceState(null, '', location.pathname + location.search)
                  loadReview(false)
                  toggle(false)
                }
                setPage(p)
                play(false)
                preview([])
              }}
            >
              {p}
            </Button>
          ))}
        </nav>
        <div className="tools">
          <Button aria-label="Undo" disabled={!s.canUndo} onClick={() => attempt(s.undo)}>
            <Undo2 />
          </Button>
          <Button aria-label="Redo" disabled={!s.canRedo} onClick={() => attempt(s.redo)}>
            <Redo2 />
          </Button>
          <a href="/docs/" title="Documentation" aria-label="Documentation">
            <BookOpen />
          </a>
          {page === 'Motion' && (
            <>
              <input
                hidden
                type="file"
                aria-label="Orbit SVG file"
                ref={file}
                accept=".svg,image/svg+xml"
                onChange={async (e) => {
                  const picked = e.target.files?.[0]
                  e.target.value = ''
                  if (!picked) return
                  const base = s.revision
                  try {
                    if (picked.size > 4000000) throw Error('Orbit SVG exceeds 4 MB')
                    const text = await picked.text()
                    if (base !== s.revision) throw Error('The study changed while opening. Try again.')
                    loadSVG(text)
                    notice('')
                    play(false)
                    preview([])
                    seek(0)
                    select([first('Rotation')])
                    toggle(false)
                  } catch (error) {
                    notice((error as Error).message)
                  }
                }}
              />
              <Button
                aria-label="Open Orbit SVG"
                title="Open Orbit SVG"
                onClick={() => file.current?.click()}
              >
                <FolderOpen />
              </Button>
              <Button
                aria-label="Save still frame"
                title="Save still frame"
                onClick={() => save(document.querySelector('#print')!.outerHTML, 'Frame.svg')}
              >
                <ImageDown />
              </Button>
              <Button
                className="primary"
                title="Save animated SVG"
                onClick={() => save(animatedSVG(read), 'Orbit.svg')}
              >
                <Download />
                Save SVG
              </Button>
            </>
          )}
        </div>
      </header>
      {saveFailed && page !== 'Text' && (
        <div role="alert" className="toast">
          Local save failed. Changes are in memory only.
        </div>
      )}
      {message && (
        <button className="toast" onClick={() => notice('')} aria-live="polite">
          {message} ×
        </button>
      )}
      <Suspense fallback="Loading…">
        {page === 'Motion' ? (
          <main>
            <section className="stage">
              <div className="art">
                <Artwork time={time} read={read} />
              </div>
              <div className="transport">
                <Button
                  aria-label="Rewind"
                  onClick={() => {
                    play(false)
                    seek(0)
                  }}
                >
                  <SkipBack />
                </Button>
                <Button aria-label={playing ? 'Pause' : 'Play'} onClick={() => play(!playing)}>
                  {playing ? <Pause /> : <Play fill="currentColor" />}
                </Button>
                <output>
                  {(time / 1000).toFixed(3)} <span>/ 4.000 s</span>
                </output>
                <input
                  type="range"
                  aria-label="Playhead"
                  value={time}
                  max={duration}
                  onChange={(e) => {
                    play(false)
                    seek(+e.target.value)
                  }}
                />
              </div>
            </section>
            <aside>
              <nav>
                <Button
                  aria-current={!review ? 'page' : undefined}
                  onClick={() => {
                    toggle(false)
                    preview([])
                  }}
                >
                  Inspector
                </Button>
                <Button
                  aria-current={review ? 'page' : undefined}
                  onClick={() => {
                    loadReview(true)
                    toggle(true)
                  }}
                >
                  Review
                </Button>
              </nav>
              {loaded && (
                <div hidden={!review}>
                  <Suspense fallback="Connecting…">
                    <Review
                      revision={revision}
                      preview={preview}
                      attempt={attempt}
                      selected={keyframes}
                    />
                  </Suspense>
                </div>
              )}
              {!review && (
                <>
                  <section>
                    <h3>Composition</h3>
                    {input('Title', 'Title', 'text')}
                    {input('Ink', 'Ink', 'color')}
                    {input('Offset X', 'Offset')}
                  </section>
                  <section>
                    <h3>
                      {name}　/　{String(trackKeys(name).indexOf(key)).padStart(2, '0')}
                      {!s.inspect(key + '.time').readonly && (
                        <Button
                          aria-label={locked ? 'Unlock time' : 'Lock time'}
                          onClick={() => {
                            s.lock(key + '.time', !locked)
                            refresh(s.revision)
                          }}
                        >
                          {locked ? <Lock /> : <LockOpen />}
                        </Button>
                      )}
                    </h3>
                    {input('Time · ms', key + '.time')}
                    {input('Value', key + '.value')}
                    {s.has(key + '.x1') && (
                      <CurveEditor target={key} read={read} preview={preview} attempt={attempt} />
                    )}
                    <p>Shift-click to select multiple keys. Use ← → to nudge.</p>
                  </section>
                </>
              )}
            </aside>
            <section className="timeline">
              <div className="bar">
                <b>Timeline</b>
                <Button
                  aria-label="Add keyframe"
                  title={'Add to ' + name + ' at ' + time + ' ms'}
                  onClick={() => add(name, time)}
                >
                  <Plus />
                </Button>
                <Button
                  aria-label="Delete keyframes"
                  title="Delete selected keys"
                  disabled={keyframes.some(
                    (k) => s.inspect(k + '.time').readonly || s.inspect(k + '.time').locked,
                  )}
                  onClick={() => attempt(() => remove(keyframes))}
                >
                  <Trash2 />
                </Button>
                <span>{keyframes.length} selected</span>
                <Toggle aria-label="Snap to 100 ms" pressed={snap} onPressedChange={setSnap}>
                  <Magnet />
                  Snap
                </Toggle>
                <label>
                  Zoom{' '}
                  <input
                    aria-label="Zoom"
                    type="range"
                    min="1"
                    max="4"
                    step=".25"
                    value={zoom}
                    onChange={(e) => setZoom(+e.target.value)}
                  />
                </label>
              </div>
              <div className="rail">
                <div className="names">
                  {tracks.map((n, i) => {
                    const Icon = [RotateCw, MoveHorizontal, Orbit][i]
                    return (
                      <div key={n}>
                        <Icon />
                        {n}
                      </div>
                    )
                  })}
                </div>
                <div className="scroll">
                  <div className="lanes" ref={track} style={{ width: zoom * 100 + '%' }}>
                    <div
                      className="ruler"
                      onPointerDown={(e) => {
                        const el = e.currentTarget
                        play(false)
                        el.setPointerCapture(e.pointerId)
                        const scrub = (x: number) =>
                          seek(
                            Math.round(
                              duration *
                                Math.max(
                                  0,
                                  Math.min(1, (x - el.getBoundingClientRect().left) / el.clientWidth),
                                ),
                            ),
                          )
                        scrub(e.clientX)
                        el.onpointermove = (ev) => scrub(ev.clientX)
                        el.onlostpointercapture = () => (el.onpointermove = null)
                      }}
                    >
                      {Array.from({ length: 8 }, (_, i) => (
                        <span key={i}>{i / 2}s</span>
                      ))}
                    </div>
                    {lanes}
                    <div className="needle" style={{ left: time / 40 + '%' }} />
                  </div>
                </div>
              </div>
            </section>
          </main>
        ) : page === 'Text' ? (
          <Text selected={documentId} select={selectDocument} />
        ) : (
          <Graph
            select={(k) => {
              select([first(k)])
              seek(Number(s.read(first(k) + '.time')))
              toggle(false)
              setPage('Motion')
            }}
          />
        )}
      </Suspense>
    </>
  )
}
createRoot(document.querySelector('#root')!).render(<App />)
