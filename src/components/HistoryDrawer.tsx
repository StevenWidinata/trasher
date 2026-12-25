import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { CATEGORIES, CATEGORY_BY_ID, EMPTY_COUNTS, type CategoryId, type Counts } from '../data/categories'
import { describeSort } from '../history/describe'
import type { HistorySnapshot, RemovedScan } from '../history/store'
import type { ScanRecord, SortSource } from '../history/types'
import { CloseIcon, TrashIcon } from './icons'

interface HistoryDrawerProps {
  open: boolean
  /** When it was opened, in ms: the day labels ("Today", "Yesterday") count from it. */
  openedAt: number
  onClose: () => void
  history: HistorySnapshot
  /** The model in use, once loaded; lessons taught to another one do not count. */
  modelId: string | null
  onRelabel: (id: number, label: CategoryId) => void
  onDelete: (id: number) => RemovedScan | null
  onRestore: (removed: RemovedScan) => void
  onClearScans: () => void
  onClearLessons: () => void
  onExport: () => void
}

type SourceFilter = 'all' | SortSource
const SOURCES: { id: SourceFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'model', label: 'Automatic' },
  { id: 'person', label: 'By hand' },
  { id: 'corrected', label: 'Moved' },
]
const PAGE = 60

const clock = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit' })
const dayFmt = new Intl.DateTimeFormat(undefined, { weekday: 'short', day: 'numeric', month: 'short' })
const yearFmt = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' })

function dayLabel(at: number, now: Date): string {
  const d = new Date(at)
  const start = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()
  if (at >= start) return 'Today'
  if (at >= start - 86_400_000) return 'Yesterday'
  return d.getFullYear() === now.getFullYear() ? dayFmt.format(d) : yearFmt.format(d)
}

/** A destructive action that asks once, in place, instead of a browser dialog. */
function ConfirmAction({
  label,
  question,
  confirm,
  onConfirm,
  disabled,
}: {
  label: string
  question: string
  confirm: string
  onConfirm: () => void
  disabled?: boolean
}) {
  const [armed, setArmed] = useState(false)
  const yes = useRef<HTMLButtonElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const wasArmed = useRef(false)
  useEffect(() => {
    // Focus follows the question in, and goes back to the button after it.
    if (armed) yes.current?.focus()
    else if (wasArmed.current) trigger.current?.focus()
    wasArmed.current = armed
  }, [armed])

  if (!armed) {
    return (
      // aria-disabled, not disabled: after the action empties the list, focus can still come back here.
      <button
        ref={trigger}
        type="button"
        className="btn btn-quiet btn-sm"
        onClick={() => !disabled && setArmed(true)}
        aria-disabled={disabled || undefined}
      >
        {label}
      </button>
    )
  }
  return (
    <div className="confirm" role="group" aria-label={question}>
      <p className="confirm-q">{question}</p>
      <button
        ref={yes}
        type="button"
        className="btn btn-danger btn-sm"
        onClick={() => {
          onConfirm()
          setArmed(false)
        }}
      >
        {confirm}
      </button>
      <button type="button" className="btn btn-quiet btn-sm" onClick={() => setArmed(false)}>
        Keep
      </button>
    </div>
  )
}

