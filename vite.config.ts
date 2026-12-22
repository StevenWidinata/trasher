import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// Cross-origin isolation lets ONNX Runtime use several WebAssembly threads
// when there is no GPU. Every asset is served from this origin, so nothing
// is blocked by it. The production host must send the same two headers.
const isolation = {
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Embedder-Policy': 'require-corp',
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: { headers: isolation },
  preview: { headers: isolation },
  worker: { format: 'es' },
  // Pre-bundling rewrites ONNX Runtime's paths to its WebAssembly files.
  optimizeDeps: { exclude: ['onnxruntime-web'] },
})
