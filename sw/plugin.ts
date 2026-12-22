import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import type { Plugin } from 'vite'

/** The model: large and not hashed by the build, so its version goes into its cache key. */
const MODEL = 'models/trasher.fp16.onnx'
/** Files the browser only fetches when they are needed (and the old font format nobody needs here). */
const isHeavy = (path: string) => path.endsWith('.wasm') || path === MODEL
const skip = (path: string) => path === 'sw.js' || path.endsWith('.woff') || path.endsWith('.map')

function walk(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name)
    return entry.isDirectory() ? walk(full) : [full]
  })
}

const hash = (data: Buffer) => createHash('sha256').update(data).digest('hex').slice(0, 16)

/**
 * Writes dist/sw.js after the build, with the list of files to save for
 * offline use filled in from what the build actually produced.
 */
export function serviceWorker(): Plugin {
  let outDir = 'dist'
  return {
    name: 'trasher-service-worker',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir)
    },
    closeBundle() {
      const files = walk(outDir)
        .map((full) => relative(outDir, full).split('\\').join('/'))
        .filter((path) => !skip(path))
        .sort()

      const shell = ['./', ...files.filter((p) => !isHeavy(p) && p !== 'index.html')]
      const heavy: Record<string, string> = {}
      for (const path of files.filter(isHeavy)) {
        // Build files carry a content hash in their name already.
        heavy[path] = path === MODEL ? `${path}?v=${hash(readFileSync(join(outDir, path)))}` : path
      }

      const fingerprint = createHash('sha256')
      for (const path of ['index.html', ...shell.slice(1)]) fingerprint.update(path).update(readFileSync(join(outDir, path)))
      fingerprint.update(JSON.stringify(heavy))

      const template = readFileSync(new URL('./service-worker.js', import.meta.url), 'utf8')
      const code = template
        .replace("'__BUILD__'", JSON.stringify(fingerprint.digest('hex').slice(0, 12)))
        .replace('__SHELL__', JSON.stringify(shell, null, 2))
        .replace('__HEAVY__', JSON.stringify(heavy, null, 2))
      writeFileSync(join(outDir, 'sw.js'), code)
    },
  }
}
