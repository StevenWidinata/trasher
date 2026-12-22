/**
 * Pure helpers between camera pixels and model numbers. No ONNX here, so
 * they run in tests and in the worker alike.
 */

/**
 * RGBA pixels (as from getImageData) to a planar RGB tensor in 0..1, shape
 * [n, 3, size, size]. With `flip`, a mirrored copy follows as a second image:
 * the model was trained with flips, and averaging both views is a little
 * more accurate than one.
 */
export function rgbaToTensor(rgba: Uint8ClampedArray, size: number, flip = false): Float32Array {
  const plane = size * size
  if (rgba.length !== plane * 4) throw new Error(`expected ${plane * 4} bytes, got ${rgba.length}`)
  const n = flip ? 2 : 1
  const out = new Float32Array(n * 3 * plane)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const src = (y * size + x) * 4
      const dst = y * size + x
      const r = rgba[src] / 255
      const g = rgba[src + 1] / 255
      const b = rgba[src + 2] / 255
      out[dst] = r
      out[plane + dst] = g
      out[2 * plane + dst] = b
      if (flip) {
        const m = 3 * plane + y * size + (size - 1 - x)
        out[m] = r
        out[plane + m] = g
        out[2 * plane + m] = b
      }
    }
  }
  return out
}

/** Mean of the rows of a [n, width] matrix. */
export function meanRows(data: Float32Array, n: number, width: number): Float32Array {
  const out = new Float32Array(width)
  for (let i = 0; i < n; i++) for (let j = 0; j < width; j++) out[j] += data[i * width + j] / n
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
