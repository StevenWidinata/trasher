/**
 * Makes Trasher work offline after the first visit.
 *
 * Two caches:
 * - shell: the page, scripts, styles and fonts of this build. Replaced on
 *   every deploy (it is small).
 * - heavy: the sorting model and the WebAssembly runtime (15 to 45 MB). Kept
 *   across deploys and only pruned when those files themselves change, so a
 *   code change does not make anyone download the model again.
 *
 * The build fills in the three constants below (see sw/plugin.ts).
 */
/// <reference lib="webworker" />
/** @type {ServiceWorkerGlobalScope} */
const sw = /** @type {any} */ (self)

const BUILD = '__BUILD__'
/** @type {string[]} */
const SHELL = __SHELL__
/** Heavy files by URL path, each with the cache key of its current version. @type {Record<string, string>} */
const HEAVY = __HEAVY__

const SHELL_CACHE = `trasher-shell-${BUILD}`
const HEAVY_CACHE = 'trasher-heavy'
const NAVIGATION_TIMEOUT_MS = 4000
const scope = new URL(sw.registration.scope)
const indexUrl = new URL('./', scope).href

sw.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(SHELL_CACHE)
      .then((cache) => cache.addAll(SHELL.map((path) => new URL(path, scope).href)))
      .then(() => sw.skipWaiting()),
  )
})

sw.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const name of await caches.keys()) {
        if (name.startsWith('trasher-shell-') && name !== SHELL_CACHE) await caches.delete(name)
      }
      // Drop old versions of the model and runtime; keep the current ones.
      const keep = new Set(Object.values(HEAVY).map((key) => new URL(key, scope).href))
      const heavy = await caches.open(HEAVY_CACHE)
      for (const request of await heavy.keys()) {
        if (!keep.has(request.url)) await heavy.delete(request)
      }
      await sw.clients.claim()
    })(),
  )
})

sw.addEventListener('fetch', (event) => {
  const request = event.request
  if (request.method !== 'GET') return
  const url = new URL(request.url)
  if (url.origin !== scope.origin) return

  if (request.mode === 'navigate') {
    event.respondWith(navigation(event))
    return
  }
  const path = url.pathname.slice(scope.pathname.length)
  const heavyKey = HEAVY[path]
  if (heavyKey) {
    event.respondWith(heavy(event, new URL(heavyKey, scope).href))
    return
  }
  event.respondWith(shell(event))
})

/**
 * Fresh page when the network answers in time, so a new deploy shows up on
 * the next visit; the saved one when offline or on a stalled connection.
 * @param {FetchEvent} event
 */
async function navigation(event) {
  const cache = await caches.open(SHELL_CACHE)
  try {
    const response = await withTimeout(fetch(event.request), NAVIGATION_TIMEOUT_MS)
    if (response.ok) event.waitUntil(cache.put(indexUrl, response.clone()))
    return response
  } catch {
    const saved = await cache.match(indexUrl, { ignoreVary: true })
    if (saved) return saved
    return new Response('Trasher is offline and has not been saved on this device yet.', {
      status: 503,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    })
  }
}

/**
 * Hashed build files never change, so the saved copy is always right.
 * @param {FetchEvent} event
 */
async function shell(event) {
  const saved = await caches.match(event.request, { ignoreVary: true })
  if (saved) return saved
  const response = await fetch(event.request)
  if (response.ok) {
    const copy = response.clone()
    event.waitUntil(caches.open(SHELL_CACHE).then((cache) => cache.put(event.request, copy)))
  }
  return response
}

/**
 * Model and runtime: downloaded once, then always served from the device.
 * Saved under a key that names the file's version.
 * @param {FetchEvent} event
 * @param {string} key
 */
async function heavy(event, key) {
  const cache = await caches.open(HEAVY_CACHE)
  const saved = await cache.match(key, { ignoreVary: true })
  if (saved) return saved
  const response = await fetch(event.request)
  // Saved while the page reads its own copy, so the first download is not held up.
  if (response.status === 200) event.waitUntil(cache.put(key, response.clone()))
  return response
}

/**
 * @template T
 * @param {Promise<T>} promise
 * @param {number} ms
 * @returns {Promise<T>}
 */
function withTimeout(promise, ms) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout')), ms)
    promise.then(
      (value) => {
        clearTimeout(timer)
        resolve(value)
      },
      (error) => {
        clearTimeout(timer)
        reject(error)
      },
    )
  })
}
