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

export function useCamera(): CameraState {
  const [stream, setStream] = useState<MediaStream | null>(null)
  const [status, setStatus] = useState<CameraStatus>('requesting')
  const [devices, setDevices] = useState<CameraDevice[]>([])
  /** The camera the person asked for; null means "back camera if there is one". */
  const [requested, setRequested] = useState<string | null>(null)
  /** The camera actually streaming. */
  const [deviceId, setDeviceId] = useState<string | null>(null)
  const [attempt, setAttempt] = useState(0)
  const streamRef = useRef<MediaStream | null>(null)

  useEffect(() => {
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

    const video: MediaTrackConstraints = requested
      ? { deviceId: { exact: requested } }
      : { facingMode: { ideal: 'environment' } }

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
  }, [requested, attempt])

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

  return {
    stream,
    status,
    devices,
    deviceId,
    mirrored: isFrontFacing(stream?.getVideoTracks()[0]),
    select,
    retry,
  }
}
