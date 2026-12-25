import { readFileSync } from 'node:fs'
import type { Page } from '@playwright/test'

const CAN = `data:image/jpeg;base64,${readFileSync(new URL('./fixtures/can.jpg', import.meta.url)).toString('base64')}`

declare global {
  interface Window {
    /** Puts the test item in front of the fake camera, or takes it away. */
    __showItem?: (on: boolean) => void
    /** How much of the light is gone, 0..1. */
    __darkness?: number
    /** What the page asked the camera for. */
    __asked?: MediaStreamConstraints[]
    __light?: boolean
  }
}

/**
 * Replaces the camera with a canvas the test controls: an empty desk, and
 * the item in the middle of the frame when `showItem(page, true)` is called.
 * `size` is the item's longest side as a share of the frame's height.
 * `guide` leaves the first-visit guide in place, and `phone` adds a second camera and a light.
 * Unlike a looping video file, the item appears exactly when the test wants.
 */
export async function useFakeCamera(page: Page, { image = CAN, size = 0.5, guide = false, phone = false } = {}): Promise<void> {
  await page.addInitScript(({ src, share, guide, phone }) => {
    if (!guide) localStorage.setItem('trasher.first-visit', 'off')
    const W = 640
    const H = 480
    const canvas = document.createElement('canvas')
    canvas.width = W
    canvas.height = H
    const ctx = canvas.getContext('2d')!

    // A plain desk with a little grain, like a real camera sees it.
    const desk = ctx.createImageData(W, H)
    let seed = 7
    for (let i = 0; i < desk.data.length; i += 4) {
      seed = (seed * 16807) % 2147483647
      const n = (seed % 12) - 6
      desk.data[i] = 92 + n
      desk.data[i + 1] = 88 + n
      desk.data[i + 2] = 82 + n
      desk.data[i + 3] = 255
    }

    const item = new Image()
    item.src = src
    let showing = false
    window.__showItem = (on) => {
      showing = on
    }

    const draw = () => {
      ctx.putImageData(desk, 0, 0)
      if (showing && item.complete && item.naturalWidth) {
        const side = H * share
        const scale = Math.min(side / item.naturalWidth, side / item.naturalHeight)
        const w = item.naturalWidth * scale
        const h = item.naturalHeight * scale
        ctx.drawImage(item, (W - w) / 2, (H - h) / 2, w, h)
      }
      if (window.__darkness) {
        ctx.fillStyle = `rgb(0 0 0 / ${window.__darkness})`
        ctx.fillRect(0, 0, W, H)
      }
    }
    draw()
    // Headless pages still run timers; a canvas stream only sends frames that were drawn.
    setInterval(draw, 1000 / 30)

    const stream = canvas.captureStream(30)
    window.__asked = []
    navigator.mediaDevices.getUserMedia = async (asked) => {
      window.__asked!.push(asked!)
      const copy = stream.clone()
      if (phone) {
        const facingMode = ((asked!.video as MediaTrackConstraints).facingMode as { ideal: string }).ideal
        const track = copy.getVideoTracks()[0]
        track.getSettings = () => ({ facingMode, deviceId: facingMode })
        track.getCapabilities = () => (facingMode === 'environment' ? ({ torch: true } as MediaTrackCapabilities) : {})
        track.applyConstraints = async (c) => {
          window.__light = (c!.advanced![0] as { torch: boolean }).torch
        }
      }
      return copy
    }
    if (phone) {
      const cams = ['environment', 'user'].map((id) => ({ kind: 'videoinput', deviceId: id, label: id, groupId: '' }))
      navigator.mediaDevices.enumerateDevices = async () => cams as MediaDeviceInfo[]
    }
  }, { src: image, share: size, guide, phone })
}

export async function showItem(page: Page, on: boolean): Promise<void> {
  await page.evaluate((v) => window.__showItem?.(v), on)
}

/** Waits until the station is watching an empty scan square with the model loaded. */
export async function waitUntilWatching(page: Page, timeout = 120_000): Promise<void> {
  await page.locator('.tv-screen[data-phase="detecting"]').waitFor({ timeout })
  await page.waitForFunction(() => /CPU|GPU/.test(document.querySelector('.hud-tr')?.textContent ?? ''), null, {
    timeout,
  })
}
