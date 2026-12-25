import type { CategoryId } from '../data/categories'

/**
 * model      the station sorted it on its own
 * person     you picked the truck (the station was unsure, or you sorted by hand)
 * corrected  the station sorted it and you moved it to another truck
 */
export type SortSource = 'model' | 'person' | 'corrected'

export interface ScanRecord {
  /** Also the time order: ids only grow. */
  id: number
  /** When it was sorted, in ms since the epoch. */
  at: number
  /** The truck it ended up in. */
  final: CategoryId
  source: SortSource
  /** The station's own best guess, if it looked at the item. */
  guess: CategoryId | null
  /** How sure it was of that guess, 0..1. */
  confidence: number | null
  /** What you taught it changed or settled the guess. */
  assisted: boolean
  /** Small JPEG of the item as a data URL; none for a hand sort with nothing in the frame. */
  thumb: string | null
  /** The model's L2-normalised image features, kept so a later fix can still teach it. */
  embedding: Float32Array | null
  /** Id of the model that made the features; missing on scans from before models had ids. */
  embeddedBy?: string
}

/** One item the station learns from: an item you sorted by hand or corrected. */
export interface Example {
  scanId: number
  label: CategoryId
  embedding: Float32Array
  embeddedBy?: string
  at: number
}

/** Whether a record should teach the station. Its own unchecked guesses never do. */
export function teaches(r: ScanRecord): r is ScanRecord & { embedding: Float32Array } {
  return r.embedding !== null && r.source !== 'model'
}
