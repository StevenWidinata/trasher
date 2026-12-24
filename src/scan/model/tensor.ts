/**
 * Pure helpers between camera pixels and model numbers. No ONNX here, so
 * they run in tests and in the worker alike.
 */

/** RGBA pixels (as from getImageData) to a planar RGB tensor in 0..1, shape [1, 3, size, size]. */
export function rgbaToTensor(rgba: Uint8ClampedArray, size: number): Float32Array {
  const plane = size * size
  if (rgba.length !== plane * 4) throw new Error(`expected ${plane * 4} bytes, got ${rgba.length}`)
  const out = new Float32Array(3 * plane)
  for (let i = 0, src = 0; i < plane; i++, src += 4) {
    out[i] = rgba[src] / 255
    out[plane + i] = rgba[src + 1] / 255
    out[2 * plane + i] = rgba[src + 2] / 255
  }
  return out
}

export function softmax(logits: ArrayLike<number>): number[] {
  let max = -Infinity
  for (let i = 0; i < logits.length; i++) max = Math.max(max, logits[i])
  const exp = Array.from(logits, (v) => Math.exp(v - max))
  const sum = exp.reduce((a, b) => a + b, 0)
  return exp.map((v) => v / sum)
}

export function l2normalize(v: Float32Array): Float32Array {
  let sum = 0
  for (const x of v) sum += x * x
  const norm = Math.sqrt(sum) || 1
  return v.map((x) => x / norm)
}

export function argmax(values: ArrayLike<number>): number {
  let best = 0
  for (let i = 1; i < values.length; i++) if (values[i] > values[best]) best = i
  return best
}
