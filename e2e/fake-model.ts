import type { Page } from '@playwright/test'

/**
 * Replaces the model's worker with one that always gives the same answer, so
 * a test can make the station unsure. In the order of the model's labels:
 * organic, plastic, paper, glass, metal, hazardous, residual.
 * With `stuckAt`, it never loads: the download stops at that many bytes out of 56 MB.
 */
export async function useFakeModel(page: Page, probs: number[], stuckAt?: number): Promise<void> {
  await page.addInitScript(({ answer, stuckAt }) => {
    class FakeWorker extends EventTarget {
      onmessage: ((e: MessageEvent) => void) | null = null
      onerror: ((e: ErrorEvent) => void) | null = null
      postMessage(msg: { type: string; id?: number }) {
        const reply =
          msg.type === 'load' && stuckAt !== undefined
            ? { type: 'progress', loaded: stuckAt, total: 56e6 }
            : msg.type === 'load'
            ? {
                type: 'ready',
                backend: 'wasm',
                warmupMs: 1,
                meta: {
                  id: 'fake',
                  input: { name: 'image', size: 224 },
                  outputs: { logits: 7, embedding: 4 },
                  labels: ['organic', 'plastic', 'paper', 'glass', 'metal', 'hazardous', 'residual'],
                },
              }
            : { type: 'result', id: msg.id, probs: answer, embedding: new Float32Array([1, 0, 0, 0]), ms: 5 }
        setTimeout(() => this.onmessage?.(new MessageEvent('message', { data: reply })), 5)
      }
      terminate() {}
    }
    window.Worker = FakeWorker as unknown as typeof Worker
  }, { answer: probs, stuckAt })
}
