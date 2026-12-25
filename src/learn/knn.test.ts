import { describe, expect, it } from 'vitest'
import type { CategoryId } from '../data/categories'
import { blend, K, MAX_WEIGHT, SIM_HIGH, SIM_LOW, type Lesson } from './knn'

/** A unit vector at cosine similarity `sim` to the first axis. */
const at = (sim: number, axis = 1): Float32Array => {
  const v = new Float32Array(8)
  v[0] = sim
  v[axis] = Math.sqrt(1 - sim * sim)
  return v
}
const query = at(1)

const modelSays = (top: CategoryId, p: number): Record<CategoryId, number> => {
  const rest = (1 - p) / 6
  return {
    organic: rest,
    plastic: rest,
    paper: rest,
    glass: rest,
    metal: rest,
    hazardous: rest,
    residual: rest,
    [top]: p,
  }
}

describe('learning from corrections', () => {
  it('leaves the model alone with nothing taught', () => {
    const b = blend(modelSays('plastic', 0.9), query, [])
    expect(b).toMatchObject({ category: 'plastic', weight: 0, voters: 0 })
    expect(b.confidence).toBeCloseTo(0.9)
  })

  it('ignores lessons that only look like the same kind of thing', () => {
    const lessons: Lesson[] = [{ label: 'glass', embedding: at(SIM_LOW - 0.01) }]
    expect(blend(modelSays('plastic', 0.9), query, lessons).category).toBe('plastic')
  })

  it('moves a near copy of a corrected item to the truck you chose', () => {
    const lessons: Lesson[] = [{ label: 'glass', embedding: at(SIM_HIGH + 0.001) }]
    const b = blend(modelSays('plastic', 0.9), query, lessons)
    expect(b.category).toBe('glass')
    expect(b.weight).toBeCloseTo(MAX_WEIGHT)
    expect(b.confidence).toBeGreaterThan(0.6)
  })

  it('counts a borderline match only a little', () => {
    const mid = (SIM_LOW + SIM_HIGH) / 2
    const b = blend(modelSays('plastic', 0.95), query, [{ label: 'glass', embedding: at(mid) }])
    expect(b.weight).toBeCloseTo(MAX_WEIGHT / 2, 2)
    expect(b.category).toBe('plastic')
  })

  it('settles an unsure answer when you taught it the same truck', () => {
    const b = blend(modelSays('metal', 0.45), query, [{ label: 'metal', embedding: at(0.999) }])
    expect(b.category).toBe('metal')
    expect(b.confidence).toBeGreaterThan(0.6)
  })

  it('lets the closest lessons outvote further ones, at most K of them', () => {
    const lessons: Lesson[] = [
      { label: 'paper', embedding: at(0.9995, 2) },
      ...Array.from({ length: 10 }, (_, i): Lesson => ({ label: 'residual', embedding: at(SIM_LOW + 0.001, 3 + (i % 4)) })),
    ]
    const b = blend(modelSays('plastic', 0.9), query, lessons)
    expect(b.voters).toBe(K)
    expect(b.category).toBe('paper')
  })

  it('ignores lessons taught to another model', () => {
    const lesson: Lesson = { label: 'glass', embedding: at(0.999), embeddedBy: 'new' }
    const says = modelSays('plastic', 0.9)
    expect(blend(says, query, [lesson], 'new').category).toBe('glass')
    expect(blend(says, query, [{ ...lesson, embeddedBy: 'old' }], 'new').voters).toBe(0)
    // Saved before models had ids.
    expect(blend(says, query, [{ ...lesson, embeddedBy: undefined }], 'new').voters).toBe(0)
  })

  it('keeps the scores a probability distribution', () => {
    const b = blend(modelSays('plastic', 0.7), query, [{ label: 'glass', embedding: at(0.995) }])
    const sum = Object.values(b.scores).reduce((a, x) => a + x, 0)
    expect(sum).toBeCloseTo(1)
  })
})
