import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { showItem, useFakeCamera, waitUntilWatching } from './fake-camera.ts'
import { useFakeModel } from './fake-model.ts'

const readout = '.readout-name'

test('shows its guess while the item is held, then offers the best ones when unsure', async ({ page }) => {
  await useFakeModel(page, [0.02, 0.46, 0.03, 0.31, 0.14, 0.02, 0.02])
  await useFakeCamera(page)
  await page.goto('/')
  await waitUntilWatching(page)

  await showItem(page, true)
  await expect(page.locator('.reticle-guess')).toHaveText('Plastic46%')
  const offers = page.locator('.suggest-btn')
  await expect(offers).toHaveCount(3)
  await expect(offers).toContainText(['Plastic', 'Glass', 'Metal'])
  const { violations } = await new AxeBuilder({ page }).analyze()
  expect(violations.flatMap((v) => v.nodes.map((n) => `${v.id}: ${n.target.join(' ')} ${n.any[0]?.message ?? ''}`))).toEqual([])

  await offers.filter({ hasText: 'Glass' }).click()
  await expect(page.locator(readout)).toHaveText('Glass')
  await expect(page.locator('.readout-meta')).toHaveText('By hand, the station said Plastic')
  await expect(page.locator('img.readout-thumb')).toBeVisible()
})

test('offers nothing when it has no idea', async ({ page }) => {
  await useFakeModel(page, [0.15, 0.2, 0.13, 0.13, 0.13, 0.13, 0.13])
  await useFakeCamera(page)
  await page.goto('/')
  await waitUntilWatching(page)
  await showItem(page, true)
  await page.locator('.tv-screen[data-phase="needs-pick"]').waitFor()
  await expect(page.locator('.suggest-btn')).toHaveCount(0)
  await expect(page.locator('.tv-status')).toHaveText('Not sure what this is. Pick its truck')
})

test('sorts and fixes with the keyboard, and the keys can be turned off', async ({ page }) => {
  await useFakeModel(page, [0.02, 0.46, 0.03, 0.31, 0.14, 0.02, 0.02])
  await useFakeCamera(page)
  await page.goto('/')
  await waitUntilWatching(page)
  await showItem(page, true)
  await page.locator('.tv-screen[data-phase="needs-pick"]').waitFor()

  await page.keyboard.press('4')
  // A key during the throw must not touch the item in flight.
  await page.keyboard.press('1')
  await expect(page.locator(readout)).toHaveText('Glass')
  await expect(page.locator('img.readout-thumb')).toBeVisible()

  await page.locator('.tv-screen[data-phase="cooldown"]').waitFor()
  await page.keyboard.press('w')
  await expect(page.locator('.tv-status')).toHaveText('Tap the truck the last item belongs in')
  await page.keyboard.press('Escape')
  await page.locator('.tv-screen[data-phase="cooldown"]').waitFor()
  await page.keyboard.press('w')
  await page.keyboard.press('5')
  await expect(page.locator(readout)).toHaveText('Metal')

  await showItem(page, false)
  await page.locator('.tv-screen[data-phase="detecting"]').waitFor()
  await page.getByRole('button', { name: 'Shortcuts' }).click()
  await page.keyboard.press('2')
  await page.waitForTimeout(300)
  await expect(page.locator('.tv-screen')).toHaveAttribute('data-phase', 'detecting')
  await page.reload()
  await expect(page.getByRole('button', { name: 'Shortcuts' })).toHaveAttribute('aria-pressed', 'false')
})
