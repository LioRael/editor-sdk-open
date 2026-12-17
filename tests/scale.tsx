import React from 'react'
import { createRoot } from 'react-dom/client'
import { ReactFlow, useNodesState } from '@xyflow/react'
import '@xyflow/react/dist/style.css'
import { session } from 'editor-sdk'
const root = document.querySelector('#bench')!
const sdk = location.search.includes('sdk')
const data = Array.from({ length: 10000 }, (_, i) => ({
  id: String(i),
  position: { x: (i % 100) * 170, y: Math.floor(i / 100) * 80 },
  width: 140,
  height: 50,
  data: { label: String(i) },
}))
const s = sdk
  ? session(Object.fromEntries(data.map((n) => [n.id, { source: 'grid', value: n.position.x }])))
  : null
const history: number[] = []
function Graph() {
  const [nodes, , change] = useNodesState(data)
  return (
    <ReactFlow
      nodes={nodes}
      onlyRenderVisibleElements
      onNodesChange={change}
      onNodeDragStop={(_, n) => {
        if (s) s.commit([s.edit(n.id, n.position.x)])
        else history.push(data[+n.id].position.x)
        document.title = String(n.position.x)
      }}
    />
  )
}
if (location.search.includes('graph')) createRoot(root).render(<Graph />)
else {
  root.innerHTML =
    '<svg width="1100" height="720">' +
    data
      .map(
        (n, i) =>
          '<rect x="' + (i % 100) * 10 + '" y="' + Math.floor(i / 100) * 7 + '" width="8" height="5"/>',
      )
      .join('') +
    '</svg>'
  const target = root.querySelector('rect')!
  if (s) s.subscribe(() => target.setAttribute('x', String(s.read('0'))), '0')
  let start = 0
  function tick() {
    if (start++ === 120) {
      document.title = 'done'
      return
    }
    if (s) s.commit([s.edit('0', start)])
    else {
      history.push(start - 1)
      target.setAttribute('x', String(start))
    }
    requestAnimationFrame(tick)
  }
  requestAnimationFrame(tick)
}
