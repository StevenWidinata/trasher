import { describe, expect, it } from 'vitest'
import { PresenceDetector, SAMPLE, WHOLE } from './presence'

/** An empty desk with bright rectangles on it: [x, y, width, height] in samples. */
function frame(...items: [number, number, number, number][]): Float32Array {
  const luma = new Float32Array(SAMPLE * SAMPLE).fill(90)
  for (const [x, y, w, h] of items) {
    for (let r = y; r < y + h; r++) luma.fill(200, r * SAMPLE + x, r * SAMPLE + x + w)
  }
  return luma
}

function watching(): PresenceDetector {
  const detector = new PresenceDetector({ calibrationFrames: 1 })
  detector.push(frame())
  return detector
}

describe('itemZoom', () => {
  it('covers the whole square when nothing changed', () => {
    const detector = watching()
    detector.push(frame())
    expect(detector.itemZoom()).toEqual(WHOLE)
  })

  it('frames a small item, with a margin on every side', () => {
    const detector = watching()
    detector.push(frame([20, 10, 20, 12]))
    const zoom = detector.itemZoom()
    expect(zoom.size).toBeCloseTo((20 / SAMPLE) * 1.2)
    expect(zoom.x * SAMPLE).toBeLessThan(20)
    expect((zoom.x + zoom.size) * SAMPLE).toBeGreaterThan(40)
    expect(zoom.y * SAMPLE).toBeLessThan(10)
    expect((zoom.y + zoom.size) * SAMPLE).toBeGreaterThan(22)
  })

  it('stays inside the square for an item in the corner', () => {
    const detector = watching()
    detector.push(frame([28, 28, 20, 20]))
    const zoom = detector.itemZoom()
    expect(zoom.x + zoom.size).toBeCloseTo(1)
    expect(zoom.y + zoom.size).toBeCloseTo(1)
  })

  it('does not zoom in past the limit, or out past the square', () => {
    const detector = watching()
    detector.push(frame([20, 20, 4, 4]))
    expect(detector.itemZoom().size).toBe(0.4)
    detector.push(frame([1, 1, 46, 46]))
    expect(detector.itemZoom()).toEqual(WHOLE)
  })

  it('ignores a single stray pixel', () => {
    const detector = watching()
    detector.push(frame([20, 20, 14, 14], [0, 0, 1, 1]))
    expect(detector.itemZoom().size).toBe(0.4)
  })
})

describe('leftovers', () => {
  it('counts the area as empty again when a small, still change is all that is left', () => {
    const detector = watching()
    expect(detector.push(frame([10, 10, 28, 28]))?.present).toBe(true)
    // The item is gone, but 9% of the area no longer matches the learned background.
    const leftover = frame([0, 0, 48, 4])
    let reading = detector.push(leftover)
    expect(reading?.present).toBe(true)
    for (let i = 0; i < 25; i++) reading = detector.push(leftover)
    expect(reading?.present).toBe(false)
    // And it is learned as background, so the next item starts clean.
    for (let i = 0; i < 60; i++) reading = detector.push(leftover)
    expect(reading?.coverage).toBe(0)
  })

  it('keeps seeing an item that stays', () => {
    const detector = watching()
    let reading = null
    for (let i = 0; i < 100; i++) reading = detector.push(frame([14, 14, 20, 20]))
    expect(reading?.present).toBe(true)
  })
})
