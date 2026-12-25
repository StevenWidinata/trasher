import { CATEGORIES, type CategoryId } from '../data/categories'
import type { Backend, FromWorker, ModelMeta, ToWorker } from './model/protocol'
import { argmax } from './model/tensor'

export interface Classification {
  category: CategoryId | null
  confidence: number
  /** Probability per truck, when a model ran. */
  scores?: Record<CategoryId, number>
  /** L2-normalised image features, for learning from corrections. */
  embedding?: Float32Array
  /** Id of the model that made the features. */
  embeddedBy?: string
  /** True when what you taught the station changed the outcome. */
  assisted?: boolean
  /** The model's own answer, before what you taught it, when that was applied. */
  model?: { category: CategoryId; confidence: number }
}

export interface Classifier {
  /** False until a trained model is loaded. */
  readonly ready: boolean
  classify(image: HTMLCanvasElement): Promise<Classification>
}

export type ModelStatus =
  /** Bytes downloaded so far; total is null until it is known. */
  | { state: 'loading'; loaded: number; total: number | null }
  | { state: 'ready'; id: string; backend: Backend; lastMs: number | null }
  | { state: 'failed'; message: string }

/**
 * Stand-in with no model. It never guesses: it reports "unsure", so the
 * station asks the person to pick the truck.
 */
export const noModelClassifier: Classifier = {
  ready: false,
  classify: async () => ({ category: null, confidence: 0 }),
}

const CATEGORY_IDS = new Set<string>(CATEGORIES.map((c) => c.id))
const CLASSIFY_TIMEOUT_MS = 15_000

/** The trained sorting model, run in a Web Worker with ONNX Runtime Web. */
export class OnnxClassifier implements Classifier {
  private worker: Worker | null = null
  private status: ModelStatus = { state: 'loading', loaded: 0, total: null }
  private listeners = new Set<() => void>()
  private meta: ModelMeta | null = null
  private nextId = 1
  private pending = new Map<number, { resolve: (c: Classification) => void; reject: (e: Error) => void }>()

  /** @param start the model starts loading when this settles (after offline support is in place). */
  constructor(start: Promise<unknown> = Promise.resolve(), base = import.meta.env.BASE_URL) {
    start.finally(() => {
      const worker = new Worker(new URL('./model/worker.ts', import.meta.url), { type: 'module' })
      worker.onmessage = (e: MessageEvent<FromWorker>) => this.receive(e.data)
      worker.onerror = (e) => this.fail(e.message || 'the model worker stopped')
      const msg: ToWorker = { type: 'load', modelUrl: `${base}models/trasher.fp16.onnx`, metaUrl: `${base}models/meta.json` }
      worker.postMessage(msg)
      this.worker = worker
    })
  }

  get ready(): boolean {
    return this.status.state === 'ready'
  }

  getStatus = (): ModelStatus => this.status

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  classify(image: HTMLCanvasElement): Promise<Classification> {
    const meta = this.meta
    const worker = this.worker
    if (!meta || !worker || this.status.state !== 'ready') return Promise.resolve({ category: null, confidence: 0 })
    const size = meta.input.size
    let source = image
    if (image.width !== size || image.height !== size) {
      source = document.createElement('canvas')
      source.width = size
      source.height = size
      source.getContext('2d')?.drawImage(image, 0, 0, size, size)
    }
    const ctx = source.getContext('2d')
    if (!ctx) return Promise.reject(new Error('no 2d context'))
    const pixels = ctx.getImageData(0, 0, size, size).data.buffer
    const id = this.nextId++
    return new Promise<Classification>((resolve, reject) => {
      const timer = window.setTimeout(() => {
        this.pending.delete(id)
        reject(new Error('the model took too long'))
      }, CLASSIFY_TIMEOUT_MS)
      this.pending.set(id, {
        resolve: (c) => {
          window.clearTimeout(timer)
          resolve(c)
        },
        reject: (e) => {
          window.clearTimeout(timer)
          reject(e)
        },
      })
      const msg: ToWorker = { type: 'classify', id, pixels }
      worker.postMessage(msg, [pixels])
    })
  }

  private receive(msg: FromWorker): void {
    switch (msg.type) {
      case 'progress':
        if (this.status.state === 'loading') this.setStatus({ state: 'loading', loaded: msg.loaded, total: msg.total })
        return
      case 'ready': {
        const bad = msg.meta.labels.filter((l) => !CATEGORY_IDS.has(l))
        if (bad.length) return this.fail(`the model knows trucks this app does not: ${bad.join(', ')}`)
        this.meta = msg.meta
        this.setStatus({ state: 'ready', id: msg.meta.id, backend: msg.backend, lastMs: null })
        return
      }
      case 'failed':
        return this.fail(msg.message)
      case 'result': {
        const p = this.pending.get(msg.id)
        if (!p || !this.meta) return
        this.pending.delete(msg.id)
        const labels = this.meta.labels as CategoryId[]
        const scores = Object.fromEntries(labels.map((l, i) => [l, msg.probs[i]])) as Record<CategoryId, number>
        const best = argmax(msg.probs)
        if (this.status.state === 'ready') this.setStatus({ ...this.status, lastMs: msg.ms })
        p.resolve({ category: labels[best], confidence: msg.probs[best], scores, embedding: msg.embedding, embeddedBy: this.meta.id })
        return
      }
      case 'error': {
        const p = this.pending.get(msg.id)
        this.pending.delete(msg.id)
        p?.reject(new Error(msg.message))
      }
    }
  }

  private fail(message: string): void {
    this.setStatus({ state: 'failed', message })
    for (const p of this.pending.values()) p.reject(new Error(message))
    this.pending.clear()
  }

  private setStatus(status: ModelStatus): void {
    this.status = status
    for (const l of this.listeners) l()
  }
}
