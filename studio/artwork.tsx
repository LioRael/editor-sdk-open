import type { Value } from 'editor-sdk'
import { sample } from './model'
export function Artwork({ time, read }: { time: number; read: (id: string) => Value }) {
  const angle = sample('Rotation', time, read),
    spread = sample('Spread', time, read),
    orbit = sample('Orbit', time, read)
  const title = String(read('Title'))
  return (
    <svg
      id="print"
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 960 540"
      aria-label="Orbit artwork"
      style={{ fontFamily: 'Helvetica Neue,Arial,sans-serif' }}
    >
      <rect width="960" height="540" fill="#f4f2e9" />
      <g fontSize="16" fontWeight="600" letterSpacing="1">
        <text x="38" y="47">
          FIG. 01
        </text>
        <text x="920" y="47" textAnchor="end">
          MOTION STUDIES
        </text>
        <path d="M38 64H922 M38 472H922" stroke="black" />
        <text x="38" y="510">
          SERIES N° 07
        </text>
        <text x="922" y="510" textAnchor="end">
          04.00 S　 /　 LOOP
        </text>
      </g>
      <g
        transform="translate(665 268) scale(.69)"
        data-ink="true"
        fill="none"
        stroke={String(read('Ink'))}
        strokeWidth="6"
      >
        <g data-rotation="true" transform={'rotate(' + angle + ')'}>
          {Array.from({ length: 13 }, (_, i) => (
            <ellipse
              key={i}
              cx={(i - 6) * spread * 0.75}
              rx="92"
              ry="183"
              transform={'rotate(' + (i - 6) * spread * 0.43 + ')'}
            />
          ))}
          <g data-orbit="true" transform={'rotate(' + orbit + ')'}>
            <circle cx="193" r="36" fill="#ff5128" stroke="none" />
          </g>
        </g>
      </g>
      <g data-offset="true" transform={'translate(' + read('Offset') + ' 0)'}>
        <text
          x="26"
          y="305"
          fontSize={Math.min(172, 832 / title.length)}
          letterSpacing="-.06em"
          fontWeight="600"
        >
          {title}
        </text>
        <text x="40" y="360" fontSize="22">
          Studies in periodic motion
        </text>
      </g>
    </svg>
  )
}
