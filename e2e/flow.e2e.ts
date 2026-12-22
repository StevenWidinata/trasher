import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { showItem, useFakeCamera, waitUntilWatching } from './fake-camera.ts'

function collectErrors(page: Page): string[] {
  const errors: string[] = []
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  page.on('pageerror', (e) => errors.push(e.message))
  return errors
}

const readout = (page: Page) => page.locator('.readout-name')
const sessionRows = (page: Page) => page.locator('.session-row')

test('scan, sort, move to another truck, learn, and keep the history', async ({ page }) => {
  const errors = collectErrors(page)
  await useFakeCamera(page)
  await page.goto('/')
  await waitUntilWatching(page)

  // 1. The model sorts the can into the metal truck by itself.
  await showItem(page, true)
  await expect(sessionRows(page)).toHaveCount(1)
  await expect(readout(page)).toHaveText('Metal')
  await expect(page.locator('.readout-meta')).toHaveText(/^\d+% sure$/)

  // 2. Take it away; the station is ready for the next item.
  await showItem(page, false)
  await page.locator('.tv-screen[data-phase="detecting"]').waitFor()

  // 3. Say it went into the wrong truck and move it to glass.
  await page.getByRole('button', { name: 'Wrong truck?' }).click()
  await expect(page.locator('.tv-status')).toHaveText('Tap the truck the last item belongs in')
  await page.locator('.picker-row', { hasText: 'Glass' }).click()
  await expect(readout(page)).toHaveText('Glass')
  await page.locator('.tv-screen[data-phase="detecting"]').waitFor()

  // 4. The same item again: it now goes where it was moved, because of the lesson.
  await showItem(page, true)
  await expect(sessionRows(page)).toHaveCount(2)
  await expect(readout(page)).toHaveText('Glass')
  await expect(page.locator('.readout-meta')).toContainText('using what you taught it')
  await showItem(page, false)

  // 5. History lists both scans and survives a reload.
  await page.reload()
  await page.getByRole('button', { name: 'History' }).click()
  const drawer = page.getByRole('dialog')
  await expect(drawer.locator('.drawer-sub')).toContainText('2 scans')
  await expect(drawer.locator('.scan-row')).toHaveCount(2)

  // 6. The CSV export has a header and one line per scan.
  const download = page.waitForEvent('download')
  await drawer.getByRole('button', { name: 'Export CSV' }).click()
  const csv = readFileSync(await (await download).path(), 'utf8').trim().split(/\r?\n/)
  expect(csv).toHaveLength(3)
  expect(csv.slice(1).join('\n')).toMatch(/,Glass,/)

  expect(errors).toEqual([])
})

test.describe('without the model', () => {
  // Requests a service worker makes cannot be blocked from here.
  test.use({ serviceWorkers: 'block' })

  test('the station says so and sorts by hand', async ({ page }) => {
    await page.route('**/models/*.onnx', (route) => route.fulfill({ status: 503 }))
    await useFakeCamera(page)
    await page.goto('/')
    await expect(page.locator('.model-note')).toContainText('did not load')
    await page.locator('.tv-screen[data-phase="detecting"]').waitFor()

    await showItem(page, true)
    await page.locator('.tv-screen[data-phase="needs-pick"]').waitFor()
    await page.locator('.picker-row', { hasText: 'Residual' }).click()
    await expect(sessionRows(page)).toHaveCount(1)
    await expect(readout(page)).toHaveText('Residual')
    await expect(page.locator('.readout-meta')).toHaveText('Sorted by hand')
  })
})
