import { CATEGORIES, type Category } from '../data/categories'

/** A truck's colour; with shortcuts on, a key cap that also shows which number sends an item there. */
export function TruckKey({ category, showKey }: { category: Category; showKey: boolean }) {
  if (!showKey) return <span className="swatch" style={{ background: category.color }} />
  return (
    <span className="truck-key" style={{ background: category.color, color: category.ink }} aria-hidden="true">
      {CATEGORIES.indexOf(category) + 1}
    </span>
  )
}
