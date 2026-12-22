import AxeBuilder from '@axe-core/playwright'
import { expect, test, type Page } from '@playwright/test'
import { useFakeCamera, waitUntilWatching } from './fake-camera.ts'

async function audit(page: Page, include?: string) {
  let axe = new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
  if (include) axe = axe.include(include)
  const { violations } = await axe.analyze()
  return violations.map((v) => `${v.impact} ${v.id}: ${v.help} (${v.nodes.map((n) => n.target.join(' ')).join(', ')})`)
}

for (const size of [
  { name: 'desktop', width: 1440, height: 900 },
  { name: 'phone', width: 390, height: 844 },
]) {
  test.describe(size.name, () => {
    test.use({ viewport: { width: size.width, height: size.height } })

    test('station has no accessibility violations', async ({ page }) => {
      await useFakeCamera(page)
      await page.goto('/')
      await waitUntilWatching(page)
      expect(await audit(page)).toEqual([])
    })

    test('history drawer has no accessibility violations', async ({ page }) => {
      await useFakeCamera(page)
      await page.goto('/')
      await page.getByRole('button', { name: 'History' }).click()
      await expect(page.getByRole('dialog')).toBeVisible()
      expect(await audit(page, 'dialog')).toEqual([])
    })
  })
}
