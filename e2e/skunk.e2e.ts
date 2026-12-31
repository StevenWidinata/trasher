import { expect, test } from '@playwright/test'
import { showItem, useFakeCamera, waitUntilWatching } from './fake-camera.ts'
import { useFakeModel } from './fake-model.ts'

test('Whiff follows the scan and its stripe takes the truck’s colour', async ({ page }) => {
  await useFakeModel(page, [0.02, 0.46, 0.03, 0.31, 0.14, 0.02, 0.02])
  await useFakeCamera(page)
  await page.goto('/')
  await waitUntilWatching(page)
  const whiff = page.getByRole('button', { name: 'Whiff, the station’s skunk' })
  const stripe = whiff.locator('.skunk-stripe')
  await expect(whiff).toHaveAttribute('data-mood', 'watch')
  await expect(stripe).toHaveCSS('fill', 'rgb(236, 232, 223)')

  await showItem(page, true)
  await expect(whiff).toHaveAttribute('data-mood', 'ask')
  await page.locator('.suggest-btn', { hasText: 'Glass' }).click()
  await expect(whiff).toHaveAttribute('data-mood', 'sorted')
  await expect(stripe).toHaveCSS('fill', 'rgb(79, 179, 169)')

  await page.locator('.tv-screen[data-phase="cooldown"]').waitFor()
  await page.getByRole('button', { name: 'Wrong truck?' }).click()
  await expect(whiff).toHaveAttribute('data-mood', 'oops')
})

test('Whiff lets one go when clicked, then settles down', async ({ page }) => {
  await useFakeModel(page, [0.02, 0.46, 0.03, 0.31, 0.14, 0.02, 0.02])
  await useFakeCamera(page)
  await page.goto('/')
  const whiff = page.getByRole('button', { name: 'Whiff, the station’s skunk' })
  await whiff.click()
  await expect(whiff).toHaveAttribute('data-puff', 'true')
  await expect(whiff).not.toHaveAttribute('data-puff')
})

test.describe('on the narrowest phone', () => {
  test.use({ viewport: { width: 320, height: 640 }, hasTouch: true, isMobile: true })

  test('Whiff fits in the bar beside every camera button', async ({ page }) => {
    await useFakeModel(page, [0.02, 0.46, 0.03, 0.31, 0.14, 0.02, 0.02])
    await useFakeCamera(page, { phone: true })
    await page.goto('/')
    await waitUntilWatching(page)
    await expect(page.getByRole('button', { name: 'Camera light' })).toBeVisible()
    const whiff = await page.getByRole('button', { name: 'Whiff, the station’s skunk' }).boundingBox()
    const controls = await page.locator('.tv-controls').boundingBox()
    expect(whiff!.x + whiff!.width).toBeLessThanOrEqual(controls!.x)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320)
  })
})
