import { CATEGORIES, type CategoryId } from '../data/categories'

export interface Guess {
  category: CategoryId
  confidence: number
}

/** Below this the best answer is no better than a shrug, so nothing is suggested. */
const BEST_MIN = 0.3
/** Runners-up below this are noise. */
const OTHER_MIN = 0.1
const MAX = 3

/** What to offer when the station is unsure: its likeliest trucks, best first. Empty when it has no idea. */
export function topGuesses(scores: Record<CategoryId, number> | undefined): Guess[] {
  if (!scores) return []
  const ranked = CATEGORIES.map((c) => ({ category: c.id, confidence: scores[c.id] ?? 0 })).sort(
    (a, b) => b.confidence - a.confidence,
  )
  if (ranked[0].confidence < BEST_MIN) return []
  return ranked.filter((g) => g.confidence >= OTHER_MIN).slice(0, MAX)
}
