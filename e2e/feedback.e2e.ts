import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { showItem, useFakeCamera, waitUntilWatching } from './fake-camera.ts'
import { useFakeModel } from './fake-model.ts'

// No real model to wait for.
test.setTimeout(60_000)

const UNSURE = [0.02, 0.46, 0.03, 0.31, 0.14, 0.02, 0.02]

declare global {
  interface Window {
    __notes: number
    __buzzes: number
  }
}

/** Counts notes and vibrations instead of listening for them. */
async function countSignals(page: Page) {
  await page.addInitScript(() => {
    window.__notes = 0
    window.__buzzes = 0
    const make = AudioContext.prototype.createOscillator
    AudioContext.prototype.createOscillator = function () {
      window.__notes++
      return make.call(this)
    }
    navigator.vibrate = () => {
      window.__buzzes++
      return true
    }
  })
}
const signals = (page: Page) => page.evaluate(() => [window.__notes, window.__buzzes])

test('plays a sound when it asks and when the item lands, until it is muted', async ({ page }) => {
  await countSignals(page)
  await useFakeModel(page, UNSURE)
  await useFakeCamera(page)
  await page.goto('/')
  await waitUntilWatching(page)
  // Browsers allow sound only after a tap.
  await page.locator('.wordmark').click()

  await showItem(page, true)
  await page.locator('.suggest-btn').first().waitFor()
  await expect.poll(() => signals(page)).toEqual([2, 1])

  // Flipping the switch while the station is asking does not make it ask again.
  const speaker = page.getByRole('button', { name: 'Sound and vibration' })
  await speaker.click()
  await speaker.click()
  expect(await signals(page)).toEqual([2, 1])

  await page.keyboard.press('4')
  await page.locator('.tv-screen[data-phase="cooldown"]').waitFor()
  expect(await signals(page)).toEqual([5, 2])
  await expect(page.locator('.readout-tip')).toContainText('Wrap broken pieces')

  // Muted, the next item lands in silence (the station learned this one, so it does not ask).
  await speaker.click()
  await showItem(page, false)
  await page.locator('.tv-screen[data-phase="detecting"]').waitFor()
  await showItem(page, true)
  await page.locator('.tv-screen[data-phase="cooldown"]').waitFor()
  expect(await signals(page)).toEqual([5, 2])
  await page.reload()
  await expect(speaker).toHaveAttribute('aria-pressed', 'false')
})

test('deletes one scan and brings it back', async ({ page }) => {
  await useFakeModel(page, UNSURE)
  await useFakeCamera(page)
  await page.goto('/')
  await waitUntilWatching(page)
  for (const key of ['3', '4']) {
    await page.keyboard.press(key)
    await page.locator('.tv-screen[data-phase="throwing"]').waitFor()
    await page.locator('.tv-screen[data-phase="detecting"]').waitFor()
  }

  await page.getByRole('button', { name: 'History' }).click()
  const drawer = page.getByRole('dialog')
  const rows = drawer.locator('.scan-row')
  const trucks = () => rows.locator('select').evaluateAll((all) => all.map((s) => (s as HTMLSelectElement).value))
  expect(await trucks()).toEqual(['glass', 'paper'])

  await rows.last().getByRole('button', { name: /^Delete the scan/ }).click()
  await expect(rows).toHaveCount(1)
  const undo = drawer.getByRole('button', { name: 'Undo' })
  await expect(undo).toBeFocused()
  const { violations } = await new AxeBuilder({ page }).include('dialog').analyze()
  expect(violations.map((v) => v.id)).toEqual([])
  await undo.click()
  expect(await trucks()).toEqual(['glass', 'paper'])
  await expect(undo).toHaveCount(0)

  // A delete that is not undone lasts.
  await rows.last().getByRole('button', { name: /^Delete the scan/ }).click()
  await expect(rows).toHaveCount(1)
  await page.reload()
  await page.getByRole('button', { name: 'History' }).click()
  await expect(rows).toHaveCount(1)
  expect(await trucks()).toEqual(['glass'])
})
