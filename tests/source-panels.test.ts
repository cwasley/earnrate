import { readFile } from 'node:fs/promises'
import { type Browser, chromium, type Page } from 'playwright'
import { beforeAll, beforeEach, expect, it, vi } from 'vitest'
import { readLazyPanels } from '../src/sources/fetch.ts'

let browser: Browser
let page: Page

// CI's test job has no Playwright browser, so this starts the runner's
// Chrome, which has taken over 30 seconds beside the page-building tests.
beforeAll(async () => {
  browser = await chromium
    .launch()
    .catch(() => chromium.launch({ channel: 'chrome' }))
  return () => browser.close()
}, 120_000)

beforeEach(async () => {
  page = await browser.newPage()
  return () => page.close()
})

it('waits for rendered text in each panel before the next one replaces it', async () => {
  const start = new Date('2026-01-01T00:00:00Z')
  await page.clock.install({ time: start })
  await page.clock.pauseAt(new Date(start.getTime() + 60_000))
  const poll = vi
    .spyOn(page, 'waitForTimeout')
    .mockImplementation((ms) => page.clock.fastForward(ms))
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
  expect(poll).toHaveBeenCalled()
  expect(await page.locator('#other').count()).toBe(0)
}, 15000)

it('reads sibling tabs populated by the first click', async () => {
  await page.setContent(`
      <button type="button" role="tab" aria-selected="false" aria-controls="one">One</button>
      <button type="button" role="tab" aria-selected="false" aria-controls="two">Two</button>
      <div id="one" role="tabpanel" hidden></div>
      <div id="two" role="tabpanel" hidden></div>
      <script>
        document.addEventListener('click', event => {
          for (const panel of document.querySelectorAll('[role="tabpanel"]')) {
            panel.textContent ||= panel.id + ' content'
            panel.hidden = panel.id !== event.target.getAttribute('aria-controls')
          }
        })
      </script>
    `)
  expect(await readLazyPanels(page)).toBe('one content\ntwo content')
}, 15000)
