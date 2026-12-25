import type { CategoryId } from '../data/categories'
import { openHistoryDb, type Db } from './db'
import { teaches, type Example, type ScanRecord } from './types'

/** Oldest scans are dropped past this; about 10 MB with photos and features. */
export const MAX_SCANS = 2000
/** Oldest lessons are dropped past this. */
export const MAX_EXAMPLES = 1000

export interface HistorySnapshot {
  /**
   * loading  reading what is saved on this device
   * saved    everything is kept on this device
   * memory   this browser will not save it: it lasts until the tab closes
   */
  status: 'loading' | 'saved' | 'memory'
  /** Newest first. */
  scans: readonly ScanRecord[]
  examples: readonly Example[]
}

export type NewScan = Omit<ScanRecord, 'id'>

/**
 * Every scan, and what the station has learned from you. Held in memory so
 * the UI and the classifier read it synchronously; each change is written
 * through to IndexedDB in order.
 */
export class HistoryStore {
  private snap: HistorySnapshot = { status: 'loading', scans: [], examples: [] }
  private listeners = new Set<() => void>()
  private db: Db | null = null
  private writes: Promise<unknown>
  private lastId = 0
  private askedToPersist = false

  constructor(open: () => Promise<Db> = openHistoryDb) {
    this.writes = open()
      .then(async (db) => {
        this.db = db
        const [scans, examples] = await Promise.all([db.getAll('scans'), db.getAll('examples')])
        // Anything added while loading is newer than what was saved.
        const merged = [...this.snap.scans, ...scans.reverse()]
        this.lastId = Math.max(this.lastId, ...merged.map((s) => s.id), 0)
        this.set({ status: 'saved', scans: merged, examples: [...examples, ...this.snap.examples] })
      })
      .catch(() => this.set({ ...this.snap, status: 'memory' }))
  }

  getSnapshot = (): HistorySnapshot => this.snap

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  /** Resolves once every change so far is saved (or failed to save). */
  flush(): Promise<void> {
    return this.writes.then(() => undefined)
  }

  /** Adds a scan straight away; it is saved in the background. */
  add(scan: NewScan): ScanRecord {
    const id = Math.max(this.lastId + 1, scan.at)
    this.lastId = id
    const record: ScanRecord = { ...scan, id }
    const scans = [record, ...this.snap.scans]
    const dropped = scans.splice(MAX_SCANS)
    const lesson = teaches(record) ? this.learn(record) : null
    this.set({ ...this.snap, scans, examples: lesson?.examples ?? this.snap.examples })
    this.write(async (db) => {
      const tx = db.transaction(['scans', 'examples'], 'readwrite')
      const ex = tx.objectStore('examples')
      await Promise.all([
        tx.objectStore('scans').put(record),
        ...dropped.map((d) => tx.objectStore('scans').delete(d.id)),
        ...(lesson ? [ex.put(lesson.added), ...lesson.dropped.map((e) => ex.delete(e.scanId))] : []),
        tx.done,
      ])
    })
    this.persist()
    return record
  }

  /**
   * Moves a scan to another truck. A scan the station sorted on its own
   * becomes "corrected"; the station learns from it either way.
   */
  relabel(id: number, label: CategoryId): ScanRecord | null {
    const old = this.snap.scans.find((s) => s.id === id)
    if (!old || old.final === label) return old ?? null
    const record: ScanRecord = { ...old, final: label, source: old.source === 'model' ? 'corrected' : old.source }
    const scans = this.snap.scans.map((s) => (s.id === id ? record : s))
    const lesson = teaches(record) ? this.learn(record) : null
    this.set({ ...this.snap, scans, examples: lesson?.examples ?? this.snap.examples })
    this.write(async (db) => {
      const tx = db.transaction(['scans', 'examples'], 'readwrite')
      const ex = tx.objectStore('examples')
      await Promise.all([
        tx.objectStore('scans').put(record),
        ...(lesson ? [ex.put(lesson.added), ...lesson.dropped.map((e) => ex.delete(e.scanId))] : []),
        tx.done,
      ])
    })
    return record
  }

  /** Deletes every scan and photo. What the station learned stays. */
  clearScans(): void {
    this.set({ ...this.snap, scans: [] })
    this.write((db) => db.clear('scans'))
  }

  /** Forgets everything the station learned from you. The scans stay. */
  clearExamples(): void {
    this.set({ ...this.snap, examples: [] })
    this.write((db) => db.clear('examples'))
  }

  /** The examples after learning from this record (replacing an older lesson from the same scan). */
  private learn(r: ScanRecord & { embedding: Float32Array }): {
    examples: Example[]
    added: Example
    dropped: Example[]
  } {
    const added: Example = { scanId: r.id, label: r.final, embedding: r.embedding, embeddedBy: r.embeddedBy, at: r.at }
    const all = [...this.snap.examples.filter((e) => e.scanId !== r.id), added]
    const dropped = all.splice(0, Math.max(0, all.length - MAX_EXAMPLES))
    return { examples: all, added, dropped }
  }

  private write(op: (db: Db) => Promise<unknown>): void {
    this.writes = this.writes.then(async () => {
      if (!this.db) return
      try {
        await op(this.db)
      } catch {
        // Quota or a blocked database: keep going in memory and say so.
        this.set({ ...this.snap, status: 'memory' })
      }
    })
  }

  /** Asks the browser not to clear the history when space runs low. */
  private persist(): void {
    if (this.askedToPersist) return
    this.askedToPersist = true
    navigator.storage?.persist?.().catch(() => {})
  }

  private set(next: HistorySnapshot): void {
    this.snap = next
    for (const l of this.listeners) l()
  }
}
