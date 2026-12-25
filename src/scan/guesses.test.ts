import { describe, expect, it } from 'vitest'
import type { CategoryId } from '../data/categories'
import { topGuesses } from './guesses'

const scores = (over: Partial<Record<CategoryId, number>>): Record<CategoryId, number> => ({
  organic: 0,
  plastic: 0,
  paper: 0,
  glass: 0,
  metal: 0,
  hazardous: 0,
  residual: 0,
  ...over,
})

describe('best guesses', () => {
  it('offers the likeliest trucks, best first, at most three', () => {
    const g = topGuesses(scores({ glass: 0.25, plastic: 0.4, metal: 0.2, paper: 0.15 }))
    expect(g.map((x) => x.category)).toEqual(['plastic', 'glass', 'metal'])
  })

  it('leaves out runners-up that are only noise', () => {
    expect(topGuesses(scores({ plastic: 0.55, glass: 0.36, paper: 0.09 })).map((x) => x.category)).toEqual(['plastic', 'glass'])
  })

  it('offers nothing when the station has no idea, as with a hand or a face', () => {
    expect(topGuesses(scores({ organic: 0.16, plastic: 0.2, paper: 0.14, glass: 0.14, metal: 0.12, hazardous: 0.12, residual: 0.12 }))).toEqual([])
    expect(topGuesses(undefined)).toEqual([])
  })
})
