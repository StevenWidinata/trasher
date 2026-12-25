import AxeBuilder from '@axe-core/playwright'
import { expect, test } from '@playwright/test'
import { showItem, useFakeCamera, waitUntilWatching } from './fake-camera.ts'
import { useFakeModel } from './fake-model.ts'

// No real model to wait for.
test.setTimeout(60_000)
const SURE = [0, 0, 0, 0.95, 0.05, 0, 0]

test('explains itself before asking for the camera, once', async ({ page }) => {
  await useFakeModel(page, SURE)
  await useFakeCamera(page, { guide: true })
  await page.goto('/')
  const guide = page.getByRole('dialog', { name: 'Three steps to a sorted item' })
  await expect(guide).toBeVisible()
  const { violations } = await new AxeBuilder({ page }).include('.guide').analyze()
  expect(violations.map((v) => v.id)).toEqual([])
  expect(await page.evaluate(() => window.__asked!.length)).toBe(0)

  await guide.getByRole('button', { name: 'Start the camera' }).click()
  await waitUntilWatching(page)
  await page.reload()
  await waitUntilWatching(page)
  await expect(guide).toBeHidden()

  await page.getByRole('button', { name: 'How to scan' }).click()
  await guide.getByRole('button', { name: 'Got it' }).click()
  await expect(guide).toBeHidden()
  await expect(page.locator('.tv-screen')).toHaveAttribute('data-phase', 'detecting')
})

test('shows how far the model download is', async ({ page }) => {
  await useFakeModel(page, SURE, 23e6)
  await useFakeCamera(page)
  await page.goto('/')
  await expect(page.getByRole('progressbar', { name: 'Model download' })).toHaveAttribute('aria-valuenow', '41')
  await expect(page.locator('.download-figures')).toHaveText('23 of 56 MB')
  await expect(page.locator('.hud-tr')).toContainText('Model 41%')
})

test('warns in the dark and recovers when the light comes on', async ({ page }) => {
  await useFakeModel(page, SURE)
  await useFakeCamera(page)
  await page.addInitScript(() => (window.__darkness = 0.95))
  await page.goto('/')
  await waitUntilWatching(page)
  const warning = page.locator('.tv-dark')
  await expect(warning).toHaveText('It is too dark to see well. Turn on a light')
  const { violations } = await new AxeBuilder({ page }).analyze()
  expect(violations.map((v) => v.id)).toEqual([])
  await page.evaluate(() => (window.__darkness = 0))
  await expect(warning).toBeEmpty()
  // Ready for an item again, whatever the sudden light looked like.
  await page.locator('.tv-screen[data-phase="detecting"]').waitFor()
})

test.describe('on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('switches cameras and turns on the light', async ({ page }) => {
    await useFakeModel(page, SURE)
    await useFakeCamera(page, { phone: true })
    await page.goto('/')
    await waitUntilWatching(page)
    const light = page.getByRole('button', { name: 'Camera light' })
    await light.click()
    await expect(light).toHaveAttribute('aria-pressed', 'true')
    expect(await page.evaluate(() => window.__light)).toBe(true)
    await page.locator('.tv-screen[data-phase="detecting"]').waitFor()

    await page.getByRole('button', { name: 'Use the front camera' }).click()
    await expect(page.locator('.tv-video')).toHaveAttribute('data-mirrored', 'true')
    // The front camera has no light.
    await expect(light).toHaveCount(0)
    await page.locator('.tv-screen[data-phase="detecting"]').waitFor()
    await showItem(page, true)
    await expect(page.locator('.readout-name')).toHaveText('Glass')
    await page.locator('.tv-screen[data-phase="cooldown"]').waitFor()
    await page.getByRole('button', { name: 'Use the back camera' }).click()
    await expect(light).toHaveAttribute('aria-pressed', 'false')
  })
})
