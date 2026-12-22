/**
 * Runs the sorting model off the main thread, so the model download, the
 * WebAssembly start-up and each inference never stall the camera or the
 * truck animations.
 *
 * WebGPU when the device has a usable GPU, else WebAssembly on the CPU.
 * Only the runtime that is used gets downloaded.
 */
import type { InferenceSession, Tensor } from 'onnxruntime-web'
import webgpuWasm from 'onnxruntime-web/ort-wasm-simd-threaded.asyncify.wasm?url'
import cpuWasm from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url'
import type { Backend, FromWorker, ModelMeta, ToWorker } from './protocol'
import { l2normalize, meanRows, rgbaToTensor, softmax } from './tensor'

type Ort = typeof import('onnxruntime-web')

interface WorkerScope {
  postMessage(message: FromWorker, transfer?: Transferable[]): void
  onmessage: ((event: MessageEvent<ToWorker>) => void) | null
  crossOriginIsolated: boolean
  navigator: Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }
}
const scope = self as unknown as WorkerScope

let ort: Ort
let session: InferenceSession
let meta: ModelMeta
let backend: Backend
/** Classify a mirrored copy too and average: cheap on a GPU, not worth doubling CPU time. */
let flipTta = false
let queue: Promise<unknown> = Promise.resolve()

async function hasGpu(): Promise<boolean> {
  try {
    return Boolean(await scope.navigator.gpu?.requestAdapter())
  } catch {
    return false
  }
}

async function loadRuntime(kind: Backend): Promise<Ort> {
  const mod: Ort = kind === 'webgpu' ? await import('onnxruntime-web/webgpu') : await import('onnxruntime-web/wasm')
  mod.env.wasm.wasmPaths = { wasm: kind === 'webgpu' ? webgpuWasm : cpuWasm }
  // Threads need a cross-origin isolated page (COOP + COEP headers).
  mod.env.wasm.numThreads = scope.crossOriginIsolated ? Math.min(4, scope.navigator.hardwareConcurrency || 1) : 1
  mod.env.logLevel = 'error'
  return mod
}

async function fetchModel(url: string): Promise<Uint8Array> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`the download failed (error ${res.status})`)
  return new Uint8Array(await res.arrayBuffer())
}

async function load(modelUrl: string, metaUrl: string): Promise<void> {
  const metaRes = await fetch(metaUrl)
  if (!metaRes.ok) throw new Error(`its details file is missing (error ${metaRes.status})`)
  meta = (await metaRes.json()) as ModelMeta
  const bytes = await fetchModel(modelUrl)

  const tries: Backend[] = (await hasGpu()) ? ['webgpu', 'wasm'] : ['wasm']
  let lastError: unknown
  for (const kind of tries) {
    try {
      ort = await loadRuntime(kind)
      session = await ort.InferenceSession.create(bytes, {
        executionProviders: [kind],
        graphOptimizationLevel: 'all',
      })
      backend = kind
      flipTta = kind === 'webgpu'
      break
    } catch (err) {
      lastError = err
    }
  }
  if (!session) throw lastError instanceof Error ? lastError : new Error(String(lastError))

  // The first run compiles shaders or kernels; do it now, not on the first item.
  const size = meta.input.size
  const t0 = performance.now()
  await infer(new Uint8ClampedArray(size * size * 4))
  scope.postMessage({ type: 'ready', backend, meta, warmupMs: Math.round(performance.now() - t0) })
}

async function infer(rgba: Uint8ClampedArray): Promise<{ probs: number[]; embedding: Float32Array }> {
  const size = meta.input.size
  const n = flipTta ? 2 : 1
  const input = new ort.Tensor('float32', rgbaToTensor(rgba, size, flipTta), [n, 3, size, size])
  const out = await session.run({ [meta.input.name]: input })
  const logits = out.logits as Tensor
  const emb = out.embedding as Tensor
  const meanLogits = meanRows(logits.data as Float32Array, n, meta.outputs.logits)
  const embedding = l2normalize(meanRows(emb.data as Float32Array, n, meta.outputs.embedding))
  input.dispose()
  logits.dispose()
  emb.dispose()
  return { probs: softmax(meanLogits), embedding }
}

scope.onmessage = (event) => {
  const msg = event.data
  if (msg.type === 'load') {
    load(msg.modelUrl, msg.metaUrl).catch((err: unknown) =>
      scope.postMessage({ type: 'failed', message: err instanceof Error ? err.message : String(err) }),
    )
    return
  }
  if (msg.type === 'classify') {
    // One inference at a time: a session is not safe to run concurrently.
    queue = queue.then(async () => {
      const t0 = performance.now()
      try {
        if (!session) throw new Error('model not loaded')
        const { probs, embedding } = await infer(new Uint8ClampedArray(msg.pixels))
        scope.postMessage(
          { type: 'result', id: msg.id, probs, embedding, ms: Math.round(performance.now() - t0) },
          [embedding.buffer],
        )
      } catch (err) {
        scope.postMessage({ type: 'error', id: msg.id, message: err instanceof Error ? err.message : String(err) })
      }
    })
  }
}

