import { useEffect, useRef, useState } from 'react'
import { EditorState } from 'prosemirror-state'
import { EditorView } from 'prosemirror-view'
import {
  defaultMarkdownParser as parser,
  defaultMarkdownSerializer as serializer,
  schema,
} from 'prosemirror-markdown'
import { exampleSetup } from 'prosemirror-example-setup'
import { toggleMark } from 'prosemirror-commands'
import { Button } from '@ui-sdk/react/button'
import 'prosemirror-view/style/prosemirror.css'
import { connect } from 'editor-sdk/agent'
import type { Change, Edit } from 'editor-sdk'
import { isDraft, s, saveFailed } from './model'
export default function Text({ selected, select }: { selected: string; select: (id: string) => void }) {
  const ids = ['Brief']
  for (let offset = 0; ; offset += 100) {
    const batch = s.discover('Draft.', offset, 100)
    ids.push(...batch)
    if (batch.length < 100) break
  }
  const id = isDraft(selected) && s.has(selected) ? selected : 'Brief'
  useEffect(() => {
    history.replaceState(null, '', '#text/' + id)
  }, [id])
  return (
    <article>
      <div className="documents">
        <select aria-label="Document" value={id} onChange={(event) => select(event.target.value)}>
          {ids.map((key, index) => (
            <option key={key} value={key}>
              {key === 'Brief'
                ? 'Orbit brief'
                : String(s.read(key))
                    .slice(0, 100)
                    .split('\n')[0]
                    .replace(/^#+\s*/, '')
                    .slice(0, 48) || 'Untitled ' + index}
            </option>
          ))}
        </select>
        <Button
          onClick={() => {
            const key = 'Draft.' + crypto.randomUUID()
            s.rebind({ add: { [key]: { source: key + '.md', value: '' } } })
            select(key)
          }}
        >
          New document
        </Button>
      </div>
      <Document key={id} id={id} />
    </article>
  )
}

function Document({ id }: { id: string }) {
  const [editing, setEditing] = useState(false)
  const root = useRef<HTMLDivElement>(null),
    view = useRef<EditorView | null>(null)
  const [source, set] = useState(String(s.read(id)))
  useEffect(() => {
    let timer: number | undefined,
      dirty = false
    function flush(final = false) {
      if (!dirty || !s.has(id)) return
      if (!final && v.composing) {
        timer = window.setTimeout(flush, 100)
        return
      }
      dirty = false
      const value = serializer.serialize(v.state.doc)
      s.commit([s.edit(id, value)])
      setEditing(false)
      set(value)
    }
    const v: EditorView = (view.current = new EditorView(root.current, {
      state: EditorState.create({
        doc: parser.parse(source),
        plugins: exampleSetup({ schema, menuBar: false }),
      }),
      attributes: { 'aria-label': id === 'Brief' ? 'Brief' : 'Document body' },
      handleDOMEvents: {
        blur: () => {
          flush()
          return false
        },
      },
      dispatchTransaction(this: EditorView, tr) {
        const state = this.state.apply(tr)
        this.updateState(state)
        if (tr.docChanged) {
          dirty = true
          setEditing(true)
          clearTimeout(timer)
          timer = window.setTimeout(flush, 350)
        }
      },
    }))
    const off = s.subscribe(() => {
      if (!s.has(id)) return
      const text = String(s.read(id))
      if (serializer.serialize(v.state.doc) !== text) {
        v.updateState(EditorState.create({ doc: parser.parse(text), plugins: v.state.plugins }))
        set(text)
      }
    }, id)
    const save = () => flush(true)
    window.addEventListener('pagehide', save)
    if (!source) v.focus()
    return () => {
      window.removeEventListener('pagehide', save)
      off()
      clearTimeout(timer)
      save()
      v.destroy()
    }
  }, [])
  return (
    <>
      <div>
        {['strong', 'em', 'code'].map((mark) => (
          <Button
            key={mark}
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              const v = view.current!
              toggleMark(schema.marks[mark])(v.state, v.dispatch)
              v.focus()
            }}
          >
            {mark}
          </Button>
        ))}
      </div>
      <div ref={root} />
      <div role="status" className="save-state">
        {saveFailed
          ? 'Local save failed. Copy your Markdown before leaving.'
          : editing
            ? 'Editing…'
            : 'On this device'}
      </div>
      <WritingReview id={id} editing={editing} />
      <h3>
        Markdown
        <Button
          onClick={() => {
            const link = document.createElement('a')
            link.download = s.inspect(id).source
            link.href = URL.createObjectURL(
              new Blob([String(s.read(id))], { type: 'text/markdown;charset=utf-8' }),
            )
            link.click()
            setTimeout(() => URL.revokeObjectURL(link.href), 1000)
          }}
        >
          Download Markdown
        </Button>
      </h3>
      <pre>{source}</pre>
    </>
  )
}

function WritingReview({ id, editing }: { id: string; editing: boolean }) {
  const [connected, setConnected] = useState(false)
  return connected ? (
    <Connection id={id} editing={editing} leave={() => setConnected(false)} />
  ) : (
    <Button onClick={() => setConnected(true)}>Connect writing tools</Button>
  )
}

function Connection({ id, editing, leave }: { id: string; editing: boolean; leave: () => void }) {
  const [host] = useState(() => connect(s, 'writer', [id]))
  const [pending, setPending] = useState<{ key: number; changes: readonly Change[] }>()
  const [draft, setDraft] = useState(() => s.edit(id, s.read(id)))
  const [error, setError] = useState('')
  const active = useRef<number | undefined>(undefined)
  function propose(edits: readonly Edit[]) {
    if (active.current !== undefined) throw Error('Review the pending proposal first')
    const request = host.tools.propose(edits)
    active.current = request.key
    setPending(request)
    return request
  }
  useEffect(() => {
    Object.assign(window, { textTools: { ...host.tools, propose } })
    return () => {
      host.revoke()
      active.current = undefined
      Reflect.deleteProperty(window, 'textTools')
    }
  }, [host])
  function reset() {
    active.current = undefined
    setPending(undefined)
    setDraft(s.edit(id, s.read(id)))
    setError('')
  }
  const stale = editing || s.version(id) !== (pending?.changes[0].version ?? draft.version)
  return (
    <section className="writing-review">
      <div className="documents">
        <span>Writing tools · current document</span>
        <Button
          onClick={() => {
            host.revoke()
            leave()
          }}
        >
          Take over
        </Button>
      </div>
      {pending ? (
        <>
          <h3>Proposed Markdown</h3>
          <pre>{String(pending.changes[0].value)}</pre>
          <Button
            disabled={stale}
            onClick={() => {
              host.accept(pending.key)
              reset()
            }}
          >
            Accept
          </Button>
          <Button
            onClick={() => {
              host.reject(pending.key)
              reset()
            }}
          >
            Reject
          </Button>
        </>
      ) : (
        <>
          <textarea
            rows={5}
            aria-label="Suggested Markdown"
            value={String(draft.value)}
            onChange={(e) => setDraft({ ...draft, value: e.target.value })}
          />
          <Button
            disabled={stale || draft.value === s.read(id)}
            onClick={() => {
              try {
                propose([draft])
                setError('')
              } catch (e) {
                setError((e as Error).message)
              }
            }}
          >
            Propose edit
          </Button>
          <Button onClick={reset}>Use current text</Button>
        </>
      )}
      {stale && (
        <p role="status">
          Document changed.{' '}
          {pending ? 'Reject this proposal or take over.' : 'Use current text to start again.'}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
    </section>
  )
}
