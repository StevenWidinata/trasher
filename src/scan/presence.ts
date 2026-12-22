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

/** A square part of the scan area, as shares (0..1) of its width. */
export interface Zoom {
  x: number
  y: number
  size: number
}

export const WHOLE: Zoom = { x: 0, y: 0, size: 1 }
/** Room left around the item, so its edges stay in view. */
const ZOOM_MARGIN = 1.2
/** Closest the station zooms in; past this the camera image is mostly blur. */
const ZOOM_MIN = 0.4

export interface PresenceOptions {
  /** Per-pixel difference (0..255) that counts as changed. */
  pixelThreshold: number
  /** Share of changed pixels that counts as an item. */
  coverageOn: number
  /** Lower share at which an item counts as gone (hysteresis). */
  coverageOff: number
  /**
   * Frames a still change between the two shares may last before it counts as
   * a leftover (a shadow, a moved cloth) and not the item. Without this, the
   * station would wait forever for it to be taken away.
   */
  leftoverFrames: number
  /** Mean frame-to-frame change under which the item is steady. */
  steadyMotion: number
  /** Frames averaged into the background while calibrating. */
  calibrationFrames: number
}

export const DEFAULT_OPTIONS: PresenceOptions = {
  pixelThreshold: 28,
  coverageOn: 0.12,
  coverageOff: 0.06,
  leftoverFrames: 20,
  steadyMotion: 4,
  calibrationFrames: 10,
}

export class PresenceDetector {
  private background: Float32Array | null = null
  private calibration: Float32Array = new Float32Array(PIXELS)
  private calibrated = 0
  private previous: Float32Array | null = null
  /** Pixels that differed from the background in the last frame. */
  private changed = new Uint8Array(PIXELS)
  private wasPresent = false
  private leftover = 0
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
    this.changed.fill(0)
    this.previous = null
    this.wasPresent = false
    this.leftover = 0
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
      const differs = Math.abs(luma[i] - shift - bg[i]) > this.opts.pixelThreshold
      this.changed[i] = differs ? 1 : 0
      if (differs) changed++
      if (prev) motion += Math.abs(luma[i] - prev[i])
    }
    this.previous = luma
    const coverage = changed / PIXELS
    motion = prev ? motion / PIXELS : 0

    const steady = motion < this.opts.steadyMotion
    const between = coverage > this.opts.coverageOff && coverage <= this.opts.coverageOn
    this.leftover = this.wasPresent && between && steady ? this.leftover + 1 : 0
    const present =
      coverage > this.opts.coverageOn || (this.wasPresent && between && this.leftover < this.opts.leftoverFrames)
    this.wasPresent = present

    // While the area is empty and calm, let the background follow slow
    // lighting changes so the station does not drift into false detections.
    if (!present && steady) {
      for (let i = 0; i < PIXELS; i++) bg[i] += (luma[i] - bg[i]) * 0.05
    }

    return { present, steady, coverage, motion }
  }

  /**
   * The part of the scan area the item takes up, going by the last frame.
   * The model was trained on photos an item fills, and does much worse when
   * it is small in the picture (training/README.md, "Small items").
   */
  itemZoom(): Zoom {
    const rows = new Uint8Array(SAMPLE)
    const cols = new Uint8Array(SAMPLE)
    for (let i = 0; i < PIXELS; i++) {
      if (!this.changed[i]) continue
      rows[Math.floor(i / SAMPLE)]++
      cols[i % SAMPLE]++
    }
    const y = extent(rows)
    const x = extent(cols)
    if (!x || !y) return WHOLE
    const size = Math.min(1, Math.max(ZOOM_MIN, (Math.max(x.length, y.length) / SAMPLE) * ZOOM_MARGIN))
    const place = (centre: number) => Math.min(1 - size, Math.max(0, centre / SAMPLE - size / 2))
    return { x: place(x.centre), y: place(y.centre), size }
  }
}

/** First to last line with at least two changed pixels: one alone is camera noise. */
function extent(counts: Uint8Array): { centre: number; length: number } | null {
  const first = counts.findIndex((n) => n >= 2)
  if (first < 0) return null
  const end = counts.findLastIndex((n) => n >= 2) + 1
  return { centre: (first + end) / 2, length: end - first }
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
