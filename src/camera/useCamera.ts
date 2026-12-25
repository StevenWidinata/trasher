import { useCallback, useEffect, useRef, useState } from 'react'

export type CameraStatus =
  | 'requesting'
  | 'ready'
  | 'denied'
  | 'not-found'
  | 'busy'
  | 'insecure'
  | 'unsupported'
  | 'error'

export interface CameraDevice {
  deviceId: string
  label: string
}

export interface CameraState {
  stream: MediaStream | null
  status: CameraStatus
  devices: CameraDevice[]
  deviceId: string | null
  /** True for a front-facing (selfie) camera: the feed is mirrored. */
  mirrored: boolean
  /** Switch between the front and the back camera. */
  flip: () => void
  /** Whether the camera's light is on; null when it has none. */
  light: boolean | null
  /** Resolves once the light has changed. */
  toggleLight: () => Promise<void>
  select: (deviceId: string) => void
  retry: () => void
}

function statusFromError(err: unknown): CameraStatus {
  const name = err instanceof DOMException ? err.name : ''
  if (name === 'NotAllowedError' || name === 'SecurityError') return 'denied'
  if (name === 'NotFoundError' || name === 'OverconstrainedError') return 'not-found'
  if (name === 'NotReadableError' || name === 'AbortError') return 'busy'
  return 'error'
}

function isFrontFacing(track: MediaStreamTrack | undefined): boolean {
  if (!track) return false
  const facing = track.getSettings().facingMode
  if (facing) return facing === 'user'
  // Laptops report no facing mode; their built-in webcams face the person.
  return !/back|rear|environment/i.test(track.label)
}

/** The light is not in TypeScript's camera types yet. */
type Torch = { torch?: boolean }
const hasLight = (track: MediaStreamTrack | undefined) =>
  Boolean((track?.getCapabilities?.() as Torch | undefined)?.torch)

/** @param enabled the camera is not asked for until this is true. */
export function useCamera(enabled: boolean): CameraState {
  const [stream, setStream] = useState<MediaStream | null>(null)
  const [status, setStatus] = useState<CameraStatus>('requesting')
  const [devices, setDevices] = useState<CameraDevice[]>([])
  /** The side to use when no camera was picked by name, if there is one. */
  const [facing, setFacing] = useState<'environment' | 'user'>('environment')
  const [light, setLight] = useState<boolean | null>(null)
  /** The camera the person picked by name, if any. */
  const [requested, setRequested] = useState<string | null>(null)
  /** The camera actually streaming. */
  const [deviceId, setDeviceId] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const streamRef = useRef<MediaStream | null>(null)

  useEffect(() => {
    if (!enabled) return
    if (!window.isSecureContext) {
      setStatus('insecure')
      return
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setStatus('unsupported')
      return
    }

    let cancelled = false
    setStatus('requesting')
    // Phones cannot open a second camera while the first is running.
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
    setStream(null)
    setLight(null)

    const video: MediaTrackConstraints = requested
      ? { deviceId: { exact: requested } }
      : { facingMode: { ideal: facing } }

    navigator.mediaDevices
      .getUserMedia({
        audio: false,
        video: { ...video, width: { ideal: 1280 }, height: { ideal: 720 }, frameRate: { ideal: 30 } },
      })
      .then(async (s) => {
        if (cancelled) {
          s.getTracks().forEach((t) => t.stop())
          return
        }
        streamRef.current?.getTracks().forEach((t) => t.stop())
        streamRef.current = s
        setStream(s)
        setStatus('ready')

        const track = s.getVideoTracks()[0]
        track?.addEventListener('ended', () => {
          if (streamRef.current === s) {
            setStream(null)
            setStatus('busy')
          }
        })

        // Labels are only readable once permission is granted.
        const all = await navigator.mediaDevices.enumerateDevices()
        if (cancelled) return
        const cams = all
          .filter((d) => d.kind === 'videoinput')
          .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Camera ${i + 1}` }))
        setDevices(cams)
        setDeviceId(track?.getSettings().deviceId ?? requested)
        if (hasLight(track)) setLight(false)
      })
      .catch((err: unknown) => {
        if (cancelled) return
        setStream(null)
        setStatus(statusFromError(err))
      })

    return () => {
      cancelled = true
    }
    // `attempt` re-runs the request after a retry.
  }, [enabled, requested, facing, attempt])

  // Stop the camera when the page unmounts.
  useEffect(
    () => () => {
      streamRef.current?.getTracks().forEach((t) => t.stop())
      streamRef.current = null
    },
    [],
  )

  const select = useCallback((id: string) => setRequested(id), [])
  const retry = useCallback(() => setAttempt((a) => a + 1), [])

  const mirrored = isFrontFacing(stream?.getVideoTracks()[0])
  const flip = useCallback(() => {
    setRequested(null)
    setFacing(mirrored ? 'environment' : 'user')
  }, [mirrored])

  const toggleLight = useCallback(async () => {
    const track = streamRef.current?.getVideoTracks()[0]
    if (!track || light === null) return
    try {
      await track.applyConstraints({ advanced: [{ torch: !light } as MediaTrackConstraintSet] })
      setLight(!light)
    } catch {
      // The phone refused (too hot, or another app has the light): take the button away.
      setLight(null)
    }
  }, [light])

  return {
    stream,
    status,
    devices,
    deviceId,
    mirrored,
    flip,
    light,
    toggleLight,
    select,
    retry,
  }
}
