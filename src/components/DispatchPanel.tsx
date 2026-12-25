import { CATEGORIES, CATEGORY_BY_ID, type CategoryId } from '../data/categories'
import { describeSort } from '../history/describe'
import type { ScanRecord } from '../history/types'
import type { ModelStatus } from '../scan/classifier'
import { canPick, type ScanState } from '../scan/machine'
import { TruckKey } from './TruckKey'

interface DispatchPanelProps {
  scan: ScanState
  /** The latest sort of this visit. */
  last: ScanRecord | null
  /** This visit's sorts, newest first. */
  session: readonly ScanRecord[]
  model: ModelStatus
  /** The last sort can be moved to another truck now. */
  fixable: boolean
  /** While fixing: the truck the last item went into by mistake. */
  fixFrom: CategoryId | null
  onPick: (id: CategoryId) => void
  onFix: () => void
  onCancelFix: () => void
  /** A device with a mouse, so most likely a keyboard too. */
  hasKeyboard: boolean
  shortcuts: boolean
  onToggleShortcuts: () => void
}

const megabytes = (bytes: number) => Math.round(bytes / 1e6)
const time = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' })

export function DispatchPanel({
  scan,
  last,
  session,
  model,
  fixable,
  fixFrom,
  onPick,
  onFix,
  onCancelFix,
  hasKeyboard,
  shortcuts,
  onToggleShortcuts,
}: DispatchPanelProps) {
  // Waiting for the person to tap the right truck (not the throw that follows).
  const fixing = scan.phase === 'correcting'
  const asking = scan.phase === 'needs-pick'
  const enabled = canPick(scan.phase)
  const showKeys = shortcuts && hasKeyboard

  return (
    <aside className="panel" aria-label="Dispatch">
      <div className="readout" data-fixing={fixing || undefined}>
        <h2 className="panel-heading">{fixing ? 'Move the last item' : 'Last sort'}</h2>
        {last ? (
          <div className="readout-body">
            {last.thumb ? (
              <img src={last.thumb} alt="" width={56} height={56} className="readout-thumb" />
            ) : (
              <span className="readout-thumb readout-thumb-empty" />
            )}
            <div className="readout-text">
              <p className="readout-name">
                <span className="swatch" style={{ background: CATEGORY_BY_ID[last.final].color }} />
                {CATEGORY_BY_ID[last.final].name}
              </p>
              <p className="readout-meta">
                {fixing ? 'Tap the truck it belongs in' : describeSort(last)}
              </p>
            </div>
            {/* One button for both, so keyboard focus stays put when it switches. */}
            <button
              type="button"
              className="btn btn-quiet btn-sm readout-fix"
              onClick={fixing ? onCancelFix : onFix}
              disabled={!fixing && !fixable}
              aria-keyshortcuts={shortcuts ? (fixing ? 'Escape' : 'W') : undefined}
            >
              {fixing ? 'Cancel' : 'Wrong truck?'}
              {showKeys && (
                <kbd className="key" aria-hidden="true">
                  {fixing ? 'Esc' : 'W'}
                </kbd>
              )}
            </button>
            {!fixing && <p className="readout-tip">{CATEGORY_BY_ID[last.final].tip}</p>}
          </div>
        ) : (
          <p className="readout-empty">Nothing sorted yet</p>
        )}
      </div>

      {model.state !== 'ready' && (
        <div className="model-note">
          <p role="status">
            {model.state === 'loading'
              ? 'Loading the recognition model, a 56 MB download the first time. Until it is ready, the station asks you for each item.'
              : `The recognition model did not load: ${model.message}. The station asks you for each item until you reload the page.`}
          </p>
          {model.state === 'loading' && model.total !== null && (
            <div className="download">
              <div
                className="download-track"
                role="progressbar"
                aria-label="Model download"
                aria-valuenow={Math.floor((model.loaded / model.total) * 100)}
              >
                <span style={{ transform: `scaleX(${model.loaded / model.total})` }} />
              </div>
              <span className="download-figures">
                {model.loaded < model.total ? `${megabytes(model.loaded)} of ${megabytes(model.total)} MB` : 'Starting it up'}
              </span>
            </div>
          )}
        </div>
      )}

      <div className="picker" data-asking={asking || fixing || undefined}>
        <div className="picker-head">
          <h2 className="panel-heading" id="picker-heading">
            {fixing ? 'Pick the right truck' : asking ? 'Pick the truck for this item' : 'Sort by hand'}
          </h2>
          {hasKeyboard && (
            <button type="button" className="picker-keys" aria-pressed={shortcuts} onClick={onToggleShortcuts}>
              Shortcuts <span aria-hidden="true">{shortcuts ? 'on' : 'off'}</span>
            </button>
          )}
        </div>
        <ul className="picker-list" aria-labelledby="picker-heading">
          {CATEGORIES.map((c, i) => (
            <li key={c.id}>
              <button
                type="button"
                className="picker-row"
                onClick={() => onPick(c.id)}
                disabled={!enabled || fixFrom === c.id}
                aria-keyshortcuts={shortcuts ? String(i + 1) : undefined}
              >
                <TruckKey category={c} showKey={showKeys} />
                <span className="picker-name">{c.name}</span>
                <span className="picker-examples">{c.examples}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>

      <div className="session">
        <h2 className="panel-heading">This session</h2>
        {session.length === 0 ? (
          <p className="session-empty">Sorted items show up here with their photo.</p>
        ) : (
          <ol className="session-list">
            {session.map((r) => {
              const c = CATEGORY_BY_ID[r.final]
              const at = new Date(r.at)
              return (
                <li key={r.id} className="session-row">
                  {r.thumb ? (
                    <img src={r.thumb} alt="" width={36} height={36} className="session-thumb" />
                  ) : (
                    <span className="session-thumb session-thumb-empty" />
                  )}
                  <span className="session-name">
                    <span className="swatch swatch-sm" style={{ background: c.color }} />
                    {c.name}
                    {r.source === 'corrected' && <span className="session-tag">moved</span>}
                  </span>
                  <time className="session-time" dateTime={at.toISOString()}>
                    {time.format(at)}
                  </time>
                </li>
              )
            })}
          </ol>
        )}
      </div>
    </aside>
  )
}
