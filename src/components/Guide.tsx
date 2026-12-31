import { useEffect, useId, useRef } from 'react'
import { CATEGORY_BY_ID } from '../data/categories'
import { Skunk } from './Skunk'
import { Truck } from './Truck'

const GLASS = CATEGORY_BY_ID.glass

/** The scan square, empty or with a jar in it. */
function Square({ item = false }: { item?: boolean }) {
  return (
    <svg viewBox="0 0 96 72" aria-hidden="true" className="guide-square">
      <path
        d="M20 18v-6a4 4 0 0 1 4-4h6M66 8h6a4 4 0 0 1 4 4v6M76 54v6a4 4 0 0 1-4 4h-6M30 64h-6a4 4 0 0 1-4-4v-6"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
      />
      {item && (
        <>
          <rect x="38" y="16" width="20" height="7" rx="2" fill="#6f7277" />
          <path d="M40 25h16v2c4 1 6 4 6 8v17a4 4 0 0 1-4 4H38a4 4 0 0 1-4-4V35c0-4 2-7 6-8Z" fill={GLASS.color} />
          <rect x="38" y="37" width="20" height="11" rx="1.5" fill="#ededed" opacity="0.85" />
        </>
      )}
    </svg>
  )
}

interface GuideProps {
  open: boolean
  /** The first visit: closing it asks for the camera. */
  first: boolean
  onClose: () => void
}

export function Guide({ open, first, onClose }: GuideProps) {
  const dialog = useRef<HTMLDialogElement>(null)
  const titleId = useId()

  useEffect(() => {
    const d = dialog.current
    if (!d) return
    if (open && !d.open) d.showModal()
    if (!open && d.open) d.close()
  }, [open])

  return (
    <dialog ref={dialog} className="guide" aria-labelledby={titleId} onClose={onClose}>
      <div className="guide-head">
        <div>
          <h2 id={titleId} className="guide-title">
            Three steps to a sorted item
          </h2>
          <p>Whiff keeps an eye on the scan square. Its tail stripe turns the colour of the truck your item went to.</p>
        </div>
        <Skunk mood="wave" stripe={GLASS.color} />
      </div>
      <ol className="guide-steps">
        <li>
          <Square />
          <div>
            <h3>Keep the square empty</h3>
            <p>The station takes a second to learn what your background looks like.</p>
          </div>
        </li>
        <li>
          <Square item />
          <div>
            <h3>Hold one item inside it</h3>
            <p>When the station is sure, the item flies to its truck. When it is not, tap one of its guesses.</p>
          </div>
        </li>
        <li>
          <div className="guide-truck">
            <Truck category={GLASS} paint={4} />
          </div>
          <div>
            <h3>Move it if the truck is wrong</h3>
            <p>Press “Wrong truck?” and pick the right one. The station learns from it.</p>
          </div>
        </li>
      </ol>
      <div className="guide-foot">
        <p>{first ? 'Your browser will ask to use the camera. ' : ''}The picture never leaves this device.</p>
        <button type="button" className="btn btn-primary" onClick={() => dialog.current?.close()}>
          {first ? 'Start the camera' : 'Got it'}
        </button>
      </div>
    </dialog>
  )
}
