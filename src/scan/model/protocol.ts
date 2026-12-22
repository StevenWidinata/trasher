/** Messages between the page and the model worker. */

export type Backend = 'webgpu' | 'wasm'

export interface ModelMeta {
  input: { name: string; size: number }
  outputs: { logits: number; embedding: number }
  labels: string[]
}

export type ToWorker =
  | { type: 'load'; modelUrl: string; metaUrl: string }
  /** RGBA pixels of a size x size snapshot; the buffer is transferred. */
  | { type: 'classify'; id: number; pixels: ArrayBuffer }

export type FromWorker =
  | { type: 'ready'; backend: Backend; meta: ModelMeta; warmupMs: number }
  | { type: 'failed'; message: string }
  | { type: 'result'; id: number; probs: number[]; embedding: Float32Array; ms: number }
  | { type: 'error'; id: number; message: string }
