export interface Box {
  x: number
  y: number
  size: number
}

/** Share of the screen's short side the scan square takes up. */
export const RETICLE_SHARE = 0.62

/** The scan square, in display pixels of the TV screen. */
export function reticleBox(width: number, height: number): Box {
  const size = Math.round(Math.min(width, height) * RETICLE_SHARE)
  return { x: Math.round((width - size) / 2), y: Math.round((height - size) / 2), size }
}

/**
 * Map the scan square from display pixels into source-video pixels, for a
 * video drawn with `object-fit: cover`. The square is centred, so mirroring
 * the feed does not move it.
 */
export function reticleInVideo(
  displayW: number,
  displayH: number,
  videoW: number,
  videoH: number,
): Box {
  const box = reticleBox(displayW, displayH)
  const scale = Math.max(displayW / videoW, displayH / videoH)
  const offsetX = (displayW - videoW * scale) / 2
  const offsetY = (displayH - videoH * scale) / 2
  return {
    x: (box.x - offsetX) / scale,
    y: (box.y - offsetY) / scale,
    size: box.size / scale,
  }
}
