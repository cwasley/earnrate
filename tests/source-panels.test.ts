import { readFile } from 'node:fs/promises'
import { chromium } from 'playwright'
import { expect, it } from 'vitest'
import { readLazyPanels } from '../src/sources/fetch.ts'

it('waits for rendered text in each panel before the next one replaces it', async () => {
  const browser = await chromium
    .launch()
    .catch(() => chromium.launch({ channel: 'chrome' }))
  try {
    const page = await browser.newPage()
    await page.setContent(
      await readFile(
        new URL('./fixtures/lazy-panels.html', import.meta.url),
        'utf8',
      ),
    )
    expect(await page.locator('body').innerText()).not.toContain('content')
    expect(await readLazyPanels(page)).toBe(
      'First benefit content\nSecond benefit content\nDetails content',
    )
    expect(await page.locator('#other').count()).toBe(0)
  } finally {
    await browser.close()
  }
}, 15000)
