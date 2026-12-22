import { CATEGORY_BY_ID } from '../data/categories'
import type { ScanRecord } from './types'

/** One short line on how an item got into its truck. */
export function describeSort(r: ScanRecord): string {
  if (r.source === 'corrected') return r.guess ? `Moved from ${CATEGORY_BY_ID[r.guess].name}` : 'Moved by you'
  if (r.source === 'person') {
    return r.guess && r.guess !== r.final ? `By hand, the station said ${CATEGORY_BY_ID[r.guess].name}` : 'Sorted by hand'
  }
  const pct = r.confidence === null ? 'Automatic' : `${Math.round(r.confidence * 100)}% sure`
  return r.assisted ? `${pct}, using what you taught it` : pct
}
