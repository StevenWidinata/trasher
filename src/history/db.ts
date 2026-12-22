import { openDB, type DBSchema, type IDBPDatabase } from 'idb'
import type { Example, ScanRecord } from './types'

interface TrasherDB extends DBSchema {
  scans: { key: number; value: ScanRecord }
  examples: { key: number; value: Example }
}

export type Db = IDBPDatabase<TrasherDB>

/** Opens the on-device database. Rejects where IndexedDB is missing or blocked. */
export function openHistoryDb(): Promise<Db> {
  if (typeof indexedDB === 'undefined') return Promise.reject(new Error('no IndexedDB'))
  return openDB<TrasherDB>('trasher', 1, {
    upgrade(db) {
      db.createObjectStore('scans', { keyPath: 'id' })
      db.createObjectStore('examples', { keyPath: 'scanId' })
    },
  })
}
