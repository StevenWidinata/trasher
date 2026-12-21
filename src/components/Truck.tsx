import type { CSSProperties, Ref } from 'react'
import { PAINTS, type Category } from '../data/categories'

interface TruckProps {
  category: Category
  paint: number
  ref?: Ref<SVGSVGElement>
}

/**
 * A rear-loader garbage truck seen from the side, facing right (the way it
 * drives off). The body takes a livery paint; the signboard keeps the
 * category colour. `.truck-hopper` marks where thrown items land.
 */
export function Truck({ category, paint, ref }: TruckProps) {
  const p = PAINTS[paint]
  return (
    <svg
      ref={ref}
      className="truck"
      viewBox="0 0 200 104"
      aria-hidden="true"
      data-livery={p.name}
      style={{ '--paint': p.body, '--rib': p.rib } as CSSProperties}
    >
      <ellipse cx="100" cy="99" rx="94" ry="4" fill="#000" opacity="0.35" />

      {/* Container body with the slanted rear loader */}
      <path className="truck-paint" d="M20 14 H128 V76 H8 V30 Z" />
      <path className="truck-rib" d="M8 30 L20 14 H26 L14 30 V76 H8 Z" />
      <rect className="truck-rib" x="122" y="14" width="6" height="62" />
      <rect className="truck-hopper" x="26" y="8" width="40" height="7" rx="1.5" fill="#101011" />
      <rect x="24" y="6" width="44" height="3" rx="1.5" fill="#2a2a2c" />

      {/* Signboard */}
      <rect x="30" y="28" width="88" height="34" rx="3" fill={category.color} />
      <text
        x="74"
        y="52"
        textAnchor="middle"
        className="truck-plate"
        fill={category.ink}
        textLength={category.plate.length > 6 ? 76 : undefined}
        lengthAdjust="spacingAndGlyphs"
      >
        {category.plate}
      </text>

      {/* Cab */}
      <path className="truck-paint" d="M132 32 H162 Q170 32 174 41 L184 60 V80 H132 Z" />
      <path d="M150 38 H161 Q166 38 169 44 L175 56 H150 Z" fill="#1c262d" />
      <path d="M153 41 L158 41 L152 53 L150 53 Z" fill="#ffffff" opacity="0.12" />
      <rect x="136" y="38" width="10" height="3" rx="1" className="truck-rib" />
      <text x="138" y="73" className="truck-fleet" fill={p.light ? 'rgba(0,0,0,0.55)' : 'rgba(255,255,255,0.6)'}>
        {category.fleet}
      </text>
      <rect x="180" y="62" width="5" height="5" rx="1" fill="#e9e3c9" />

      {/* Chassis and bumper */}
      <rect x="6" y="76" width="182" height="8" rx="2" fill="#1b1b1c" />
      <rect x="182" y="76" width="8" height="9" rx="2" fill="#2b2b2d" />

      {/* Wheels: spokes make the spin readable */}
      {[38, 66, 154].map((cx) => (
        <g key={cx} className="truck-wheel">
          <circle cx={cx} cy="88" r="12" fill="#111112" />
          <circle cx={cx} cy="88" r="6.5" fill="#6f7277" />
          <rect x={cx - 1} y="82" width="2" height="12" fill="#3a3c40" />
          <rect x={cx - 6} y="87" width="12" height="2" fill="#3a3c40" />
          <circle cx={cx} cy="88" r="2" fill="#2a2b2e" />
        </g>
      ))}
    </svg>
  )
}
