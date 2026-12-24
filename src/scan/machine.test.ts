import { describe, expect, it } from 'vitest'
import { CONFIDENCE_FLOOR, EARLY, initialScanState, LOCK_MAX_MS, LOCK_MS, scanReducer, type ScanEvent, type ScanState } from './machine'
import { PresenceDetector, SAMPLE } from './presence'

const run = (events: ScanEvent[], from: ScanState = initialScanState) => events.reduce(scanReducer, from)
const frame = (present: boolean, steady: boolean, now: number): ScanEvent => ({ type: 'FRAME', present, steady, now })
const ready = run([{ type: 'CAMERA_READY' }, { type: 'CALIBRATED' }])
const classifying = run([frame(true, true, 0), frame(true, true, LOCK_MS)], ready)

describe('scan machine', () => {
  it('calibrates once the camera is ready, then watches', () => {
    expect(run([{ type: 'CAMERA_READY' }]).phase).toBe('calibrating')
    expect(ready.phase).toBe('detecting')
  })

  it('decides after the item was held still for the lock time, and a wobble only pauses it', () => {
    let s = run([frame(true, true, 0)], ready)
    expect(s.phase).toBe('locked')
    s = run([frame(true, true, LOCK_MS / 2)], s)
    expect(s.lockProgress).toBeCloseTo(0.5)
    s = run([frame(true, false, LOCK_MS * 0.75)], s)
    expect(s.phase).toBe('locked')
    expect(s.lockProgress).toBeCloseTo(0.5)
    s = run([frame(true, true, LOCK_MS * 1.25)], s)
    expect(s.phase).toBe('classifying')
  })

  it('does not wait forever for a hand that keeps moving', () => {
    let s = run([frame(true, false, 0), frame(true, false, LOCK_MAX_MS - 1)], ready)
    expect(s.phase).toBe('locked')
    s = run([frame(true, false, LOCK_MAX_MS)], s)
    expect(s.phase).toBe('classifying')
  })

  it('sorts early once sure looks agree', () => {
    const look = (confidence: number, agreeing: number): ScanEvent => ({ type: 'LOOK', category: 'metal', confidence, agreeing })
    const locked = run([frame(true, true, 0), frame(true, true, EARLY.held)], ready)
    expect(run([look(0.95, 1)], locked).phase).toBe('locked')
    expect(run([look(EARLY.confidence - 0.01, 3)], locked).phase).toBe('locked')
    const s = run([look(0.95, 2)], locked)
    expect(s.phase).toBe('throwing')
    expect(s.verdict).toEqual({ category: 'metal', confidence: 0.95, source: 'model' })
    // Not while it is only just coming in, and not once a truck was picked.
    expect(run([frame(true, true, 0), look(0.95, 2)], ready).phase).toBe('locked')
    expect(run([{ type: 'PICK', category: 'glass' }, look(0.95, 2)], locked).verdict?.category).toBe('glass')
  })

  it('drops the lock when the item leaves', () => {
    const s = run([frame(true, true, 0), frame(false, true, 100)], ready)
    expect(s.phase).toBe('detecting')
  })

  it('throws a confident verdict straight away', () => {
    const s = run([{ type: 'CLASSIFIED', category: 'metal', confidence: 0.93 }], classifying)
    expect(s.phase).toBe('throwing')
    expect(s.verdict).toEqual({ category: 'metal', confidence: 0.93, source: 'model' })
  })

  it('asks the person when the model is unsure', () => {
    const s = run([{ type: 'CLASSIFIED', category: 'glass', confidence: CONFIDENCE_FLOOR - 0.01 }], classifying)
    expect(s.phase).toBe('needs-pick')
    const picked = run([{ type: 'PICK', category: 'glass' }], s)
    expect(picked.phase).toBe('throwing')
    expect(picked.verdict?.source).toBe('person')
  })

  it('waits for the item to leave before the next scan', () => {
    let s = run([{ type: 'CLASSIFIED', category: 'paper', confidence: 0.9 }, { type: 'SORT_DONE' }], classifying)
    expect(s.phase).toBe('cooldown')
    s = run([frame(true, true, 5000)], s)
    expect(s.phase).toBe('cooldown')
    s = run([frame(false, true, 5100)], s)
    expect(s.phase).toBe('detecting')
  })

  it('sorts by hand without a camera and goes back to standby', () => {
    let s = run([{ type: 'PICK', category: 'organic' }])
    expect(s.phase).toBe('throwing')
    s = run([{ type: 'SORT_DONE' }], s)
    expect(s.phase).toBe('idle')
  })

  it('ignores picks while a throw is under way', () => {
    const s = run([{ type: 'PICK', category: 'organic' }, { type: 'PICK', category: 'metal' }])
    expect(s.verdict?.category).toBe('organic')
  })

  it('marks a verdict that what you taught it settled', () => {
    const s = run([{ type: 'CLASSIFIED', category: 'glass', confidence: 0.8, assisted: true }], classifying)
    expect(s.verdict).toEqual({ category: 'glass', confidence: 0.8, source: 'model', assisted: true })
  })
})

