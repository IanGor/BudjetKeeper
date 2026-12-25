import type { CSSProperties } from 'react'

type Flake = {
  id: number
  kind: 'crystal' | 'dot'
  x: string
  size: string
  dur: string
  delay: string
  sway: string
  opacity: number
}

// Fixed deterministic layout: no Math.random() on render, no timers, no React state.
const FLAKES: readonly Flake[] = [
  { id: 0, kind: 'crystal', x: '4%', size: '10px', dur: '17s', delay: '-4s', sway: '16px', opacity: 0.78 },
  { id: 1, kind: 'dot', x: '9%', size: '4px', dur: '14s', delay: '-11s', sway: '-14px', opacity: 0.62 },
  { id: 2, kind: 'dot', x: '15%', size: '5px', dur: '20s', delay: '-2s', sway: '18px', opacity: 0.7 },
  { id: 3, kind: 'crystal', x: '21%', size: '9px', dur: '22s', delay: '-16s', sway: '-18px', opacity: 0.85 },
  { id: 4, kind: 'dot', x: '27%', size: '3.5px', dur: '13s', delay: '-7s', sway: '12px', opacity: 0.5 },
  { id: 5, kind: 'crystal', x: '33%', size: '12px', dur: '19s', delay: '-14s', sway: '-20px', opacity: 0.9 },
  { id: 6, kind: 'dot', x: '39%', size: '4.5px', dur: '15s', delay: '-5s', sway: '15px', opacity: 0.65 },
  { id: 7, kind: 'dot', x: '45%', size: '3.5px', dur: '23s', delay: '-19s', sway: '-12px', opacity: 0.48 },
  { id: 8, kind: 'crystal', x: '51%', size: '8px', dur: '18s', delay: '-9s', sway: '22px', opacity: 0.75 },
  { id: 9, kind: 'dot', x: '57%', size: '5.5px', dur: '16s', delay: '-13s', sway: '-16px', opacity: 0.8 },
  { id: 10, kind: 'crystal', x: '63%', size: '11px', dur: '21s', delay: '-3s', sway: '14px', opacity: 0.88 },
  { id: 11, kind: 'dot', x: '68%', size: '4px', dur: '12s', delay: '-8s', sway: '-15px', opacity: 0.56 },
  { id: 12, kind: 'crystal', x: '74%', size: '9px', dur: '16s', delay: '-17s', sway: '20px', opacity: 0.72 },
  { id: 13, kind: 'dot', x: '79%', size: '5px', dur: '19s', delay: '-6s', sway: '-18px', opacity: 0.68 },
  { id: 14, kind: 'crystal', x: '84%', size: '10px', dur: '20s', delay: '-12s', sway: '16px', opacity: 0.95 },
  { id: 15, kind: 'dot', x: '89%', size: '3.5px', dur: '14s', delay: '-21s', sway: '-10px', opacity: 0.45 },
  { id: 16, kind: 'dot', x: '93%', size: '4.5px', dur: '18s', delay: '-10s', sway: '-19px', opacity: 0.64 },
  { id: 17, kind: 'crystal', x: '96%', size: '8px', dur: '23s', delay: '-15s', sway: '-14px', opacity: 0.76 },
]

function Crystal() {
  return (
    <svg viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.25" strokeLinecap="round">
      <line x1="8" y1="1.5" x2="8" y2="14.5" />
      <line x1="2.4" y1="4.75" x2="13.6" y2="11.25" />
      <line x1="13.6" y1="4.75" x2="2.4" y2="11.25" />
    </svg>
  )
}

export function Snowfall() {
  return (
    <div className="snowfall" aria-hidden="true">
      {FLAKES.map((f) => (
        <span
          key={f.id}
          className={`snowflake ${f.kind}`}
          style={
            {
              '--x': f.x,
              '--size': f.size,
              '--dur': f.dur,
              '--delay': f.delay,
              '--sway': f.sway,
              '--o': f.opacity,
            } as CSSProperties
          }
        >
          {f.kind === 'crystal' && <Crystal />}
        </span>
      ))}
    </div>
  )
}
