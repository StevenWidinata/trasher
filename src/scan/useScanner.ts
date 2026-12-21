import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState, type RefObject } from 'react'
import type { CategoryId } from '../data/categories'
import type { Classifier } from './classifier'
import { reticleInVideo } from './geometry'
import { initialScanState, scanReducer, type ScanState } from './machine'
import { PresenceDetector, SAMPLE } from './presence'

/** Frames per second the scan area is sampled at. */
const SAMPLE_FPS = 10
/** Size of the item snapshot used for the throw and the history. */
const SNAPSHOT = 224

export interface Scanner {
  state: ScanState
  /** Measured sampling rate, for the HUD. */
  fps: number
  /** Snapshot of the item that is being sorted, as a data URL. */
  itemImage: string | null
  pick: (category: CategoryId) => void
  sortDone: () => void
  recalibrate: () => void
}

export function useScanner(
  videoRef: RefObject<HTMLVideoElement | null>,
  cameraReady: boolean,
  mirrored: boolean,
  classifier: Classifier,
): Scanner {
  const [state, dispatch] = useReducer(scanReducer, initialScanState)
  const [fps, setFps] = useState(0)
  const [itemImage, setItemImage] = useState<string | null>(null)

  const detector = useRef(new PresenceDetector())
  const phaseRef = useRef(state.phase)
  const mirroredRef = useRef(mirrored)
  useLayoutEffect(() => {
    phaseRef.current = state.phase
    mirroredRef.current = mirrored
  }, [state.phase, mirrored])

  // Keep the machine in step with the camera.
  useEffect(() => {
    if (cameraReady && state.phase === 'idle') {
      detector.current.recalibrate()
      dispatch({ type: 'CAMERA_READY' })
    } else if (!cameraReady && state.phase !== 'idle' && state.phase !== 'throwing') {
      dispatch({ type: 'CAMERA_LOST' })
    }
  }, [cameraReady, state.phase])

  /** Draw the scan square of the current frame onto a canvas. */
  const grab = useCallback(
    (canvas: HTMLCanvasElement, size: number): CanvasRenderingContext2D | null => {
      const video = videoRef.current
      if (!video || video.readyState < 2 || !video.videoWidth) return null
      const box = reticleInVideo(video.clientWidth, video.clientHeight, video.videoWidth, video.videoHeight)
      const ctx = canvas.getContext('2d', { willReadFrequently: size === SAMPLE })
      if (!ctx) return null
      canvas.width = size
      canvas.height = size
      ctx.save()
      if (mirroredRef.current) {
        ctx.translate(size, 0)
        ctx.scale(-1, 1)
      }
      ctx.drawImage(video, box.x, box.y, box.size, box.size, 0, 0, size, size)
      ctx.restore()
      return ctx
    },
    [videoRef],
  )

  // Sampling loop: runs while the camera is live.
  useEffect(() => {
    if (!cameraReady) return
    const canvas = document.createElement('canvas')
    let timer = 0
    let frames = 0
    let windowStart = performance.now()

    const tick = () => {
      const ctx = grab(canvas, SAMPLE)
      if (ctx) {
        const luma = PresenceDetector.toLuma(ctx.getImageData(0, 0, SAMPLE, SAMPLE).data)
        const phase = phaseRef.current
        if (phase === 'calibrating') {
          if (detector.current.isCalibrated) dispatch({ type: 'CALIBRATED' })
          else detector.current.push(luma)
        } else if (phase !== 'idle') {
          const reading = detector.current.push(luma)
          if (reading) {
            dispatch({ type: 'FRAME', present: reading.present, steady: reading.steady, now: performance.now() })
          }
        }
        frames++
      }
      const now = performance.now()
      if (now - windowStart >= 1000) {
        setFps(Math.round((frames * 1000) / (now - windowStart)))
        frames = 0
        windowStart = now
      }
      timer = window.setTimeout(tick, 1000 / SAMPLE_FPS)
    }
    tick()
    return () => window.clearTimeout(timer)
  }, [cameraReady, grab])

  // Classify once an item has held still.
  useEffect(() => {
    if (state.phase !== 'classifying') return
    let cancelled = false
    const canvas = document.createElement('canvas')
    if (!grab(canvas, SNAPSHOT)) {
      dispatch({ type: 'CLASSIFIED', category: null, confidence: 0 })
      return
    }
    setItemImage(canvas.toDataURL('image/jpeg', 0.82))
    classifier.classify(canvas).then(
      (r) => !cancelled && dispatch({ type: 'CLASSIFIED', category: r.category, confidence: r.confidence }),
      () => !cancelled && dispatch({ type: 'CLASSIFIED', category: null, confidence: 0 }),
    )
    return () => {
      cancelled = true
    }
  }, [state.phase, grab, classifier])

  const pick = useCallback(
    (category: CategoryId) => {
      // A hand sort with nothing locked has no item photo.
      const phase = phaseRef.current
      if (phase !== 'needs-pick' && phase !== 'locked' && phase !== 'classifying') setItemImage(null)
      if (phase === 'locked') {
        const canvas = document.createElement('canvas')
        if (grab(canvas, SNAPSHOT)) setItemImage(canvas.toDataURL('image/jpeg', 0.82))
      }
      dispatch({ type: 'PICK', category })
    },
    [grab],
  )

  const sortDone = useCallback(() => dispatch({ type: 'SORT_DONE' }), [])

  const recalibrate = useCallback(() => {
    detector.current.recalibrate()
    dispatch({ type: 'RECALIBRATE' })
  }, [])

  return { state, fps, itemImage, pick, sortDone, recalibrate }
}
