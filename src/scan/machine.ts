import type { CategoryId } from '../data/categories'

/**
 * The scan station's state machine. Pure: no timers, no DOM. The scanner
 * hook feeds it frame readings and the UI feeds it user actions.
 *
 * idle        no camera feed
 * calibrating learning what the empty scan area looks like
 * detecting   watching the scan area for an item
 * locked      an item is in the frame; waiting for it to hold still
 * classifying the model is looking at the item
 * needs-pick  the model is unsure (or absent): the person picks the truck
 * throwing    the item is flying to its truck and the truck is on its run
 * cooldown    waiting for the item to leave the frame before the next scan
 * correcting  the last sort went to the wrong truck: the person picks the right one
 */
export type ScanPhase =
  | 'idle'
  | 'calibrating'
  | 'detecting'
  | 'locked'
  | 'classifying'
  | 'needs-pick'
  | 'throwing'
  | 'cooldown'
  | 'correcting'

export interface Verdict {
  category: CategoryId
  confidence: number | null
  /**
   * 'model' when classified automatically, 'person' when picked by hand,
   * 'fix' when the last sort is moved to the right truck.
   */
  source: 'model' | 'person' | 'fix'
  /** True when what you taught the station changed or settled its answer. */
  assisted?: boolean
}

export interface ScanState {
  phase: ScanPhase
  /** When the item first held still, in ms; drives the lock progress. */
  steadySince: number | null
  /** 0..1 progress towards a lock. */
  lockProgress: number
  verdict: Verdict | null
  /**
   * The phase to go back to after this throw or fix, when it is not the usual
   * cooldown: a hand sort with no item in the frame, or a fix of the last sort.
   */
  returnTo: ScanPhase | null
}

export type ScanEvent =
  | { type: 'CAMERA_READY' }
  | { type: 'CAMERA_LOST' }
  | { type: 'CALIBRATED' }
  | { type: 'RECALIBRATE' }
  | { type: 'FRAME'; present: boolean; steady: boolean; now: number }
  | { type: 'CLASSIFIED'; category: CategoryId | null; confidence: number; assisted?: boolean }
  | { type: 'PICK'; category: CategoryId }
  | { type: 'SORT_DONE' }
  | { type: 'FIX_START' }
  | { type: 'FIX_CANCEL' }

/** How long an item must hold still before it is classified. */
export const LOCK_MS = 700
/** Below this, the station asks the person instead of guessing. */
export const CONFIDENCE_FLOOR = 0.6

export const initialScanState: ScanState = {
  phase: 'idle',
  steadySince: null,
  lockProgress: 0,
  verdict: null,
  returnTo: null,
}

const reset = (phase: ScanPhase): ScanState => ({ ...initialScanState, phase })

export function scanReducer(state: ScanState, event: ScanEvent): ScanState {
  switch (event.type) {
    case 'CAMERA_READY':
      return state.phase === 'idle' ? reset('calibrating') : state

    case 'CAMERA_LOST':
      // A throw in flight still finishes and a fix stays open; everything else stops.
      if (state.phase === 'throwing' || state.phase === 'correcting') return { ...state, returnTo: 'idle' }
      return reset('idle')

    case 'RECALIBRATE':
      return state.phase === 'throwing' || state.phase === 'idle' || state.phase === 'correcting'
        ? state
        : reset('calibrating')

    case 'CALIBRATED':
      return state.phase === 'calibrating' ? reset('detecting') : state

    case 'FRAME': {
      const { present, steady, now } = event
      if (state.phase === 'detecting') {
        if (!present) return state
        return { ...state, phase: 'locked', steadySince: steady ? now : null, lockProgress: 0 }
      }
      if (state.phase === 'locked') {
        if (!present) return reset('detecting')
        if (!steady) return { ...state, steadySince: null, lockProgress: 0 }
        const since = state.steadySince ?? now
        const progress = Math.min(1, (now - since) / LOCK_MS)
        if (progress >= 1) return { ...state, phase: 'classifying', steadySince: since, lockProgress: 1 }
        return { ...state, steadySince: since, lockProgress: progress }
      }
      if (state.phase === 'needs-pick' && !present) {
        // The person took the item away without picking: start over.
        return reset('detecting')
      }
      if (state.phase === 'cooldown' && !present) return reset('detecting')
      return state
    }

    case 'CLASSIFIED': {
      if (state.phase !== 'classifying') return state
      if (event.category && event.confidence >= CONFIDENCE_FLOOR) {
        const verdict: Verdict = { category: event.category, confidence: event.confidence, source: 'model' }
        if (event.assisted) verdict.assisted = true
        return { ...state, phase: 'throwing', verdict }
      }
      return { ...state, phase: 'needs-pick', verdict: null }
    }

    case 'PICK': {
      if (state.phase === 'correcting') {
        return { ...state, phase: 'throwing', verdict: { category: event.category, confidence: null, source: 'fix' } }
      }
      const verdict: Verdict = { category: event.category, confidence: null, source: 'person' }
      if (state.phase === 'needs-pick' || state.phase === 'locked' || state.phase === 'classifying') {
        return { ...state, phase: 'throwing', verdict, returnTo: null }
      }
      // A sort by hand with nothing in the frame (no camera, or demo use).
      if (state.phase === 'idle' || state.phase === 'detecting' || state.phase === 'calibrating') {
        return { ...reset('throwing'), verdict, returnTo: state.phase }
      }
      return state
    }

    case 'SORT_DONE': {
      if (state.phase !== 'throwing') return state
      // A real item has to leave the frame first; a hand sort goes straight back.
      if (state.returnTo) return reset(state.returnTo)
      return { ...reset('cooldown'), verdict: state.verdict }
    }

    case 'FIX_START':
      return canFix(state.phase) ? { ...reset('correcting'), returnTo: state.phase } : state

    case 'FIX_CANCEL':
      return state.phase === 'correcting' ? reset(state.returnTo ?? 'detecting') : state
  }
}

/** Sorting is possible by hand only when no throw is under way. */
export function canPick(phase: ScanPhase): boolean {
  return phase !== 'throwing' && phase !== 'cooldown'
}

/** The last sort can be fixed once its throw is over and no other item is waiting. */
export function canFix(phase: ScanPhase): boolean {
  return phase === 'cooldown' || phase === 'detecting' || phase === 'calibrating' || phase === 'idle'
}
