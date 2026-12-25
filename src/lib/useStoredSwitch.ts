import { useCallback, useState } from 'react'

function read(key: string): boolean {
  try {
    return localStorage.getItem(key) !== 'off'
  } catch {
    return true
  }
}

/** An on/off setting this device remembers. On until it is turned off. */
export function useStoredSwitch(key: string): [boolean, () => void] {
  const [on, setOn] = useState(() => read(key))
  const toggle = useCallback(() => {
    const next = !on
    setOn(next)
    try {
      localStorage.setItem(key, next ? 'on' : 'off')
    } catch {
      // Not saved: it lasts until the tab closes.
    }
  }, [key, on])
  return [on, toggle]
}
