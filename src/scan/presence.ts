/**
 * Cheap item detector for the scan area. Works on a tiny greyscale copy of
 * the reticle region: an item is "present" when enough pixels differ from
 * the learned empty background, and "steady" when consecutive frames barely
 * change. No model needed, a few microseconds per frame.
 */

export const SAMPLE = 48
const PIXELS = SAMPLE * SAMPLE

export interface PresenceReading {
  present: boolean
  steady: boolean
  /** Share of pixels that differ from the background, 0..1. */
  coverage: number
  /** Mean per-pixel change since the last frame, 0..255. */
  motion: number
}

export interface PresenceOptions {
  /** Per-pixel difference (0..255) that counts as changed. */
  pixelThreshold: number
  /** Share of changed pixels that counts as an item. */
  coverageOn: number
  /** Lower share at which an item counts as gone (hysteresis). */
  coverageOff: number
  /** Mean frame-to-frame change under which the item is steady. */
  steadyMotion: number
  /** Frames averaged into the background while calibrating. */
  calibrationFrames: number
}

export const DEFAULT_OPTIONS: PresenceOptions = {
  pixelThreshold: 28,
  coverageOn: 0.12,
  coverageOff: 0.06,
  steadyMotion: 4,
  calibrationFrames: 10,
}

export class PresenceDetector {
  private background: Float32Array | null = null
  private calibration: Float32Array = new Float32Array(PIXELS)
  private calibrated = 0
  private previous: Float32Array | null = null
  private wasPresent = false
  private readonly opts: PresenceOptions

  constructor(opts: Partial<PresenceOptions> = {}) {
    this.opts = { ...DEFAULT_OPTIONS, ...opts }
  }

  get isCalibrated(): boolean {
    return this.background !== null
  }

  recalibrate(): void {
    this.background = null
    this.calibration = new Float32Array(PIXELS)
    this.calibrated = 0
    this.previous = null
    this.wasPresent = false
  }

  /** Convert RGBA pixels of a SAMPLE×SAMPLE frame to luminance. */
  static toLuma(rgba: Uint8ClampedArray): Float32Array {
    const out = new Float32Array(PIXELS)
    for (let i = 0, p = 0; i < PIXELS; i++, p += 4) {
      out[i] = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2]
    }
    return out
  }

  /**
   * Feed one frame. Returns null while still calibrating.
   * Global brightness shifts (auto-exposure) are removed before comparing.
   */
  push(luma: Float32Array): PresenceReading | null {
    if (!this.background) {
      for (let i = 0; i < PIXELS; i++) this.calibration[i] += luma[i]
      this.calibrated++
      if (this.calibrated >= this.opts.calibrationFrames) {
        const bg = new Float32Array(PIXELS)
        for (let i = 0; i < PIXELS; i++) bg[i] = this.calibration[i] / this.calibrated
        this.background = bg
      }
      this.previous = luma
      return null
    }

    const bg = this.background
    // Clamped: an item filling most of the area must not pass for an exposure change.
    const shift = Math.max(-40, Math.min(40, medianShift(luma, bg)))
    let changed = 0
    let motion = 0
    const prev = this.previous
    for (let i = 0; i < PIXELS; i++) {
      if (Math.abs(luma[i] - shift - bg[i]) > this.opts.pixelThreshold) changed++
      if (prev) motion += Math.abs(luma[i] - prev[i])
    }
    this.previous = luma
    const coverage = changed / PIXELS
    motion = prev ? motion / PIXELS : 0

    const present = this.wasPresent ? coverage > this.opts.coverageOff : coverage > this.opts.coverageOn
    const steady = motion < this.opts.steadyMotion
    this.wasPresent = present

    // While the area is empty and calm, let the background follow slow
    // lighting changes so the station does not drift into false detections.
    if (!present && steady) {
      for (let i = 0; i < PIXELS; i++) bg[i] += (luma[i] - bg[i]) * 0.05
    }

    return { present, steady, coverage, motion }
  }
}

const histogram = new Uint32Array(511)

/**
 * The typical brightness change across the whole area. A median, not a mean,
 * so an item covering part of the frame does not count as an exposure shift.
 */
function medianShift(a: Float32Array, b: Float32Array): number {
  histogram.fill(0)
  for (let i = 0; i < a.length; i++) histogram[Math.round(a[i] - b[i]) + 255]++
  const half = a.length / 2
  let seen = 0
  for (let d = 0; d < histogram.length; d++) {
    seen += histogram[d]
    if (seen >= half) return d - 255
  }
  return 0
}
