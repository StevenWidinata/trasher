import { describe, expect, it } from 'vitest'
import { brightness, isDark } from './light'

/** A picture where `share` of the pixels are at `light` and the rest at `dark`. */
const picture = (share: number, light: number, dark: number) => {
  const px = new Uint8ClampedArray(400 * 4)
  for (let i = 0; i < 400; i++) px.fill(i < share * 400 ? light : dark, i * 4, i * 4 + 4)
  return px
}

describe('too dark to see', () => {
  it('warns in a dark room', () => {
    expect(isDark(brightness(picture(1, 20, 20)), false)).toBe(true)
  })

  it('does not take a black desk in a lit room for darkness', () => {
    expect(isDark(brightness(picture(0.3, 170, 12)), false)).toBe(false)
  })

  it('does not flicker around the limit', () => {
    expect(isDark(52, false)).toBe(false)
    expect(isDark(52, true)).toBe(true)
  })
})
