import { useCallback, useEffect, useLayoutEffect, useRef } from 'react'
import { useStoredSwitch } from './useStoredSwitch'

/**
 * landed  the item dropped into its truck
 * asking  the station is unsure and needs you to pick
 */
export type Signal = 'landed' | 'asking'

const BUZZ: Record<Signal, number | number[]> = { landed: 30, asking: [40, 70, 40] }

/** One note, faded in and out so it never clicks. */
function note(ctx: AudioContext, type: OscillatorType, from: number, to: number, start: number, length: number, volume: number) {
  const t = ctx.currentTime + start
  const osc = ctx.createOscillator()
  const gain = ctx.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(from, t)
  osc.frequency.exponentialRampToValueAtTime(to, t + length)
  gain.gain.setValueAtTime(0.0001, t)
  gain.gain.exponentialRampToValueAtTime(volume, t + 0.012)
  gain.gain.exponentialRampToValueAtTime(0.0001, t + length)
  osc.connect(gain).connect(ctx.destination)
  osc.start(t)
  osc.stop(t + length + 0.02)
}

function sound(ctx: AudioContext, signal: Signal) {
  if (signal === 'landed') {
    // A load dropping into a steel hopper, then a short chime.
    note(ctx, 'sine', 170, 55, 0, 0.2, 0.3)
    note(ctx, 'triangle', 660, 660, 0.1, 0.16, 0.07)
    note(ctx, 'triangle', 880, 880, 0.2, 0.26, 0.07)
  } else {
    note(ctx, 'triangle', 494, 494, 0, 0.16, 0.1)
    note(ctx, 'triangle', 392, 392, 0.17, 0.26, 0.1)
  }
}

/** Sounds and vibration for the moments you may not be looking at the screen, with one switch for both. */
export function useSignals(): { on: boolean; toggle: () => void; signal: (s: Signal) => void } {
  const [on, toggle] = useStoredSwitch('trasher.sound')
  const ctx = useRef<AudioContext | null>(null)
  // Read when a signal is due, so flipping the switch never sets one off.
  const onRef = useRef(on)
  useLayoutEffect(() => {
    onRef.current = on
  }, [on])

  // Browsers keep a page silent until the first tap or key, so the sound starts there.
  useEffect(() => {
    if (!on) return
    const wake = () => {
      try {
        ctx.current ??= new AudioContext()
        // Phones suspend it again when the page was in the background.
        if (ctx.current.state !== 'running') ctx.current.resume().catch(() => {})
      } catch {
        // No sound on this device; everything it says is on screen too.
      }
    }
    window.addEventListener('pointerup', wake)
    window.addEventListener('keydown', wake)
    return () => {
      window.removeEventListener('pointerup', wake)
      window.removeEventListener('keydown', wake)
    }
  }, [on])

  const signal = useCallback((s: Signal) => {
    if (!onRef.current) return
    if (ctx.current?.state === 'running') sound(ctx.current, s)
    if (navigator.userActivation?.hasBeenActive) navigator.vibrate?.(BUZZ[s])
  }, [])

  return { on, toggle, signal }
}
