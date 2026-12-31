import { useEffect, type Ref, type RefObject } from 'react'
import type { CameraState } from '../camera/useCamera'
import { CATEGORY_BY_ID, type CategoryId } from '../data/categories'
import type { Classification, ModelStatus } from '../scan/classifier'
import type { Guess } from '../scan/guesses'
import type { ScanState } from '../scan/machine'
import { useMediaQuery } from '../lib/useMediaQuery'
import { FlipIcon, LightIcon } from './icons'
import { Skunk } from './Skunk'
import { moodFor } from './skunkMood'
import { TruckKey } from './TruckKey'

interface TvMonitorProps {
  camera: CameraState
  scan: ScanState
  fps: number
  model: ModelStatus
  videoRef: RefObject<HTMLVideoElement | null>
  reticleRef: Ref<HTMLDivElement>
  onRecalibrate: () => void
  /** What the station makes of the item so far, while it is held. */
  guess: Classification | null
  /** The likeliest trucks, offered when the station is unsure. */
  suggestions: readonly Guess[]
  onPick: (id: CategoryId) => void
  showKeys: boolean
  dark: boolean
  /** A phone or tablet: one button to switch sides instead of a list of lenses. */
  touch: boolean
}

/** A guess weaker than this changes too often to be worth showing. */
const GUESS_MIN = 0.4
const percent = (p: number) => `${Math.round(p * 100)}%`

const CAMERA_PROBLEMS: Partial<Record<CameraState['status'], { title: string; body: string; retry: boolean }>> = {
  denied: {
    title: 'Camera access is blocked',
    body: 'Allow the camera for this site in the browser’s address bar or site settings, then try again. Sorting by hand still works.',
    retry: true,
  },
  'not-found': {
    title: 'No camera found',
    body: 'Connect a camera and try again. Sorting by hand still works.',
    retry: true,
  },
  busy: {
    title: 'The camera is busy',
    body: 'Another app or tab is using it. Close that, then try again.',
    retry: true,
  },
  insecure: {
    title: 'The camera needs a secure page',
    body: 'Open this site over https, or on localhost while developing.',
    retry: false,
  },
  unsupported: {
    title: 'This browser cannot open a camera',
    body: 'Use a current version of Chrome, Edge, Safari or Firefox.',
    retry: false,
  },
  error: {
    title: 'The camera did not start',
    body: 'Try again. If it keeps failing, check that the camera works in another app, then reload this page.',
    retry: true,
  },
}

function statusLine(scan: ScanState, cameraReady: boolean, modelReady: boolean, suggesting: boolean): string {
  if (scan.phase === 'correcting') return 'Tap the truck the last item belongs in'
  if (!cameraReady) return 'Waiting for the camera…'
  switch (scan.phase) {
    case 'idle':
      return 'Waiting for the camera…'
    case 'calibrating':
      return 'Reading the empty scan area. Keep it clear…'
    case 'detecting':
      return 'Hold an item inside the square'
    case 'locked':
      return 'Hold still'
    case 'classifying':
      return 'Looking at the item…'
    case 'needs-pick':
      if (suggesting) return 'Not sure. Tap the best match, or pick a truck'
      return modelReady ? 'Not sure what this is. Pick its truck' : 'Pick the truck for this item'
    case 'throwing':
      if (!scan.verdict) return 'Sorting'
      return `${scan.verdict.source === 'fix' ? 'Moving it to' : 'Into'} the ${CATEGORY_BY_ID[scan.verdict.category].name.toLowerCase()} truck`
    case 'cooldown':
      return 'Take the item away to scan the next one'
  }
}

const PHASE_LABEL: Record<ScanState['phase'], string> = {
  idle: 'Standby',
  calibrating: 'Calibrating',
  detecting: 'Watching',
  locked: 'Item found',
  classifying: 'Classifying',
  'needs-pick': 'Unsure',
  throwing: 'Sorting',
  cooldown: 'Clear the area',
  correcting: 'Fixing',
}