describe('fixing the last sort', () => {
  const cooldown = run([{ type: 'CLASSIFIED', category: 'plastic', confidence: 0.9 }, { type: 'SORT_DONE' }], classifying)

  it('moves the item to the right truck, then waits for it to leave', () => {
    let s = run([{ type: 'FIX_START' }], cooldown)
    expect(s.phase).toBe('correcting')
    s = run([frame(false, true, 9000)], s)
    expect(s.phase).toBe('correcting')
    s = run([{ type: 'PICK', category: 'glass' }], s)
    expect(s.phase).toBe('throwing')
    expect(s.verdict).toEqual({ category: 'glass', confidence: null, source: 'fix' })
    s = run([{ type: 'SORT_DONE' }], s)
    expect(s.phase).toBe('cooldown')
  })

  it('goes back to where it was when cancelled', () => {
    const s = run([{ type: 'FIX_START' }, { type: 'FIX_CANCEL' }], ready)
    expect(s.phase).toBe('detecting')
  })

  it('cannot start while an item is waiting or flying', () => {
    expect(run([{ type: 'FIX_START' }], classifying).phase).toBe('classifying')
    const asking = run([{ type: 'CLASSIFIED', category: null, confidence: 0 }], classifying)
    expect(run([{ type: 'FIX_START' }], asking).phase).toBe('needs-pick')
  })

  it('returns to standby if the camera drops during a fix', () => {
    const s = run([{ type: 'FIX_START' }, { type: 'CAMERA_LOST' }, { type: 'FIX_CANCEL' }], ready)
    expect(s.phase).toBe('idle')
  })
})

describe('presence detector', () => {
  const flat = (v: number) => new Float32Array(SAMPLE * SAMPLE).fill(v)
  const withItem = (bg: number, item: number, share: number) => {
    const a = flat(bg)
    a.fill(item, 0, Math.floor(a.length * share))
    return a
  }

  it('calibrates, then sees an item that covers enough of the area', () => {
    const d = new PresenceDetector({ calibrationFrames: 3 })
    for (let i = 0; i < 3; i++) expect(d.push(flat(100))).toBeNull()
    expect(d.push(flat(100))?.present).toBe(false)
    expect(d.push(withItem(100, 200, 0.3))?.present).toBe(true)
  })

  it('ignores a global brightness change from auto-exposure', () => {
    const d = new PresenceDetector({ calibrationFrames: 1 })
    d.push(flat(100))
    expect(d.push(flat(140))?.present).toBe(false)
  })

  it('reports motion between frames', () => {
    const d = new PresenceDetector({ calibrationFrames: 1 })
    d.push(flat(100))
    d.push(withItem(100, 200, 0.3))
    expect(d.push(withItem(100, 200, 0.3))?.steady).toBe(true)
    expect(d.push(withItem(100, 200, 0.5))?.steady).toBe(false)
  })
})