export function HistoryDrawer({
  open,
  openedAt,
  onClose,
  history,
  modelId,
  onRelabel,
  onDelete,
  onRestore,
  onClearScans,
  onClearLessons,
  onExport,
}: HistoryDrawerProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()
  const [truck, setTruck] = useState<CategoryId | null>(null)
  const [source, setSource] = useState<SourceFilter>('all')
  const [shown, setShown] = useState(PAGE)
  /** The last deleted scan, until the drawer closes. */
  const [removed, setRemoved] = useState<RemovedScan | null>(null)
  const undo = useRef<HTMLButtonElement>(null)
  const scansHeading = useRef<HTMLHeadingElement>(null)

  // The button that was pressed is gone with its row, so focus moves to the way back.
  useEffect(() => {
    if (removed) undo.current?.focus()
  }, [removed])

  useEffect(() => {
    const d = dialog.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])

  const { scans, examples, status } = history
  const inUse = modelId === null ? examples.length : examples.filter((e) => e.embeddedBy === modelId).length

  const totals = useMemo(() => {
    const c: Counts = { ...EMPTY_COUNTS }
    let auto = 0
    let moved = 0
    for (const s of scans) {
      c[s.final]++
      if (s.source !== 'person') auto++
      if (s.source === 'corrected') moved++
    }
    return { byTruck: c, auto, moved, max: Math.max(1, ...Object.values(c)) }
  }, [scans])

  const filtered = useMemo(
    () => scans.filter((s) => (truck === null || s.final === truck) && (source === 'all' || s.source === source)),
    [scans, truck, source],
  )
  const visible = filtered.slice(0, shown)
  const filtering = truck !== null || source !== 'all'
  const now = new Date(openedAt)

  const pickTruck = (id: CategoryId | null) => {
    setTruck((t) => (t === id ? null : id))
    setShown(PAGE)
  }

  return (
    <dialog
      ref={dialog}
      className="drawer"
      aria-labelledby={titleId}
      onClose={() => {
        setRemoved(null)
        onClose()
      }}
      onClick={(e) => {
        // A click on the backdrop lands on the dialog element itself.
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="drawer-inner">
        <header className="drawer-head">
          <div>
            <h2 id={titleId} className="drawer-title">
              History
            </h2>
            <p className="drawer-sub">
              {status === 'loading'
                ? 'Reading what is saved on this device…'
                : status === 'memory'
                  ? 'This browser is not saving it, so it is gone when the tab closes'
                  : scans.length === 0
                    ? 'Nothing saved on this device yet'
                    : `${scans.length.toLocaleString()} ${scans.length === 1 ? 'scan' : 'scans'}, kept on this device only`}
            </p>
          </div>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close history">
            <CloseIcon />
          </button>
        </header>

        <div className="drawer-body">
          <section aria-labelledby={`${titleId}-trucks`}>
            <h3 className="panel-heading" id={`${titleId}-trucks`}>
              By truck
            </h3>
            <ul className="totals">
              {CATEGORIES.map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    className="total-row"
                    aria-pressed={truck === c.id}
                    onClick={() => pickTruck(c.id)}
                  >
                    <span className="swatch" style={{ background: c.color }} />
                    <span className="total-name">{c.name}</span>
                    <span className="total-track" aria-hidden="true">
                      <span
                        className="total-bar"
                        style={{ background: c.color, transform: `scaleX(${totals.byTruck[c.id] / totals.max})` }}
                      />
                    </span>
                    <span className="total-count">{totals.byTruck[c.id]}</span>
                  </button>
                </li>
              ))}
            </ul>
          </section>

          <section className="learning" aria-labelledby={`${titleId}-learn`}>
            <h3 className="panel-heading" id={`${titleId}-learn`}>
              Learning
            </h3>
            <p className="learning-text">
              {totals.auto === 0
                ? 'The station has not sorted anything on its own yet.'
                : `The station sorted ${totals.auto} ${totals.auto === 1 ? 'item' : 'items'} on its own and you moved ${totals.moved} of them.`}{' '}
              {examples.length === 0
                ? 'Items you sort by hand or move to another truck teach it, on this device only.'
                : inUse === 0
                  ? 'What you taught it was for an earlier model, so it starts learning afresh from the next item you sort by hand or move.'
                  : `It now learns from ${inUse} ${inUse === 1 ? 'item' : 'items'} you sorted by hand or moved: when a new item looks like one of them, it leans towards your choice.`}
            </p>
            <ConfirmAction
              label="Forget what it learned"
              question={`Forget all ${examples.length} lessons? The history stays.`}
              confirm="Forget"
              onConfirm={onClearLessons}
              disabled={examples.length === 0}
            />
          </section>

          <section aria-labelledby={`${titleId}-scans`}>
            <div className="scans-head">
              <h3 className="panel-heading" id={`${titleId}-scans`} ref={scansHeading} tabIndex={-1}>
                {filtering ? `${filtered.length} of ${scans.length} scans` : 'Scans'}
              </h3>
              <div className="segmented" role="group" aria-label="How it was sorted">
                {SOURCES.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    aria-pressed={source === s.id}
                    onClick={() => {
                      setSource(s.id)
                      setShown(PAGE)
                    }}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
            </div>

            {scans.length === 0 ? (
              <p className="drawer-empty">
                {status === 'loading' ? 'Loading…' : 'No scans yet. Each item you sort shows up here with its photo and its truck.'}
              </p>
            ) : filtered.length === 0 ? (
              <div className="drawer-empty">
                <p>No scans match these filters.</p>
                <button
                  type="button"
                  className="btn btn-quiet btn-sm"
                  onClick={() => {
                    setTruck(null)
                    setSource('all')
                  }}
                >
                  Show all scans
                </button>
              </div>
            ) : (
              <ol className="scans">
                {visible.map((r, i) => {
                  const day = dayLabel(r.at, now)
                  const newDay = i === 0 || dayLabel(visible[i - 1].at, now) !== day
                  return <ScanRow key={r.id} record={r} day={day} showDay={newDay} onRelabel={onRelabel} onDelete={(id) => setRemoved(onDelete(id))} />
                })}
              </ol>
            )}
            {filtered.length > shown && (
              <button type="button" className="btn btn-quiet btn-sm scans-more" onClick={() => setShown((n) => n + PAGE)}>
                Show {Math.min(PAGE, filtered.length - shown)} more
              </button>
            )}
          </section>
        </div>

        <div className="undo" role="status">
          {removed && (
            <>
              <p>
                {CATEGORY_BY_ID[removed.record.final].name} scan deleted{removed.example ? ', with what it taught the station' : ''}
              </p>
              <button
                ref={undo}
                type="button"
                className="btn btn-quiet btn-sm"
                onClick={() => {
                  onRestore(removed)
                  setRemoved(null)
                  scansHeading.current?.focus()
                }}
              >
                Undo
              </button>
            </>
          )}
        </div>

        <footer className="drawer-foot">
          <button type="button" className="btn btn-quiet btn-sm" onClick={onExport} disabled={scans.length === 0}>
            Export CSV
          </button>
          <ConfirmAction
            label="Clear history"
            question={`Delete all ${scans.length} scans and their photos? What it learned stays.`}
            confirm="Delete"
            onConfirm={() => {
              setRemoved(null)
              onClearScans()
            }}
            disabled={scans.length === 0}
          />
        </footer>
      </div>
    </dialog>
  )
}

function ScanRow({
  record: r,
  day,
  showDay,
  onRelabel,
  onDelete,
}: {
  record: ScanRecord
  day: string
  showDay: boolean
  onRelabel: (id: number, label: CategoryId) => void
  onDelete: (id: number) => void
}) {
  const selectId = useId()
  const at = new Date(r.at)
  return (
    <>
      {showDay && (
        <li className="scans-day" aria-hidden="true">
          {day}
        </li>
      )}
      <li className="scan-row">
        {r.thumb ? (
          <img src={r.thumb} alt="" width={48} height={48} className="scan-thumb" loading="lazy" decoding="async" />
        ) : (
          <span className="scan-thumb scan-thumb-empty" />
        )}
        <div className="scan-main">
          <div className="scan-truck">
            <span className="swatch swatch-sm" style={{ background: CATEGORY_BY_ID[r.final].color }} />
            <label htmlFor={selectId} className="visually-hidden">
              Truck for the item sorted {day.toLowerCase()} at {clock.format(at)}
            </label>
            <select
              id={selectId}
              className="truck-select"
              value={r.final}
              onChange={(e) => onRelabel(r.id, e.target.value as CategoryId)}
            >
              {CATEGORIES.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>
          </div>
          <p className="scan-meta">{describeSort(r)}</p>
        </div>
        <time className="scan-time" dateTime={at.toISOString()}>
          {clock.format(at)}
        </time>
        <button
          type="button"
          className="icon-btn scan-delete"
          onClick={() => onDelete(r.id)}
          aria-label={`Delete the scan from ${day.toLowerCase()} at ${clock.format(at)}`}
        >
          <TrashIcon />
        </button>
      </li>
    </>
  )
}
