import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { useCamera } from './camera/useCamera'
import { DispatchPanel } from './components/DispatchPanel'
import { HelpIcon, SoundIcon } from './components/icons'
import { Guide } from './components/Guide'
import { HistoryDrawer } from './components/HistoryDrawer'
import { TvMonitor } from './components/TvMonitor'
import { Yard, type YardHandle } from './components/Yard'
import { CATEGORY_BY_ID, EMPTY_COUNTS, type CategoryId, type Counts } from './data/categories'
import { HistoryStore } from './history/store'
import type { ScanRecord } from './history/types'
import { LearningClassifier } from './learn/learning'
import { throwItem } from './lib/throwItem'
import { useMediaQuery } from './lib/useMediaQuery'
import { useStoredSwitch } from './lib/useStoredSwitch'
import { useShortcuts } from './lib/useShortcuts'
import { useSignals } from './lib/useSignals'
import { registerServiceWorker } from './offline/register'
import { OnnxClassifier, type Classification } from './scan/classifier'
import { topGuesses } from './scan/guesses'
import { canFix, canPick } from './scan/machine'
import { useScanner } from './scan/useScanner'

// Starts downloading the model and reading the saved history as soon as the app loads.
// On the first visit the model waits for offline support, so it is saved for next time.
const model = new OnnxClassifier(registerServiceWorker())
const history = new HistoryStore()
const classifier = new LearningClassifier(model, () => history.getSnapshot().examples)
const SESSION_LIMIT = 30
const sessionStart = Date.now()

/** A square the size of a thrown item, sitting on a truck's hopper. */
function aboveHopper(hopper: DOMRect): DOMRect {
  const size = 64
  return new DOMRect(hopper.left + hopper.width / 2 - size / 2, hopper.top - size, size, size)
}

