import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'
import { defineConfig } from 'vite'
import { serviceWorker } from './sw/plugin.ts'

// Cross-origin isolation lets ONNX Runtime use several WebAssembly threads
// when there is no GPU. Every asset is served from this origin, so nothing
// is blocked by it.
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
}

// The preview server sends exactly the headers the production host sends
// (vercel.json), so a build is tested under the same rules, CSP included.
// The dev server leaves the CSP out: hot reload injects inline scripts.
interface VercelConfig {
  headers: { source: string; headers: { key: string; value: string }[] }[]
}
const vercel = JSON.parse(readFileSync(new URL('./vercel.json', import.meta.url), 'utf8')) as VercelConfig
const productionHeaders = Object.fromEntries(
  (vercel.headers.find((rule) => rule.source === '/(.*)')?.headers ?? []).map((h) => [h.key, h.value]),
)

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), serviceWorker()],
  server: { headers: isolation },
  preview: { headers: productionHeaders },
  worker: { format: 'es' },
  // Pre-bundling rewrites ONNX Runtime's paths to its WebAssembly files.
  optimizeDeps: { exclude: ['onnxruntime-web'] },
})
