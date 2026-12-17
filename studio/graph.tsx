import { ReactFlow, Background, Controls, useNodesState, useEdgesState } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { useEffect, useState } from 'react'
import { s, tracks, first } from './model'
function nodes() {
  return tracks.map((id) => ({
    id,
    position: { x: Number(s.read(id + '.x')), y: Number(s.read(id + '.y')) },
    deletable: false,
    data: { label: id + ' · ' + Number(s.read(first(id) + '.value')).toFixed(1) },
  }))
}
function edges() {
  return tracks
    .filter((t) => s.read(t + '.parent'))
    .map((target) => ({ id: target, source: String(s.read(target + '.parent')), target }))
}
export default function Graph({ select }: { select: (key: string) => void }) {
  const [error, setError] = useState('')
  function parent(target: string, source: string) {
    try {
      s.commit([s.edit(target + '.parent', source)])
      setError('')
    } catch (e) {
      setError((e as Error).message)
    }
  }
  const [items, set, change] = useNodesState(nodes())
  const [links, setEdges, changeEdges] = useEdgesState(edges())
  useEffect(
    () =>
      s.subscribe((r) => {
        if (r.changes.some((c) => c.id.endsWith('.parent'))) setEdges(edges())
        if (r.bindings || r.changes.some((c) => !c.id.endsWith('.parent'))) set(nodes())
      }),
    [],
  )
  return (
    <div style={{ height: '85vh' }}>
      <p>
        {error ||
          'Drag between ports to connect tracks. Select a link and press Delete to remove it. Double-click a track to edit its first beat.'}
      </p>
      <ReactFlow
        nodes={items}
        onNodesChange={change}
        onNodeDoubleClick={(_, n) => select(n.id)}
        onNodeDragStop={(_, n, list) =>
          s.commit(
            (list.length ? list : [n]).flatMap((a) => [
              s.edit(a.id + '.x', a.position.x),
              s.edit(a.id + '.y', a.position.y),
            ]),
          )
        }
        edges={links}
        onEdgesChange={changeEdges}
        fitView
        onConnect={(edge) => parent(edge.target, edge.source)}
        onEdgesDelete={(links) => s.commit(links.map((edge) => s.edit(edge.target + '.parent', '')))}
        deleteKeyCode={['Delete', 'Backspace']}
      >
        <Controls />
        <Background />
      </ReactFlow>
    </div>
  )
}