export function TvMonitor({
  camera,
  scan,
  fps,
  model,
  videoRef,
  reticleRef,
  onRecalibrate,
  guess,
  suggestions,
  onPick,
  showKeys,
  dark,
  touch,
}: TvMonitorProps) {
  const ready = camera.status === 'ready' && camera.stream !== null
  const problem = CAMERA_PROBLEMS[camera.status]
  // On phones the screen has no room beside the scan square, so Whiff stands in the bar below it.
  const small = useMediaQuery('(max-width: 720px)')

  useEffect(() => {
    const video = videoRef.current
    if (!video) return
    video.srcObject = camera.stream
    if (camera.stream) video.play().catch(() => {})
  }, [camera.stream, videoRef])

  const verdict = scan.verdict ? CATEGORY_BY_ID[scan.verdict.category] : null
  const reticleColor =
    (scan.phase === 'throwing' || scan.phase === 'cooldown') && verdict ? verdict.color : undefined
  const line = statusLine(scan, ready, model.state === 'ready', suggestions.length > 0)
  const skunk = (
    <Skunk
      className="tv-skunk"
      mood={moodFor(scan.phase, ready)}
      stripe={reticleColor}
      label="Whiff, the station’s skunk"
    />
  )
  const guessed = guess?.category && guess.confidence >= GUESS_MIN ? CATEGORY_BY_ID[guess.category] : null

  return (
    <section className="tv" aria-label="Scan station">
      <div className="tv-screen" data-phase={scan.phase}>
        <video
          ref={videoRef}
          className="tv-video"
          data-mirrored={camera.mirrored || undefined}
          playsInline
          muted
          aria-hidden="true"
        />

        {ready && (
          <>
            <div
              ref={reticleRef}
              className="reticle"
              style={reticleColor ? { color: reticleColor } : undefined}
              aria-hidden="true"
            >
              <span className="reticle-corner" data-c="tl" />
              <span className="reticle-corner" data-c="tr" />
              <span className="reticle-corner" data-c="bl" />
              <span className="reticle-corner" data-c="br" />
              {guessed && guess && (
                <span className="reticle-guess">
                  <span className="hud-swatch" style={{ background: guessed.color }} />
                  {guessed.name}
                  <span className="reticle-guess-pct">{percent(guess.confidence)}</span>
                </span>
              )}
              <span className="reticle-progress" style={{ transform: `scaleX(${scan.lockProgress})` }} />
            </div>

            <div className="hud hud-tl">
              <span className="hud-dot" data-phase={scan.phase} />
              {PHASE_LABEL[scan.phase]}
            </div>
            <div className="hud hud-tr">
              {model.state === 'ready' ? (
                <>
                  {model.backend === 'webgpu' ? 'GPU' : 'CPU'}
                  {model.lastMs !== null && <span className="hud-muted">{model.lastMs} ms</span>}
                </>
              ) : (
                <span className="hud-muted">{model.state === 'failed'
                    ? 'No model'
                    : model.total
                      ? `Model ${Math.floor((model.loaded / model.total) * 100)}%`
                      : 'Model loading'}</span>
              )}
              <span className="hud-muted">{fps} fps</span>
            </div>
            {verdict && scan.verdict && (
              <div className="hud hud-bl">
                <span className="hud-swatch" style={{ background: verdict.color }} />
                {verdict.name}
                <span className="hud-muted">
                  {scan.verdict.source === 'fix'
                    ? 'moved'
                    : scan.verdict.confidence === null
                      ? 'by hand'
                      : `${Math.round(scan.verdict.confidence * 100)}%${scan.verdict.assisted ? ' · your lessons' : ''}`}
                </span>
              </div>
            )}
          </>
        )}

        <div className="tv-foot">
          <p className="tv-dark" role="status">
            {ready && dark ? 'It is too dark to see well. Turn on a light' : ''}
          </p>
          {/* Phones only: there the panel with the same tip is below the trucks. */}
          {ready && scan.phase === 'cooldown' && verdict && <p className="tv-tip">{verdict.tip}</p>}
          {ready && suggestions.length > 0 && (
            <div className="suggest" role="group" aria-label="The station’s best guesses">
              {suggestions.map((g) => {
                const c = CATEGORY_BY_ID[g.category]
                return (
                  <button key={c.id} type="button" className="suggest-btn" onClick={() => onPick(c.id)}>
                    <TruckKey category={c} showKey={showKeys} />
                    {c.name}
                    <span className="suggest-pct">{percent(g.confidence)}</span>
                  </button>
                )
              })}
            </div>
          )}
          <p className="tv-status" role="status" aria-live="polite">
            {ready ? line : camera.status === 'requesting' ? 'Starting the camera…' : ''}
          </p>
        </div>

        {problem && (
          <div className="tv-problem">
            <h2>{problem.title}</h2>
            <p>{problem.body}</p>
            {problem.retry && (
              <button type="button" className="btn btn-primary" onClick={camera.retry}>
                Try again
              </button>
            )}
          </div>
        )}

        <div className="tv-scanlines" aria-hidden="true" />
        {!small && skunk}
      </div>

      <div className="tv-panel">
        <span className="tv-lamp" data-on={ready || undefined} aria-hidden="true" />
        <span className="tv-name">Scan station</span>
        {small && skunk}

        <div className="tv-controls">
          {camera.light !== null && (
            <button
              type="button"
              className="btn btn-quiet btn-icon"
              aria-label="Camera light"
              aria-pressed={camera.light}
              // The light changes how the empty square looks, so the station learns it again.
              onClick={() => camera.toggleLight().then(onRecalibrate)}
              disabled={!ready || scan.phase === 'throwing'}
            >
              <LightIcon />
            </button>
          )}
          {touch && camera.devices.length > 1 && (
            <button
              type="button"
              className="btn btn-quiet btn-icon"
              aria-label={camera.mirrored ? 'Use the back camera' : 'Use the front camera'}
              onClick={camera.flip}
              disabled={!ready || scan.phase === 'throwing'}
            >
              <FlipIcon />
            </button>
          )}
          {!touch && camera.devices.length > 1 && (
            <label className="field">
              <span className="visually-hidden">Camera</span>
              <select
                className="select"
                value={camera.deviceId ?? ''}
                onChange={(e) => camera.select(e.target.value)}
              >
                {camera.devices.map((d) => (
                  <option key={d.deviceId} value={d.deviceId}>
                    {d.label}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button
            type="button"
            className="btn btn-quiet"
            onClick={onRecalibrate}
            disabled={!ready || scan.phase === 'throwing'}
          >
            Recalibrate
          </button>
        </div>
      </div>
    </section>
  )
}
