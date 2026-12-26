// Chinese version: the header switch turns the site to Chinese, the choice survives a reload,
// <html lang> follows, the brand stays "Voicecoin", and phones get no horizontal scroll.
import { expect, test } from '@playwright/test'

test('switch to Chinese and back', async ({ page }) => {
  const errors: string[] = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto('/')
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page.getByRole('heading', { name: 'Getting started' })).toBeVisible()

  await page.getByTestId('lang-switch').click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'zh-CN')
  await expect(page.getByRole('heading', { name: '快速开始' })).toBeVisible()
  await expect(page.getByRole('link', { name: '网页钱包' }).first()).toBeVisible()
  await expect(page.getByTestId('home-actions').locator('li')).toHaveCount(4)
  const body = await page.locator('body').innerText()
  expect(body).toContain('Voicecoin')
  expect(body).not.toMatch(/VoiceCoin|VOICECOIN/)
  expect(body).not.toMatch(/\bICO\b|token sale|预售代币/)
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT, fullPage: true })

  // Survives a reload; other pages follow
  await page.reload()
  await expect(page.getByRole('heading', { name: '快速开始' })).toBeVisible()
  await page.getByRole('link', { name: '网页钱包' }).first().click()
  await expect(page.getByRole('heading', { name: '你的钱包' })).toBeVisible()
  await expect(page.getByText('我已抄下助记词')).toBeVisible()
  if (process.env.SHOT_WALLET) await page.screenshot({ path: process.env.SHOT_WALLET, fullPage: true })

  // Back to English
  await page.getByTestId('lang-switch').click()
  await expect(page.getByRole('heading', { name: 'Your wallet' })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  expect(errors).toEqual([])
})

test('Chinese home on a phone has no horizontal scroll', async ({ browser }) => {
  const ctx = await browser.newContext({ viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true })
  const page = await ctx.newPage()
  await page.goto('/')
  await page.getByTestId('lang-switch').click()
  await expect(page.getByRole('heading', { name: '快速开始' })).toBeVisible()
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(0)
  if (process.env.SHOT_PHONE) await page.screenshot({ path: process.env.SHOT_PHONE, fullPage: true })
  await ctx.close()
})
