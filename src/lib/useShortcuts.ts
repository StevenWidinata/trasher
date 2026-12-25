import { useEffect } from 'react'
import { CATEGORIES, type CategoryId } from '../data/categories'
import { useStoredSwitch } from './useStoredSwitch'

/**
 * 1 to 7 send the item to a truck, W fixes the last sort. They can be turned
 * off, because single keys get in the way of speech input.
 */
export function useShortcuts(onTruck: (id: CategoryId) => void, onFix: () => void): [boolean, () => void] {
  const [on, toggle] = useStoredSwitch('trasher.shortcuts')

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

  return [on, toggle]
}
