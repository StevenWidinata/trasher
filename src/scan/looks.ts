import { CATEGORIES, type CategoryId } from '../data/categories'
import type { Classification } from './classifier'

/** How many of the latest looks count: earlier ones may show the item still coming in. */
export const WINDOW = 4

/**
 * Averages the model's answers over several looks at the same item. One
 * frame can be blurred or catch a reflection; the mean of a few is steadier.
 */
export class Looks {
  private recent: Classification[] = []

  clear(): void {
    this.recent = []
  }

  /** The combined answer with this look included. */
  add(look: Classification): Classification {
    if (!look.scores) return look
    this.recent = [...this.recent, look].slice(-WINDOW)
    const n = this.recent.length
    const scores = Object.fromEntries(
      CATEGORIES.map((c) => [c.id, this.recent.reduce((sum, l) => sum + (l.scores?.[c.id] ?? 0), 0) / n]),
    ) as Record<CategoryId, number>
    let category = CATEGORIES[0].id
    for (const c of CATEGORIES) if (scores[c.id] > scores[category]) category = c.id
    return {
      ...look,
      category,
      confidence: scores[category],
      scores,
      assisted: this.recent.some((l) => l.assisted && l.category === category),
    }
  }

  /** How many of the latest looks in a row gave this answer. */
  agreeing(category: CategoryId | null): number {
    let n = 0
    for (let i = this.recent.length - 1; i >= 0 && this.recent[i].category === category; i--) n++
    return n
  }
}
