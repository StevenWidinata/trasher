import gsap from 'gsap'

interface ThrowOptions {
  from: DOMRect
  to: DOMRect
  /** Snapshot of the item; without one a plain bag is thrown. */
  image: string | null
  color: string
  reduced: boolean
}

/**
 * Lift the item out of the scan square and lob it in an arc into the
 * truck's hopper. Lives in a fixed layer so it can cross the whole page.
 */
export function throwItem({ from, to, image, color, reduced }: ThrowOptions): Promise<void> {
  const el = document.createElement('div')
  el.className = 'thrown'
  el.setAttribute('aria-hidden', 'true')
  el.style.setProperty('--edge', color)
  if (image) {
    const img = new Image()
    img.src = image
    img.alt = ''
    el.append(img)
  } else {
    el.classList.add('thrown-bag')
  }

  const size = from.width
  Object.assign(el.style, {
    width: `${size}px`,
    height: `${size}px`,
    left: `${from.left}px`,
    top: `${from.top}px`,
  })
  document.body.append(el)

  // End: shrunk to just wider than the hopper, centred over it.
  const endSize = Math.max(18, to.width * 0.8)
  const endScale = endSize / size
  const x0 = 0
  const y0 = 0
  const x2 = to.left + to.width / 2 - (from.left + size / 2)
  // The item's centre ends half its size above the hopper mouth.
  const y2 = to.top - endSize / 2 - (from.top + size / 2)
  // Control point lifts the arc above the higher of the two ends.
  const x1 = x2 * 0.45
  const y1 = Math.min(y0, y2) - Math.max(80, Math.abs(y2) * 0.35)

  if (reduced) {
    return new Promise((resolve) => {
      gsap.to(el, {
        opacity: 0,
        duration: 0.3,
        onComplete: () => {
          el.remove()
          resolve()
        },
      })
    })
  }

  const p = { t: 0 }
  const spin = (x2 > 0 ? 1 : -1) * (200 + Math.random() * 160)
  return new Promise((resolve) => {
    gsap
      .timeline({
        onComplete: () => {
          el.remove()
          resolve()
        },
      })
      // A short lift, so it reads as picked up from the screen.
      .to(el, { scale: 0.9, duration: 0.14, ease: 'power2.out' })
      .to(p, {
        t: 1,
        duration: 0.78,
        ease: 'power1.in',
        onUpdate: () => {
          const t = p.t
          const u = 1 - t
          const x = u * u * x0 + 2 * u * t * x1 + t * t * x2
          const y = u * u * y0 + 2 * u * t * y1 + t * t * y2
          gsap.set(el, {
            x,
            y,
            scale: 0.9 + (endScale - 0.9) * t,
            rotation: spin * t,
          })
        },
      })
      // Drop through the hopper.
      .to(el, { y: `+=${endSize * 0.9}`, opacity: 0, duration: 0.16, ease: 'power1.in' })
  })
}
