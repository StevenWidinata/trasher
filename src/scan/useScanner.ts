import { useCallback, useEffect, useLayoutEffect, useReducer, useRef, useState, type RefObject } from 'react'
import type { CategoryId } from '../data/categories'
import type { Classification, Classifier } from './classifier'
import { reticleInVideo } from './geometry'
import { brightness, isDark } from './light'
import { Looks } from './looks'
import { initialScanState, scanReducer, type ScanState } from './machine'
import { PresenceDetector, SAMPLE, WHOLE } from './presence'

/** Frames per second the scan area is sampled at. */
const SAMPLE_FPS = 10
/** Above this much change between frames the picture is a blur, not worth a look. */
const LOOK_MAX_MOTION = 14
/** Size of the item snapshot the model sees and the throw shows. */
const SNAPSHOT = 224
/** Size of the photo kept in the history. */
const THUMB = 96

export interface ScannedItem {
  /** Tells one item from the next. */
  seq: number
  /** The snapshot, as a JPEG data URL. */
  image: string
  /** A small copy for the history. */
  thumb: string
  /** The snapshot itself, to look at again if the station had not yet (model still loading). */
  canvas: HTMLCanvasElement
  /** What the station made of it, once it has looked. */
  result: Classification | null
}

export interface Scanner {
  state: ScanState
  /** Measured sampling rate, for the HUD. */
  fps: number
  /** The whole picture is too dark to judge an item. */
  dark: boolean
  /** The item that is being sorted; null for a hand sort with nothing in the frame. */
  item: ScannedItem | null
  /** The latest item, read at the moment it is called (the classification may land mid-throw). */
  getItem: () => ScannedItem | null
  pick: (category: CategoryId) => void
  sortDone: () => void
  recalibrate: () => void
  /** Start moving the last sort to another truck. */
  startFix: () => void
  cancelFix: () => void
}

function snapshot(canvas: HTMLCanvasElement, seq: number): ScannedItem {
  const small = document.createElement('canvas')
  small.width = THUMB
  small.height = THUMB
  small.getContext('2d')?.drawImage(canvas, 0, 0, THUMB, THUMB)
  return {
    seq,
    image: canvas.toDataURL('image/jpeg', 0.82),
    thumb: small.toDataURL('image/jpeg', 0.8),
    canvas,
    result: null,
  }
}

