import { describe, expect, it } from 'vitest'
import { argmax, l2normalize, meanRows, rgbaToTensor, softmax } from './tensor'

/** 2x2 image: red, green / blue, white. */
const rgba = new Uint8ClampedArray([255, 0, 0, 255, 0, 255, 0, 255, 0, 0, 255, 255, 255, 255, 255, 255])

describe('rgbaToTensor', () => {
  it('writes planar RGB in 0..1 and drops alpha', () => {
    const t = rgbaToTensor(rgba, 2)
    expect(Array.from(t)).toEqual([1, 0, 0, 1, 0, 1, 0, 1, 0, 0, 1, 1])
  })

  it('appends a mirrored copy when asked', () => {
    const t = rgbaToTensor(rgba, 2, true)
    expect(t.length).toBe(24)
    // Second image, red plane: rows mirrored left to right.
    expect(Array.from(t.subarray(12, 16))).toEqual([0, 1, 1, 0])
  })

  it('rejects pixels of the wrong size', () => {
    expect(() => rgbaToTensor(rgba, 3)).toThrow()
  })
})

describe('scores', () => {
  it('softmax sums to one and keeps the order', () => {
    const p = softmax([2, 1, 0])
    expect(p.reduce((a, b) => a + b, 0)).toBeCloseTo(1)
    expect(argmax(p)).toBe(0)
    expect(p[1]).toBeGreaterThan(p[2])
  })

  it('softmax stays finite for large logits', () => {
    expect(softmax([1000, 999]).every(Number.isFinite)).toBe(true)
  })

  it('averages rows and normalises vectors', () => {
    expect(Array.from(meanRows(new Float32Array([1, 2, 3, 4]), 2, 2))).toEqual([2, 3])
    const v = l2normalize(new Float32Array([3, 4]))
    expect(v[0]).toBeCloseTo(0.6)
    expect(v[1]).toBeCloseTo(0.8)
  })
})
