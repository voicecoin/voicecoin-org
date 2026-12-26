// Phone layout (iPhone 13 viewport, 390x844): no hero speech bubble and no sideways scroll.
// Runs against any build: SITE_URL=http://localhost:5191 npx playwright test mobile
import { devices, expect, test } from '@playwright/test'

test.use({ ...devices['iPhone 13'], defaultBrowserType: undefined } as never)

for (const path of ['/', '/wallet', '/download', '/node', '/verify']) {
  test(`phone ${path}: no bubble, no horizontal overflow`, async ({ page }) => {
    await page.goto(path)
    await page.waitForLoadState('networkidle')
    if (path === '/') await expect(page.locator('.vc-bubble')).toBeHidden()
    const { sw, vw } = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, vw: window.innerWidth }))
    expect(sw, `scrollWidth ${sw} > viewport ${vw}`).toBeLessThanOrEqual(vw)
    if (path === '/' && process.env.SHOT) await page.screenshot({ path: process.env.SHOT, fullPage: false })
  })
}