export default function App() {
  // The guide comes before the browser's camera question, so people know what they are allowing.
  const [firstVisit, endFirstVisit] = useStoredSwitch('trasher.first-visit')
  const [guideOpen, setGuideOpen] = useState(firstVisit)
  const camera = useCamera(!firstVisit)
  const videoRef = useRef<HTMLVideoElement>(null)
  const reticleRef = useRef<HTMLDivElement>(null)
  const yardRef = useRef<YardHandle>(null)
  const cameraReady = camera.status === 'ready' && camera.stream !== null
  const scanner = useScanner(videoRef, cameraReady, camera.mirrored, classifier)
  const reduced = useMediaQuery('(prefers-reduced-motion: reduce)')
  const modelStatus = useSyncExternalStore(model.subscribe, model.getStatus)
  const saved = useSyncExternalStore(history.subscribe, history.getSnapshot)
  const [historyOpen, setHistoryOpen] = useState(false)
  const [historyOpenedAt, setHistoryOpenedAt] = useState(sessionStart)

  const { on: soundOn, toggle: toggleSound, signal } = useSignals()
  const throwing = useRef(false)
  /** The record being moved to another truck. */
  const fixing = useRef<ScanRecord | null>(null)
  const [fixFrom, setFixFrom] = useState<CategoryId | null>(null)

  const { state, getItem, sortDone, pick, startFix: openFix, cancelFix: closeFix } = scanner

  useEffect(() => {
    if (state.phase === 'needs-pick') signal('asking')
  }, [state.phase, signal])

  // This visit's sorts: the trucks' counters and the panel's list.
  const session = useMemo(() => saved.scans.filter((s) => s.at >= sessionStart), [saved.scans])
  const counts = useMemo(() => {
    const c: Counts = { ...EMPTY_COUNTS }
    for (const s of session) c[s.final]++
    return c
  }, [session])
  const last = session[0] ?? null

  // Run the throw and the truck's trip whenever the machine starts sorting.
  useEffect(() => {
    if (state.phase !== 'throwing' || !state.verdict || throwing.current) return
    throwing.current = true
    const verdict = state.verdict
    const category = CATEGORY_BY_ID[verdict.category]
    const yard = yardRef.current
    const to = yard?.hopperRect(verdict.category)
    let from: DOMRect | null | undefined
    let image: string | null
    let record: () => void

    if (verdict.source === 'fix') {
      // Out of the wrong truck, into the right one.
      const target = fixing.current
      const hopper = target && yard?.hopperRect(target.final)
      from = hopper ? aboveHopper(hopper) : null
      image = target?.thumb ?? null
      if (target) history.relabel(target.id, verdict.category)
      record = () => {
        fixing.current = null
        setFixFrom(null)
      }
    } else {
      const handSortNoItem = state.returnTo !== null
      image = handSortNoItem ? null : (getItem()?.image ?? null)
      const screen = videoRef.current?.parentElement?.getBoundingClientRect()
      from =
        reticleRef.current?.getBoundingClientRect() ??
        (screen
          ? new DOMRect(screen.left + screen.width / 2 - 56, screen.top + screen.height / 2 - 56, 112, 112)
          : null)
      // Saved once the truck is back: a classification still running when the person picked has landed by then.
      record = () => {
        const item = handSortNoItem ? null : getItem()
        const at = Date.now()
        const save = (result: Classification | null | undefined) =>
          history.add({
            at,
            final: verdict.category,
            source: verdict.source === 'model' ? 'model' : 'person',
            guess: result?.category ?? null,
            confidence: result?.category ? result.confidence : null,
            assisted: verdict.source === 'model' && Boolean(result?.assisted),
            thumb: item?.thumb ?? null,
            embedding: result?.embedding ?? null,
            embeddedBy: result?.embeddedBy,
          })
        if (item && !item.result?.embedding && model.ready) {
          // Picked before the model looked (or while it was loading): look now, so the pick can teach it.
          model.classify(item.canvas).then(save, () => save(item.result))
        } else {
          save(item?.result)
        }
      }
    }

    const flight =
      from && to ? throwItem({ from, to, image, color: category.color, reduced }) : Promise.resolve()

    flight
      .then(() => {
        signal('landed')
        return yardRef.current?.run(verdict.category)
      })
      .finally(() => {
        record()
        throwing.current = false
        sortDone()
      })
  }, [state.phase, state.verdict, state.returnTo, getItem, reduced, sortDone, signal])

  const fixable = last !== null && canFix(state.phase)

  const startFix = useCallback(() => {
    if (!last) return
    fixing.current = last
    setFixFrom(last.final)
    openFix()
  }, [last, openFix])

  const cancelFix = useCallback(() => {
    fixing.current = null
    setFixFrom(null)
    closeFix()
  }, [closeFix])

  // Escape backs out of a fix (unless it is closing the history drawer).
  useEffect(() => {
    if (state.phase !== 'correcting') return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !document.querySelector('dialog[open]')) cancelFix()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [state.phase, cancelFix])

  // A fix that ends without a pick (camera lost, then cancelled) leaves nothing behind.
  useEffect(() => {
    if (state.phase !== 'correcting' && state.phase !== 'throwing' && fixing.current) {
      fixing.current = null
      setFixFrom(null)
    }
  }, [state.phase])

  const onPick = useCallback(
    (id: CategoryId) => {
      if (state.phase === 'correcting' && id === fixing.current?.final) return cancelFix()
      pick(id)
    },
    [state.phase, pick, cancelFix],
  )

  const pickable = canPick(state.phase)
  const onTruckKey = useCallback(
    (id: CategoryId) => {
      if (pickable && id !== fixFrom) onPick(id)
    },
    [pickable, fixFrom, onPick],
  )
  const onFixKey = useCallback(() => {
    if (fixable) startFix()
  }, [fixable, startFix])
  const [shortcuts, toggleShortcuts] = useShortcuts(onTruckKey, onFixKey)
  // Touch screens have no keys to show.
  const hasKeyboard = useMediaQuery('(hover: hover) and (pointer: fine)')
  const touch = useMediaQuery('(hover: none) and (pointer: coarse)')

  const result = scanner.item?.result ?? null

  return (
    <div className="app">
      <header className="topbar">
        <h1 className="wordmark" translate="no">
          Trasher
        </h1>
        <div className="topbar-right">
          <p className="topbar-meta">
            <span className="tabular">{session.length}</span> sorted
          </p>
          <button
            type="button"
            className="icon-btn"
            aria-label="How to scan"
            title="How to scan"
            aria-haspopup="dialog"
            onClick={() => setGuideOpen(true)}
          >
            <HelpIcon />
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="Sound and vibration"
            title={soundOn ? 'Turn sound off' : 'Turn sound on'}
            aria-pressed={soundOn}
            onClick={toggleSound}
          >
            <SoundIcon on={soundOn} />
          </button>
          <button
            type="button"
            className="btn btn-quiet"
            onClick={() => {
              setHistoryOpenedAt(Date.now())
              setHistoryOpen(true)
            }}
            aria-haspopup="dialog"
          >
            History
          </button>
        </div>
      </header>

      <main className="stage">
        <TvMonitor
          camera={camera}
          scan={state}
          fps={scanner.fps}
          model={modelStatus}
          videoRef={videoRef}
          reticleRef={reticleRef}
          onRecalibrate={scanner.recalibrate}
          guess={state.phase === 'locked' ? result : null}
          suggestions={state.phase === 'needs-pick' ? topGuesses(result?.scores) : []}
          onPick={onPick}
          showKeys={shortcuts && hasKeyboard}
          dark={scanner.dark}
          touch={touch}
        />
        <DispatchPanel
          scan={state}
          last={last}
          session={session.slice(0, SESSION_LIMIT)}
          model={modelStatus}
          fixable={fixable}
          fixFrom={fixFrom}
          onPick={onPick}
          onFix={startFix}
          onCancelFix={cancelFix}
          hasKeyboard={hasKeyboard}
          shortcuts={shortcuts}
          onToggleShortcuts={toggleShortcuts}
        />
      </main>
      <Yard
        ref={yardRef}
        counts={counts}
        onPick={onPick}
        pickable={pickable}
        asking={state.phase === 'needs-pick' || state.phase === 'correcting'}
        fixFrom={fixFrom}
      />
      <Guide
        open={guideOpen}
        first={firstVisit}
        onClose={() => {
          setGuideOpen(false)
          if (firstVisit) endFirstVisit()
        }}
      />
      <HistoryDrawer
        open={historyOpen}
        openedAt={historyOpenedAt}
        onClose={() => setHistoryOpen(false)}
        history={saved}
        modelId={modelStatus.state === 'ready' ? modelStatus.id : null}
        onRelabel={(id, label) => history.relabel(id, label)}
        onDelete={(id) => history.remove(id)}
        onRestore={(removed) => history.restore(removed)}
        onClearScans={() => history.clearScans()}
        onClearLessons={() => history.clearExamples()}
        onExport={() => import('./history/csv').then((m) => m.downloadCsv(history.getSnapshot().scans))}
      />
    </div>
  )
}
