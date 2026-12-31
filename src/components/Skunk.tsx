import { useEffect, useRef, useState, type CSSProperties } from 'react'
import type { SkunkMood } from './skunkMood'

/** Long enough for the stamp, the tail and the cloud. */
const PUFF_MS = 1100

interface SkunkProps {
  mood: SkunkMood
  /** The tail stripe's colour: the truck the item went into. */
  stripe?: string
  className?: string
  /** Makes Whiff a button: it stamps its feet, lifts its tail and lets one go. */
  label?: string
}

/**
 * Whiff, the station's skunk. Flat shapes like the trucks, facing the scan
 * square on its left. The stripe on its tail takes the colour of the last truck.
 */
export function Skunk({ mood, stripe, className, label }: SkunkProps) {
  const [puff, setPuff] = useState(false)
  const timer = useRef(0)
  useEffect(() => () => window.clearTimeout(timer.current), [])

  const art = (
    <svg viewBox="0 0 200 200" aria-hidden="true" focusable="false">
      <ellipse cx="88" cy="194" rx="66" ry="5" fill="#000" opacity="0.35" />

      <g className="skunk-cloud" fill="#a9b665">
        <circle cx="150" cy="30" r="14" />
        <circle cx="170" cy="22" r="17" />
        <circle cx="186" cy="36" r="11" />
        <circle cx="166" cy="40" r="13" />
      </g>

      <g className="skunk-tail">
        <path
          className="skunk-fur"
          d="M92 180c26 12 58 10 76-8 14-6 22-22 16-34 10-12 8-28-2-36 8-14 6-28-2-36 10-16 8-34-6-46-18-16-48-10-58 14-8 18-2 36 2 50 6 18 10 30 4 44-5 13-14 20-24 22Z"
        />
        <path
          className="skunk-stripe"
          d="M104 170c26 4 50-6 59-30 8-22-5-40-7-62-1-18 8-26 5-38-3-10-15-13-23-6-11 10-9 28-4 46 5 19 12 36 3 55-6 12-18 19-32 21Z"
        />
      </g>

      <g className="skunk-body">
        <ellipse className="skunk-paw" cx="60" cy="189" rx="19" ry="8" />
        <ellipse className="skunk-paw" cx="102" cy="189" rx="19" ry="8" />
        <path className="skunk-fur" d="M81 100c-28 0-42 24-42 52 0 24 16 37 42 37s42-13 42-37c0-28-14-52-42-52Z" />
        <path d="M81 112c-14 0-20 18-20 40 0 20 8 31 20 31s20-11 20-31c0-22-6-40-20-40Z" fill="#ece8df" />

        {/* The depot's work vest, with its reflective bands */}
        <path d="M52 112c-9 9-13 24-13 40 0 9 2 16 6 22 7 3 14 4 21 4 1-24 0-46 4-66Z" fill="#c8682c" />
        <path d="M110 112c9 9 13 24 13 40 0 9-2 16-6 22-7 3-14 4-21 4-1-24 0-46-4-66Z" fill="#c8682c" />
        <path d="M39 148c9 4 18 5 27 5v9c-9 0-18-1-27-5ZM123 148c-9 4-18 5-27 5v9c9 0 18-1 27-5Z" fill="#f1ead2" />
      </g>

      <g className="skunk-head">
        <circle className="skunk-fur" cx="45" cy="45" r="14" />
        <circle className="skunk-fur" cx="115" cy="45" r="14" />
        <circle cx="46" cy="47" r="7" fill="#b98088" />
        <circle cx="114" cy="47" r="7" fill="#b98088" />
        <path
          className="skunk-fur"
          d="M80 32c-32 0-49 18-49 42 0 5-4 9-10 12 6 2 9 4 13 4 6 16 24 26 46 26s40-10 46-26c4 0 7-2 13-4-6-3-10-7-10-12 0-24-17-42-49-42Z"
        />
        {/* The blaze runs from the crown to the nose. */}
        <path d="M64 34c5-9 9-12 7-20 9 2 14 7 15 12 3-3 6-4 10-4-2 4-1 8 1 13-5 14-8 28-9 44H72c-1-16-3-31-8-45Z" fill="#ece8df" />
        <ellipse cx="80" cy="95" rx="25" ry="16" fill="#ece8df" />

        <g className="skunk-eyes">
          <ellipse cx="57" cy="73" rx="11" ry="13" fill="#fbfaf6" />
          <ellipse cx="103" cy="73" rx="11" ry="13" fill="#fbfaf6" />
          <g className="skunk-pupils">
            <circle cx="57" cy="74" r="7" fill="#17161b" />
            <circle cx="103" cy="74" r="7" fill="#17161b" />
            <circle cx="54.5" cy="71" r="2.2" fill="#fff" />
            <circle cx="100.5" cy="71" r="2.2" fill="#fff" />
          </g>
        </g>
        <g className="skunk-lids skunk-fur">
          <path d="M44 58h26v30H44zM90 58h26v30H90z" />
        </g>

        <path className="skunk-smile" d="M69 99c6 7 16 7 22 0" />
        <path className="skunk-smile skunk-flat" d="M72 103c5-3 11-3 16-1" />
        <ellipse className="skunk-gasp" cx="80" cy="103" rx="5" ry="5.5" fill="#7c3436" />
        <path className="skunk-mouth" d="M70 98h20c0 9-4 13-10 13s-10-4-10-13Z" fill="#7c3436" />
        <path className="skunk-nose" d="M70 85c0-5 5-7 10-7s10 2 10 7-6 9-10 9-10-4-10-9Z" fill="#d9808c" />
      </g>

      <g transform="translate(47 124)">
        <g className="skunk-arm skunk-arm-l">
          <path className="skunk-fur" d="M-9 0c-2 13-2 23 0 33a9.5 9.5 0 0 0 19 0c1-11 0-22-1-33a9 9 0 0 0-18 0Z" />
          <circle className="skunk-paw" cx=".5" cy="35" r="8" />
        </g>
      </g>
      <g transform="translate(115 124)">
        <g className="skunk-arm skunk-arm-r">
          <path className="skunk-fur" d="M-9 0c-1 11-2 22-1 33a9.5 9.5 0 0 0 19 0c2-10 2-20 0-33a9 9 0 0 0-18 0Z" />
          <circle className="skunk-paw" cx="-.5" cy="35" r="8" />
        </g>
      </g>
    </svg>
  )

  const shared = {
    className: `skunk ${className ?? ''}`,
    'data-mood': mood,
    'data-puff': puff || undefined,
    style: stripe ? ({ '--stripe': stripe } as CSSProperties) : undefined,
  }

  if (!label) {
    return (
      <span {...shared} aria-hidden="true">
        {art}
      </span>
    )
  }
  return (
    <button
      {...shared}
      type="button"
      aria-label={label}
      onClick={() => {
        window.clearTimeout(timer.current)
        setPuff(true)
        timer.current = window.setTimeout(() => setPuff(false), PUFF_MS)
      }}
    >
      {art}
    </button>
  )
}
