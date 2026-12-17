import { useEffect, useRef, useState } from 'react'
import { Button } from '@ui-sdk/react/button'
import { connect } from 'editor-sdk/agent'
import type { Edit, Change } from 'editor-sdk'
import { motion, s, tracks, keys } from './model'

function label(id: string) {
  const [track, token, property] = id.split('.')
  if (!token) return id
  const ordinal = keys(track).indexOf(track + '.' + token)
  return (
    track +
    ' ' +
    (ordinal === -1 ? '(removed)' : String(ordinal).padStart(2, '0')) +
    (property ? ' · ' + property : '')
  )
}
type Proposal = { key: number; changes: readonly Change[] }
export default function Review({
  preview,
  attempt,
  selected,
  revision,
}: {
  preview: (e: readonly Edit[]) => void
  attempt: (fn: () => unknown) => void
  selected: string[]
  revision: number
}) {
  const [host, reconnect] = useState(() => connect(s, 'motion', motion()))
  const [offline, disconnect] = useState(false)
  useEffect(() => {
    const off = s.subscribe((r) => {
      if (r.bindings) host.setScope(motion())
    })
    return () => {
      off()
      host.revoke()
    }
  }, [host])
  const [proposal, set] = useState<Proposal>(),
    [accepted, pick] = useState<string[]>([]),
    [paused, pause] = useState(host.paused),
    [raw, update] = useState('')
  const active = useRef<number | undefined>(undefined)
  const selection = useRef(selected)
  useEffect(() => {
    selection.current = selected
  }, [selected])
  const [focus, show] = useState<string[]>([])
  const demo = host.tools.demonstration().find((c) => c.id.endsWith('.time'))
  function propose(edits: readonly Edit[]) {
    const p = host.tools.propose(edits)
    if (active.current) host.reject(active.current)
    active.current = p.key
    preview([])
    set(p)
    pick(p.changes.map((c) => c.id))
    return p
  }
  function close() {
    if (active.current) host.reject(active.current)
    active.current = undefined
    set(undefined)
    preview([])
  }
  useEffect(() => {
    if (offline) return
    function select(ids: string[]) {
      if (!Array.isArray(ids) || ids.length > 6) throw Error('Choose up to six fields')
      host.tools.select(ids)
      show([...new Set(host.selection)])
    }
    const tools = {
      ...host.tools,
      propose,
      select,
      context: () =>
        host.paused ? undefined : { selected: [...selection.current], revision: s.revision },
    }
    Object.assign(window, { motionTools: tools })
    return () => {
      Reflect.deleteProperty(window, 'motionTools')
    }
  }, [host, offline])
  if (offline)
    return (
      <section>
        <h3>Manual control</h3>
        <p>The previous connection and its pending proposals were revoked.</p>
        <Button
          onClick={() => {
            reconnect(connect(s, 'motion', motion()))
            pause(false)
            disconnect(false)
          }}
        >
          Connect tools
        </Button>
      </section>
    )
  const conflict = (c: Change) => !s.has(c.id) || s.inspect(c.id).version !== c.version
  const stale = proposal?.changes.some((c) => accepted.includes(c.id) && conflict(c))
  return (
    <section className="review">
      <h3>
        Motion tools
        <Button
          onClick={() => {
            host.revoke()
            disconnect(true)
            close()
            show([])
            update('')
          }}
        >
          Take over
        </Button>
        <Button
          onClick={() => {
            show([])
            host.pause(!paused)
            pause(!paused)
            preview([])
          }}
        >
          {paused ? 'Resume' : 'Pause'}
        </Button>
      </h3>
      <p>
        Revision {revision} · {selected.map(label).join(', ')}
      </p>
      {focus.length > 0 && (
        <>
          <h3>Agent selection</h3>
          {focus
            .filter((id) => s.has(id))
            .map((id) => {
              const c = s.inspect(id)
              return (
                <label key={id} title={id}>
                  {label(id)}
                  <input
                    key={c.version}
                    disabled={c.locked || c.readonly}
                    type={typeof c.value === 'number' ? 'number' : 'text'}
                    defaultValue={String(c.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') e.currentTarget.blur()
                    }}
                    onBlur={(e) => {
                      const value = e.currentTarget.value
                      attempt(() =>
                        s.commit([
                          {
                            id,
                            value: typeof c.value === 'number' ? Number(value) : value,
                            version: c.version,
                          },
                        ]),
                      )
                      e.currentTarget.value = String(s.read(id))
                    }}
                  />
                </label>
              )
            })}
        </>
      )}
      <p>
        {demo
          ? label(demo.id) + '　' + demo.before + ' → ' + demo.value
          : 'Move a keyframe, then apply its timing change to the other tracks.'}
      </p>
      <Button
        disabled={!demo || paused}
        onClick={() =>
          attempt(() => {
            if (!demo) return
            const index = keys(demo.id.split('.')[0]).indexOf(demo.id.slice(0, -5))
            propose(
              tracks
                .map((t) => keys(t)[index] + '.time')
                .filter(
                  (id) =>
                    s.has(id) && id !== demo.id && !s.inspect(id).readonly && !s.inspect(id).locked,
                )
                .map((id) => s.edit(id, Number(s.read(id)) + Number(demo.value) - Number(demo.before))),
            )
          })
        }
      >
        Repeat timing delta
      </Button>
      <h3>External proposal</h3>
      <textarea
        aria-label="Proposal JSON"
        placeholder='[{"id":"Title","version":0,"value":"Spin"}]'
        value={raw}
        onChange={(e) => update(e.target.value)}
      />
      <Button disabled={paused || !raw} onClick={() => attempt(() => propose(JSON.parse(raw)))}>
        Validate
      </Button>
      {proposal && (
        <>
          <h3>{stale ? 'Conflict · refresh proposal' : 'Compare'}</h3>
          {proposal.changes.map((c) => (
            <label key={c.id} title={c.id}>
              <input
                type="checkbox"
                checked={accepted.includes(c.id)}
                onChange={(e) => {
                  preview([])
                  pick(e.target.checked ? [...accepted, c.id] : accepted.filter((i) => i !== c.id))
                }}
              />
              {label(c.id)} {String(c.before)} → {String(c.value)}
              {conflict(c) ? ' · changed' : ''}
            </label>
          ))}
          <Button
            disabled={paused || stale || !accepted.length}
            onClick={() => attempt(() => preview(host.review(proposal.key, accepted)))}
          >
            Preview
          </Button>
          <Button onClick={() => preview([])}>Original</Button>
          <Button
            className="primary"
            disabled={paused || stale || !accepted.length}
            onClick={() =>
              attempt(() => {
                host.accept(proposal.key, accepted)
                close()
              })
            }
          >
            Accept
          </Button>
          <Button
            onClick={() => {
              close()
            }}
          >
            Reject
          </Button>
        </>
      )}
    </section>
  )
}
