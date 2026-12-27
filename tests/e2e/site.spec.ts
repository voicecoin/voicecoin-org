import { test, expect } from '@playwright/test'

// Website (site/) is served from /site/ inside the org build. It must stay
// static: no inline scripts or on*= handlers, and must not hijack /wallet.
const pages = ['/site/', '/site/docs.html', '/site/voiceid.html']

for (const path of pages) {
  test(`site page ${path}: loads, no inline script, local links resolve`, async ({ page, request }) => {
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(String(e)))
    const res = await page.goto(path)
    expect(res?.status()).toBe(200)
    await expect(page.locator('header')).toBeVisible()
    const inline = await page.$$eval('script', (s) => s.filter((x) => !x.getAttribute('src')).length)
    expect(inline).toBe(0)
    const handlers = await page.$$eval('*', (els) => els.filter((el) => [...el.attributes].some((a) => /^on/i.test(a.name))).length)
    expect(handlers).toBe(0)
    const links = await page.$$eval('a[href^="/"]', (a) => [...new Set(a.map((x) => x.getAttribute('href')!.split('#')[0]))])
    for (const l of links) expect((await request.get(l)).status(), l).toBe(200)
    expect(errors).toEqual([])
  })
}

test('/wallet still renders the SPA wallet, not the website', async ({ page }) => {
  await page.goto('/wallet')
  await expect(page.locator('#root')).not.toBeEmpty()
  expect(await page.locator('script[src*="/site/"]').count()).toBe(0)
})

test('/download is the single SPA download page', async ({ page }) => {
  await page.goto('/download')
  await expect(page.locator('#root')).not.toBeEmpty()
})