export function useScanner(
  videoRef: RefObject<HTMLVideoElement | null>,
  cameraReady: boolean,
  mirrored: boolean,
  classifier: Classifier,
): Scanner {
  const [state, dispatch] = useReducer(scanReducer, initialScanState)
  const [fps, setFps] = useState(0)
  const [dark, setDark] = useState(false)
  const [item, setItemState] = useState<ScannedItem | null>(null)
  const itemRef = useRef<ScannedItem | null>(null)
  const seq = useRef(0)
  const setItem = useCallback((next: ScannedItem | null) => {
    itemRef.current = next
    setItemState(next)
  }, [])

  const detector = useRef(new PresenceDetector())
  const looks = useRef(new Looks())
  const motion = useRef(0)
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

  /** Draw the scan square of the current frame, or the part of it that `zoom` covers, onto a canvas. */
  const grab = useCallback(
    (canvas: HTMLCanvasElement, size: number, zoom = WHOLE): CanvasRenderingContext2D | null => {
      const video = videoRef.current
      if (!video || video.readyState < 2 || !video.videoWidth) return null
      const box = reticleInVideo(video.clientWidth, video.clientHeight, video.videoWidth, video.videoHeight)
      const ctx = canvas.getContext('2d', { willReadFrequently: size === SAMPLE })
      if (!ctx) return null
      canvas.width = size
      canvas.height = size
      ctx.save()
      ctx.scale(1 / zoom.size, 1 / zoom.size)
      ctx.translate(-zoom.x * size, -zoom.y * size)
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
    const whole = document.createElement('canvas')
    whole.width = 32
    whole.height = 18
    let wasDark = false
    let darkFor = 0
    let coverage = 0

    /** Once a second, and on every frame while it is dark. Two in a row before warning: cameras start dark and brighten up. */
    const checkLight = () => {
      const video = videoRef.current
      const ctx = whole.getContext('2d', { willReadFrequently: true })
      if (!ctx || !video || video.readyState < 2) return
      ctx.drawImage(video, 0, 0, whole.width, whole.height)
      const now = isDark(brightness(ctx.getImageData(0, 0, whole.width, whole.height).data), wasDark)
      darkFor = now ? darkFor + 1 : 0
      const next = darkFor >= 2
      const phase = phaseRef.current
      // The light came on and nearly the whole square changed: that is the room, not an item.
      if (wasDark && !next && coverage > 0.9 && phase !== 'throwing' && phase !== 'correcting') {
        detector.current.recalibrate()
        dispatch({ type: 'RECALIBRATE' })
      }
      wasDark = next
      setDark(next)
    }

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
            motion.current = reading.motion
            coverage = reading.coverage
            // The light coming on must be noticed before it passes for an item.
            if (wasDark) checkLight()
            if (detector.current.isCalibrated) {
              dispatch({ type: 'FRAME', present: reading.present, steady: reading.steady, now: performance.now() })
            }
          }
        }
        frames++
      }
      const now = performance.now()
      if (now - windowStart >= 1000) {
        setFps(Math.round((frames * 1000) / (now - windowStart)))
        frames = 0
        windowStart = now
        checkLight()
      }
      timer = window.setTimeout(tick, 1000 / SAMPLE_FPS)
    }
    tick()
    return () => window.clearTimeout(timer)
  }, [cameraReady, grab, videoRef])

  // Look at the item again and again while it is held, and sort it as soon as the looks agree.
  useEffect(() => {
    if (state.phase !== 'locked') return
    looks.current.clear()
    // The last item's answer must not show up as a guess about this one.
    setItem(null)
    let stopped = false
    let timer = 0
    const look = async () => {
      if (classifier.ready && motion.current < LOOK_MAX_MOTION) {
        const canvas = document.createElement('canvas')
        if (grab(canvas, SNAPSHOT, detector.current.itemZoom())) {
          try {
            const result = looks.current.add(await classifier.classify(canvas))
            if (stopped) return
            if (result.category) {
              const agreeing = looks.current.agreeing(result.category)
              setItem({ ...snapshot(canvas, ++seq.current), result })
              const { category, confidence, assisted } = result
              dispatch({ type: 'LOOK', category, confidence, agreeing, assisted })
            }
          } catch {
            // The deciding look reports a failure; this one is only a head start.
          }
        }
      }
      // A short pause keeps the camera and the animations smooth.
      if (!stopped) timer = window.setTimeout(look, 40)
    }
    look()
    return () => {
      stopped = true
      window.clearTimeout(timer)
    }
  }, [state.phase, grab, classifier, setItem])

  // Held long enough without a clear answer: one last look, averaged with the earlier ones, decides.
  useEffect(() => {
    if (state.phase !== 'classifying') return
    let cancelled = false
    const canvas = document.createElement('canvas')
    if (!grab(canvas, SNAPSHOT, detector.current.itemZoom())) {
      dispatch({ type: 'CLASSIFIED', category: null, confidence: 0 })
      return
    }
    const snap = snapshot(canvas, ++seq.current)
    setItem(snap)
    classifier.classify(canvas).then(
      (last) => {
        const r = looks.current.add(last)
        // Keep the result even if the person picked a truck first: the pick then teaches the station.
        if (itemRef.current?.seq === snap.seq) setItem({ ...itemRef.current, result: r })
        if (!cancelled) {
          dispatch({ type: 'CLASSIFIED', category: r.category, confidence: r.confidence, assisted: r.assisted })
        }
      },
      () => !cancelled && dispatch({ type: 'CLASSIFIED', category: null, confidence: 0 }),
    )
    return () => {
      cancelled = true
    }
  }, [state.phase, grab, classifier, setItem])

  const pick = useCallback(
    (category: CategoryId) => {
      const phase = phaseRef.current
      if (phase === 'locked') {
        // Picked before the station looked: keep a photo, there is no classification.
        const canvas = document.createElement('canvas')
        setItem(grab(canvas, SNAPSHOT, detector.current.itemZoom()) ? snapshot(canvas, ++seq.current) : null)
      } else if (phase !== 'needs-pick' && phase !== 'classifying' && phase !== 'correcting') {
        // A hand sort with nothing locked has no item photo.
        setItem(null)
      }
      dispatch({ type: 'PICK', category })
    },
    [grab, setItem],
  )

  const sortDone = useCallback(() => dispatch({ type: 'SORT_DONE' }), [])

  const recalibrate = useCallback(() => {
    detector.current.recalibrate()
    dispatch({ type: 'RECALIBRATE' })
  }, [])

  const getItem = useCallback(() => itemRef.current, [])
  const startFix = useCallback(() => dispatch({ type: 'FIX_START' }), [])
  const cancelFix = useCallback(() => dispatch({ type: 'FIX_CANCEL' }), [])

  return { state, fps, dark, item, getItem, pick, sortDone, recalibrate, startFix, cancelFix }
}
