import { useCallback, useEffect, useState } from 'react'
import { CATEGORIES, type CategoryId } from '../data/categories'

const STORED = 'trasher.shortcuts'

function readStored(): boolean {
  try {
    return localStorage.getItem(STORED) !== 'off'
  } catch {
    return true
  }
}

/**
 * 1 to 7 send the item to a truck, W fixes the last sort. They can be turned
 * off, because single keys get in the way of speech input.
 */
export function useShortcuts(onTruck: (id: CategoryId) => void, onFix: () => void): [boolean, () => void] {
  const [on, setOn] = useState(readStored)

  useEffect(() => {
    if (!on) return
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return
      // A list picks its options by typing, and the history is in front of the trucks.
      if (e.target instanceof Element && e.target.closest('select, input, textarea')) return
      if (document.querySelector('dialog[open]')) return
      const truck = /^[1-9]$/.test(e.key) ? CATEGORIES[Number(e.key) - 1] : undefined
      if (truck) onTruck(truck.id)
      else if (e.key.toLowerCase() === 'w') onFix()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [on, onTruck, onFix])

  const toggle = useCallback(() => {
    setOn((was) => {
      try {
        localStorage.setItem(STORED, was ? 'off' : 'on')
      } catch {
        // Not saved: it lasts until the tab closes.
      }
      return !was
    })
  }, [])

  return [on, toggle]
}
