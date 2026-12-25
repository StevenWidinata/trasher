/** Below this the picture is too dark to judge; it has to get clearly brighter before the warning goes. */
const DARK_ON = 45
const DARK_OFF = 60

/**
 * How bright the lit parts of a picture are, 0..255: the 85th percentile, so
 * a black desk or a dark item in a well-lit room does not count as darkness.
 */
export function brightness(rgba: Uint8ClampedArray): number {
  const lumas = new Uint8Array(rgba.length / 4)
  for (let i = 0, p = 0; i < lumas.length; i++, p += 4) {
    lumas[i] = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2]
  }
  lumas.sort()
  return lumas[Math.floor(lumas.length * 0.85)] ?? 0
}

export function isDark(level: number, wasDark: boolean): boolean {
  return level < (wasDark ? DARK_OFF : DARK_ON)
}
