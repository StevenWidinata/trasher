import { describe, expect, it } from 'vitest'
import { EMPTY_COUNTS, type CategoryId } from '../data/categories'
import type { Classification } from './classifier'
import { Looks, WINDOW } from './looks'

const look = (category: CategoryId, confidence: number, other: CategoryId = 'residual', assisted = false): Classification => ({
  category,
  confidence,
  scores: { ...EMPTY_COUNTS, [category]: confidence, [other]: 1 - confidence },
  assisted,
})

describe('looks', () => {
  it('averages the looks, so one bad frame does not decide', () => {
    const l = new Looks()
    l.add(look('metal', 0.9))
    l.add(look('glass', 0.6, 'metal'))
    const r = l.add(look('metal', 0.9))
    expect(r.category).toBe('metal')
    expect(r.confidence).toBeCloseTo((0.9 + 0.4 + 0.9) / 3)
  })

  it('counts only the latest looks that agree in a row', () => {
    const l = new Looks()
    l.add(look('metal', 0.9))
    l.add(look('glass', 0.9))
    l.add(look('glass', 0.9))
    expect(l.agreeing('glass')).toBe(2)
    expect(l.agreeing('metal')).toBe(0)
  })

  it('forgets looks from before the window and after clear', () => {
    const l = new Looks()
    l.add(look('paper', 1))
    let r = look('glass', 1)
    for (let i = 0; i < WINDOW; i++) r = l.add(look('glass', 1))
    expect(r.confidence).toBeCloseTo(1)
    l.clear()
    expect(l.agreeing('glass')).toBe(0)
  })

  it('credits your corrections when they settled the answer', () => {
    const l = new Looks()
    l.add(look('glass', 0.9, 'metal', true))
    expect(l.add(look('glass', 0.9)).assisted).toBe(true)
  })

  it('passes through an answer without scores (no model)', () => {
    expect(new Looks().add({ category: null, confidence: 0 })).toEqual({ category: null, confidence: 0 })
  })
})
