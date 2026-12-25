const line = {
  width: 16,
  height: 16,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.75,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
} as const

export function CloseIcon() {
  return (
    <svg {...line}>
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  )
}

export function TrashIcon() {
  return (
    <svg {...line}>
      <path d="M4 7h16M9 7V4h6v3M6.5 7l1 13h9l1-13M10 11v5M14 11v5" />
    </svg>
  )
}

export function SoundIcon({ on }: { on: boolean }) {
  return (
    <svg {...line} width={18} height={18}>
      <path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5H4Z" />
      {on ? <path d="M15.5 9a4.2 4.2 0 0 1 0 6M18.2 6.5a7.8 7.8 0 0 1 0 11" /> : <path d="m16 9.5 5 5M21 9.5l-5 5" />}
    </svg>
  )
}

export function HelpIcon() {
  return (
    <svg {...line} width={18} height={18}>
      <circle cx="12" cy="12" r="9" />
      <path d="M9.5 9.3a2.6 2.6 0 0 1 5 .9c0 1.8-2.5 2.2-2.5 3.8M12 17h.01" />
    </svg>
  )
}

export function FlipIcon() {
  return (
    <svg {...line} width={18} height={18}>
      <path d="M4 11a8 8 0 0 1 14-4.5L20 9M20 4v5h-5M20 13a8 8 0 0 1-14 4.5L4 15M4 20v-5h5" />
    </svg>
  )
}

export function LightIcon() {
  return (
    <svg {...line} width={18} height={18}>
      <path d="M7 4h10v3l-2.5 4v9h-5v-9L7 7V4ZM7 7h10M12 13.5v1.5" />
    </svg>
  )
}
