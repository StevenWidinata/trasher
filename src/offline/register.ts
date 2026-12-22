/** Longest the first visit waits for offline support before loading the model anyway. */
const FIRST_VISIT_WAIT_MS = 4000

/**
 * Registers the service worker that keeps Trasher working offline (production
 * builds only; see sw/service-worker.js).
 *
 * Resolves once the page is under its control, so the model download that
 * follows goes through it and is saved on the first visit, not the second.
 * After the first visit it resolves at once. It never rejects: offline
 * support is a bonus, and the app works without it.
 */
export function registerServiceWorker(): Promise<void> {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return Promise.resolve()
  const container = navigator.serviceWorker
  const url = `${import.meta.env.BASE_URL}sw.js`
  if (container.controller) {
    // Already saved. Registering again checks for a newer version.
    container.register(url).catch(() => {})
    return Promise.resolve()
  }
  return new Promise<void>((resolve) => {
    const timer = window.setTimeout(resolve, FIRST_VISIT_WAIT_MS)
    const done = () => {
      window.clearTimeout(timer)
      resolve()
    }
    container.addEventListener('controllerchange', done, { once: true })
    container.register(url).catch(done)
  })
}
