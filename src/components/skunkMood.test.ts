import { describe, expect, it } from 'vitest'
import { moodFor } from './skunkMood'

describe('moodFor', () => {
  it('follows a scan from an empty square to the truck', () => {
    expect((['calibrating', 'detecting', 'locked', 'classifying', 'throwing', 'cooldown'] as const).map((p) => moodFor(p, true))).toEqual([
      'wait',
      'watch',
      'sniff',
      'sniff',
      'sorted',
      'sorted',
    ])
  })

  it('shrugs when the station is unsure', () => {
    expect(moodFor('needs-pick', true)).toBe('ask')
  })

  it('waits without a camera, but still reacts to sorting and fixing by hand', () => {
    expect(moodFor('detecting', false)).toBe('wait')
    expect(moodFor('throwing', false)).toBe('sorted')
    expect(moodFor('correcting', false)).toBe('oops')
  })
})
