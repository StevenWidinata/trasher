import { CATEGORIES, type CategoryId } from '../data/categories'

/**
 * Learning from your corrections, on the device.
 *
 * Every item you sort by hand or move to another truck is kept as an
 * example: its embedding (the model's image features) and the truck you
 * chose. A new item is compared to those examples. When it looks like one
 * of them, a vote of its nearest examples is blended into the model's
 * scores; the closer the match, the more the vote counts. Items unlike
 * anything you taught keep the model's answer unchanged.
 *
 * The thresholds come from training/calibrate_knn.py, measured on held-out
 * photos; keep them in step with that script.
 */

export interface Lesson {
  label: CategoryId
  /** L2-normalised, so a dot product is the cosine similarity. */
  embedding: Float32Array
  /** Id of the model that made the embedding. */
  embeddedBy?: string
}

/** How many nearest examples vote. */
export const K = 5
/**
 * Below this similarity an example is ignored. Two different items of the
 * same truck have a median similarity of 0.64 and rarely pass 0.95; a new
 * shot of the same item has a median of 0.99. Lower thresholds pull other
 * items towards one mistake: with 143 lessons and 1,800 new shots, starting
 * at 0.80 broke 546 right answers, while 0.96 fixed 73 and broke 10.
 */
export const SIM_LOW = 0.96
/** At or above this similarity the vote counts fully. */
export const SIM_HIGH = 0.985
/** The most the vote can count against the model, 0..1. */
export const MAX_WEIGHT = 0.85
/** How sharply closer examples outvote further ones. */
export const TEMP = 0.01

export interface Blend {
  scores: Record<CategoryId, number>
  category: CategoryId
  confidence: number
  /** How much the examples counted, 0..1. */
  weight: number
  /** How many examples voted. */
  voters: number
}

function dot(a: Float32Array, b: Float32Array): number {
  let s = 0
  const n = Math.min(a.length, b.length)
  for (let i = 0; i < n; i++) s += a[i] * b[i]
  return s
}

function top(scores: Record<CategoryId, number>): [CategoryId, number] {
  let best: CategoryId = CATEGORIES[0].id
  for (const c of CATEGORIES) if (scores[c.id] > scores[best]) best = c.id
  return [best, scores[best]]
}

/** The model's scores, adjusted by what you taught it. */
export function blend(
  modelScores: Record<CategoryId, number>,
  embedding: Float32Array,
  lessons: readonly Lesson[],
  embeddedBy?: string,
): Blend {
  const nearest: { sim: number; label: CategoryId }[] = []
  for (const l of lessons) {
    // Taught to an earlier model: its features mean something else to this one.
    if (l.embeddedBy !== embeddedBy || l.embedding.length !== embedding.length) continue
    const sim = dot(embedding, l.embedding)
    if (sim < SIM_LOW) continue
    nearest.push({ sim, label: l.label })
  }
  nearest.sort((a, b) => b.sim - a.sim)
  nearest.splice(K)

  const [modelBest, modelConf] = top(modelScores)
  if (nearest.length === 0) {
    return { scores: modelScores, category: modelBest, confidence: modelConf, weight: 0, voters: 0 }
  }

  const best = nearest[0].sim
  const vote = Object.fromEntries(CATEGORIES.map((c) => [c.id, 0])) as Record<CategoryId, number>
  let total = 0
  for (const n of nearest) {
    const w = Math.exp((n.sim - best) / TEMP)
    vote[n.label] += w
    total += w
  }
  const weight = MAX_WEIGHT * Math.min(1, (best - SIM_LOW) / (SIM_HIGH - SIM_LOW))
  const scores = Object.fromEntries(
    CATEGORIES.map((c) => [c.id, (1 - weight) * (modelScores[c.id] ?? 0) + (weight * vote[c.id]) / total]),
  ) as Record<CategoryId, number>
  const [category, confidence] = top(scores)
  return { scores, category, confidence, weight, voters: nearest.length }
}
