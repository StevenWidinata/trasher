import { expect, test } from '@playwright/test'
import { useFakeCamera, waitUntilWatching } from './fake-camera.ts'

test('works offline after the first visit, model included', async ({ page, context }) => {
  await useFakeCamera(page)
  await page.goto('/')
  await waitUntilWatching(page)
  await page.waitForFunction(() => navigator.serviceWorker.controller !== null)

  // The model and the runtime that ran it were saved during the first visit.
  await expect
    .poll(() =>
      page.evaluate(async () => {
        const heavy = await caches.open('trasher-heavy')
        return (await heavy.keys()).map((r) => new URL(r.url).pathname)
      }),
    )
    .toEqual(expect.arrayContaining(['/models/trasher.fp16.onnx', expect.stringMatching(/\.wasm$/)]))

  await context.setOffline(true)
  await page.reload()
  await waitUntilWatching(page)
  await expect(page.locator('.hud-tr')).toContainText(/CPU|GPU/)
  expect(await page.evaluate(() => crossOriginIsolated)).toBe(true)
  await context.setOffline(false)
})
