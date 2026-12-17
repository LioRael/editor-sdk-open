import { Button } from '@ui-sdk/react/button'
import type { Edit, Value } from 'editor-sdk'
import { linear, type Curve } from 'editor-sdk/motion'
import { axes, curve, s } from './model'

export function CurveEditor({
  target,
  read,
  preview,
  attempt,
}: {
  target: string
  read: (id: string) => Value
  preview: (edits: readonly Edit[]) => void
  attempt: (fn: () => unknown) => void
}) {
  const values = curve(target, read)
  const [x1, y1, x2, y2] = values
  const point = (x: number, y: number) => [10 + 180 * x, 110 - 100 * y].join(' ')
  const unit = (n: number) => Math.max(0, Math.min(1, Math.round(n * 1000) / 1000))
  function apply(next: Curve) {
    attempt(() => s.commit(axes.map((a, i) => s.edit(target + '.' + a, next[i]))))
  }
  function drag(e: React.PointerEvent<SVGCircleElement>, index: number) {
    if (e.button !== 0) return
    const el = e.currentTarget,
      svg = el.ownerSVGElement!
    const matrix = svg.getScreenCTM()!.inverse()
    const base = [0, 1].map((i) => s.inspect(target + '.' + axes[index + i]))
    let edits: Edit[] = []
    el.setPointerCapture(e.pointerId)
    el.onpointermove = (event) => {
      const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix)
      const pair = [unit((p.x - 10) / 180), unit((110 - p.y) / 100)]
      edits = base.map(({ id, version }, i) => ({ id, version, value: pair[i] }))
      attempt(() => preview(s.preview(edits)))
    }
    el.onpointerup = () => attempt(() => s.commit(edits))
    el.onlostpointercapture = () => {
      el.onpointermove = null
      el.onpointerup = null
      el.onlostpointercapture = null
      preview([])
    }
  }
  return (
    <div className="curve-box">
      <h3>
        Incoming curve <Button onClick={() => apply(linear)}>Linear</Button>
        <Button onClick={() => apply([0.42, 0, 0.58, 1])}>Smooth</Button>
      </h3>
      <svg className="curve" viewBox="0 0 200 120" aria-label="Cubic Bézier easing">
        <path d="M10 110L190 10 M10 60H190 M100 10V110" stroke="#45454e" strokeDasharray="3 4" />
        <path d={'M10 110L' + point(x1, y1) + ' M190 10L' + point(x2, y2)} stroke="#aa9bec" />
        <path
          d={'M10 110 C' + point(x1, y1) + ' ' + point(x2, y2) + ' 190 10'}
          stroke="#b4a2ff"
          fill="none"
          strokeWidth="2"
        />
        {[0, 2].map((i) => (
          <circle
            key={i}
            data-handle={i / 2 + 1}
            cx={10 + 180 * values[i]}
            cy={110 - 100 * values[i + 1]}
            r="5"
            stroke="transparent"
            strokeWidth="10"
            fill="#eee9ff"
            onPointerDown={(e) => drag(e, i)}
          />
        ))}
      </svg>
      <div className="points">
        {axes.map((a, i) => (
          <label key={a}>
            {a}
            <input
              aria-label={'Curve ' + a}
              type="number"
              min="0"
              max="1"
              step=".01"
              key={target + ':' + values[i]}
              defaultValue={+values[i].toFixed(4)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') e.currentTarget.value = String(values[i])
                if (['Escape', 'Enter'].includes(e.key)) e.currentTarget.blur()
              }}
              onBlur={(e) => {
                const n = e.currentTarget.valueAsNumber
                if (n !== +values[i].toFixed(4)) attempt(() => s.commit([s.edit(target + '.' + a, n)]))
                e.currentTarget.value = String(+Number(s.read(target + '.' + a)).toFixed(4))
              }}
            />
          </label>
        ))}
      </div>
    </div>
  )
}
