import { CATEGORIES, CATEGORY_BY_ID, type CategoryId } from '../data/categories'
import type { ModelStatus } from '../scan/classifier'
import { canPick, type ScanState } from '../scan/machine'

export interface SortRecord {
  id: number
  category: CategoryId
  confidence: number | null
  image: string | null
  at: Date
}

interface DispatchPanelProps {
  scan: ScanState
  log: SortRecord[]
  model: ModelStatus
  onPick: (id: CategoryId) => void
}

const time = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' })

export function DispatchPanel({ scan, log, model, onPick }: DispatchPanelProps) {
  const asking = scan.phase === 'needs-pick'
  const enabled = canPick(scan.phase)
  const last = log[0]

  return (
    <aside className="panel" aria-label="Dispatch">
      <div className="readout">
        <h2 className="panel-heading">Last sort</h2>
        {last ? (
          <>
            <p className="readout-name">
              <span className="swatch" style={{ background: CATEGORY_BY_ID[last.category].color }} />
              {CATEGORY_BY_ID[last.category].name}
            </p>
            <p className="readout-meta">
              {last.confidence === null ? 'Sorted by hand' : `${Math.round(last.confidence * 100)}% sure`}
            </p>
          </>
        ) : (
          <p className="readout-empty">Nothing sorted yet</p>
        )}
      </div>

      {model.state !== 'ready' && (
        <p className="model-note" role="status">
          {model.state === 'loading'
            ? 'Loading the recognition model, a 30 MB download the first time. Until it is ready, the station asks you for each item.'
            : `The recognition model did not load: ${model.message}. The station asks you for each item until you reload the page.`}
        </p>
      )}

      <div className="picker" data-asking={asking || undefined}>
        <h2 className="panel-heading" id="picker-heading">
          {asking ? 'Pick the truck for this item' : 'Sort by hand'}
        </h2>
        <ul className="picker-list" aria-labelledby="picker-heading">
          {CATEGORIES.map((c) => (
            <li key={c.id}>
              <button
                type="button"
                className="picker-row"
                onClick={() => onPick(c.id)}
                disabled={!enabled}
              >
                <span className="swatch" style={{ background: c.color }} />
                <span className="picker-name">{c.name}</span>
                <span className="picker-examples">{c.examples}</span>
              </button>
            </li>
          ))}
        </ul>
      </div>

      <div className="session">
        <h2 className="panel-heading">This session</h2>
        {log.length === 0 ? (
          <p className="session-empty">Sorted items show up here with their photo.</p>
        ) : (
          <ol className="session-list">
            {log.map((r) => {
              const c = CATEGORY_BY_ID[r.category]
              return (
                <li key={r.id} className="session-row">
                  {r.image ? (
                    <img src={r.image} alt="" width={36} height={36} className="session-thumb" />
                  ) : (
                    <span className="session-thumb session-thumb-empty" />
                  )}
                  <span className="session-name">
                    <span className="swatch swatch-sm" style={{ background: c.color }} />
                    {c.name}
                  </span>
                  <time className="session-time" dateTime={r.at.toISOString()}>
                    {time.format(r.at)}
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
