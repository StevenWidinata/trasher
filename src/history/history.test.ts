import { describe, expect, it } from 'vitest'
import { toCsv } from './csv'
import { HistoryStore, MAX_SCANS, type NewScan } from './store'

const memoryStore = async () => {
  const store = new HistoryStore(() => Promise.reject(new Error('no IndexedDB in tests')))
  await store.flush()
  return store
}

const scan = (over: Partial<NewScan> = {}): NewScan => ({
  at: 1_700_000_000_000,
  final: 'plastic',
  source: 'model',
  guess: 'plastic',
  confidence: 0.91,
  assisted: false,
  thumb: null,
  embedding: new Float32Array([1, 0, 0]),
  ...over,
})

describe('history store', () => {
  it('falls back to memory when the browser will not save', async () => {
    const store = await memoryStore()
    expect(store.getSnapshot().status).toBe('memory')
    store.add(scan())
    expect(store.getSnapshot().scans).toHaveLength(1)
  })

  it('keeps scans newest first with growing ids, even with the same timestamp', async () => {
    const store = await memoryStore()
    const a = store.add(scan())
    const b = store.add(scan())
    expect(b.id).toBeGreaterThan(a.id)
    expect(store.getSnapshot().scans.map((s) => s.id)).toEqual([b.id, a.id])
  })

  it('learns from hand picks but not from its own unchecked guesses', async () => {
    const store = await memoryStore()
    store.add(scan())
    store.add(scan({ source: 'person', final: 'glass' }))
    store.add(scan({ source: 'person', final: 'metal', embedding: null }))
    expect(store.getSnapshot().examples.map((e) => e.label)).toEqual(['glass'])
  })

  it('turns a fixed automatic sort into a lesson', async () => {
    const store = await memoryStore()
    const r = store.add(scan())
    const fixed = store.relabel(r.id, 'glass')
    expect(fixed?.source).toBe('corrected')
    expect(fixed?.guess).toBe('plastic')
    expect(store.getSnapshot().examples).toMatchObject([{ scanId: r.id, label: 'glass' }])
    // Fixing it again replaces the lesson instead of adding a second one.
    store.relabel(r.id, 'metal')
    expect(store.getSnapshot().examples).toMatchObject([{ scanId: r.id, label: 'metal' }])
  })

  it('remembers which model a lesson was taught to', async () => {
    const store = await memoryStore()
    const r = store.add(scan({ embeddedBy: 'v2_main' }))
    store.relabel(r.id, 'glass')
    expect(store.getSnapshot().examples).toMatchObject([{ embeddedBy: 'v2_main' }])
  })

  it('deletes one scan with its lesson, and puts both back in place', async () => {
    const store = await memoryStore()
    const a = store.add(scan({ source: 'person' }))
    const b = store.add(scan({ source: 'person', final: 'glass' }))
    const c = store.add(scan({ source: 'person', final: 'metal' }))
    const removed = store.remove(b.id)
    expect(store.getSnapshot().scans.map((s) => s.id)).toEqual([c.id, a.id])
    expect(store.getSnapshot().examples.map((e) => e.scanId)).toEqual([a.id, c.id])
    store.restore(removed!)
    store.restore(removed!)
    expect(store.getSnapshot().scans.map((s) => s.id)).toEqual([c.id, b.id, a.id])
    expect(store.getSnapshot().examples.map((e) => e.scanId)).toEqual([a.id, b.id, c.id])
    expect(store.remove(1)).toBeNull()
  })

  it('clears scans and lessons separately', async () => {
    const store = await memoryStore()
    store.add(scan({ source: 'person' }))
    store.clearScans()
    expect(store.getSnapshot().scans).toHaveLength(0)
    expect(store.getSnapshot().examples).toHaveLength(1)
    store.clearExamples()
    expect(store.getSnapshot().examples).toHaveLength(0)
  })

  it('drops the oldest scans past the limit', async () => {
    const store = await memoryStore()
    const first = store.add(scan())
    for (let i = 0; i < MAX_SCANS; i++) store.add(scan())
    const { scans } = store.getSnapshot()
    expect(scans).toHaveLength(MAX_SCANS)
    expect(scans.some((s) => s.id === first.id)).toBe(false)
  })
})

describe('csv export', () => {
  it('writes one row per scan, oldest first, without photos', async () => {
    const store = await memoryStore()
    store.add(scan({ at: Date.UTC(2026, 11, 22, 9, 0), thumb: 'data:image/jpeg;base64,xyz' }))
    store.add(scan({ at: Date.UTC(2026, 11, 22, 9, 5), source: 'person', final: 'hazardous', confidence: 0.41, guess: 'metal' }))
    const lines = toCsv(store.getSnapshot().scans).trim().split('\r\n')
    expect(lines).toEqual([
      'time,truck,sorted,station_guess,confidence,used_your_corrections',
      '2026-12-22T09:00:00.000Z,Plastic,automatic,Plastic,0.910,no',
      '2026-12-22T09:05:00.000Z,E-waste & hazardous,by hand,Metal,0.410,no',
    ])
    expect(toCsv(store.getSnapshot().scans)).not.toContain('base64')
  })
})
