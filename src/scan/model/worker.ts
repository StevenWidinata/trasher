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
import { l2normalize, rgbaToTensor, softmax } from './tensor'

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

/** Report the download every half megabyte. */
const PROGRESS_STEP = 2 ** 19

async function fetchModel(url: string, total: number): Promise<Uint8Array> {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`the download failed (error ${res.status})`)
  if (!res.body) return new Uint8Array(await res.arrayBuffer())

  let bytes = new Uint8Array(total)
  let loaded = 0
  let reported = 0
  const reader = res.body.getReader()
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (loaded + value.length > bytes.length) {
      // Not the size it should be; the runtime decides whether it is any good.
      const bigger = new Uint8Array(Math.max(bytes.length * 2, loaded + value.length))
      bigger.set(bytes.subarray(0, loaded))
      bytes = bigger
    }
    bytes.set(value, loaded)
    loaded += value.length
    if (loaded - reported >= PROGRESS_STEP || loaded === total) {
      reported = loaded
      scope.postMessage({ type: 'progress', loaded: Math.min(loaded, total), total })
    }
  }
  return loaded === bytes.length ? bytes : bytes.slice(0, loaded)
}

async function load(modelUrl: string, metaUrl: string): Promise<void> {
  const metaRes = await fetch(metaUrl)
  if (!metaRes.ok) throw new Error(`its details file is missing (error ${metaRes.status})`)
  meta = (await metaRes.json()) as ModelMeta
  const bytes = await fetchModel(modelUrl, meta.bytes)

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
  const input = new ort.Tensor('float32', rgbaToTensor(rgba, size), [1, 3, size, size])
  const out = await session.run({ [meta.input.name]: input })
  const logits = out.logits as Tensor
  const emb = out.embedding as Tensor
  const probs = softmax(logits.data as Float32Array)
  const embedding = l2normalize(Float32Array.from(emb.data as Float32Array))
  input.dispose()
  logits.dispose()
  emb.dispose()
  return { probs, embedding }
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

