import { CATEGORY_BY_ID } from '../data/categories'
import type { ScanRecord, SortSource } from './types'

const SOURCE: Record<SortSource, string> = {
  model: 'automatic',
  person: 'by hand',
  corrected: 'corrected',
}

const HEADER = ['time', 'truck', 'sorted', 'station_guess', 'confidence', 'used_your_corrections']

function cell(value: string): string {
  // Quote anything a spreadsheet could split on; stop formulas from running.
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return /[",\n\r]/.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe
}

/** Scans as CSV, oldest first. No photos or image features: those stay on the device. */
export function toCsv(scans: readonly ScanRecord[]): string {
  const rows = [...scans]
    .sort((a, b) => a.at - b.at)
    .map((s) => [
      new Date(s.at).toISOString(),
      CATEGORY_BY_ID[s.final].name,
      SOURCE[s.source],
      s.guess ? CATEGORY_BY_ID[s.guess].name : '',
      s.confidence === null ? '' : s.confidence.toFixed(3),
      s.assisted ? 'yes' : 'no',
    ])
  return [HEADER, ...rows].map((r) => r.map(cell).join(',')).join('\r\n') + '\r\n'
}

/** Saves the history as a CSV file through the browser's download. */
export function downloadCsv(scans: readonly ScanRecord[], now = new Date()): void {
  const blob = new Blob([toCsv(scans)], { type: 'text/csv;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
  a.href = url
  a.download = `trasher-history-${day}.csv`
  document.body.append(a)
  a.click()
  a.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}
