import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useCamera } from './camera/useCamera'
import { DispatchPanel, type SortRecord } from './components/DispatchPanel'
import { TvMonitor } from './components/TvMonitor'
import { Yard, type YardHandle } from './components/Yard'
import { CATEGORY_BY_ID, EMPTY_COUNTS, type CategoryId, type Counts } from './data/categories'
import { throwItem } from './lib/throwItem'
import { useMediaQuery } from './lib/useMediaQuery'
import { OnnxClassifier } from './scan/classifier'
import { canPick } from './scan/machine'
import { useScanner } from './scan/useScanner'

// Starts downloading the model as soon as the app loads.
const classifier = new OnnxClassifier()
const LOG_LIMIT = 30

export default function App() {
  const camera = useCamera()
  const videoRef = useRef<HTMLVideoElement>(null)
  const reticleRef = useRef<HTMLDivElement>(null)
  const yardRef = useRef<YardHandle>(null)
  const cameraReady = camera.status === 'ready' && camera.stream !== null
  const scanner = useScanner(videoRef, cameraReady, camera.mirrored, classifier)
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)')
  const model = useSyncExternalStore(classifier.subscribe, classifier.getStatus)

  const [counts, setCounts] = useState<Counts>(EMPTY_COUNTS)
  const [log, setLog] = useState<SortRecord[]>([])
  const throwing = useRef(false)
  const nextId = useRef(1)

  const { state, itemImage, sortDone } = scanner

  // Run the throw and the truck's trip whenever the machine starts sorting.
  useEffect(() => {
    if (state.phase !== 'throwing' || !state.verdict || throwing.current) return
    throwing.current = true
    const verdict = state.verdict
    const category = CATEGORY_BY_ID[verdict.category]
    const image = state.returnTo === null ? itemImage : null

    const screen = videoRef.current?.parentElement?.getBoundingClientRect()
    const from =
      reticleRef.current?.getBoundingClientRect() ??
      (screen
        ? new DOMRect(screen.left + screen.width / 2 - 56, screen.top + screen.height / 2 - 56, 112, 112)
        : null)
    const to = yardRef.current?.hopperRect(verdict.category)

    const flight =
      from && to ? throwItem({ from, to, image, color: category.color, reduced }) : Promise.resolve()

    flight
      .then(() => yardRef.current?.run(verdict.category))
      .finally(() => {
        setLog((l) =>
          [
            { id: nextId.current++, category: verdict.category, confidence: verdict.confidence, image, at: new Date() },
            ...l,
          ].slice(0, LOG_LIMIT),
        )
        throwing.current = false
        sortDone()
      })
  }, [state.phase, state.verdict, state.returnTo, itemImage, reduced, sortDone])

  const onCount = useCallback((id: CategoryId) => setCounts((c) => ({ ...c, [id]: c[id] + 1 })), [])

  const total = Object.values(counts).reduce((a, b) => a + b, 0)
  const pickable = canPick(state.phase)

  return (
    <div className="app">
      <header className="topbar">
        <h1 className="wordmark" translate="no">
          Trasher
        </h1>
        <p className="topbar-meta">
          <span className="tabular">{total}</span> sorted
        </p>
      </header>

      <main className="stage">
        <TvMonitor
          camera={camera}
          scan={state}
          fps={scanner.fps}
          model={model}
          videoRef={videoRef}
          reticleRef={reticleRef}
          onRecalibrate={scanner.recalibrate}
        />
        <DispatchPanel scan={state} log={log} model={model} onPick={scanner.pick} />
      </main>
      <Yard
        ref={yardRef}
        counts={counts}
        onCount={onCount}
        onPick={scanner.pick}
        pickable={pickable}
        asking={state.phase === 'needs-pick'}
      />
    </div>
  )
}
