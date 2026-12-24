import type { Browser } from 'playwright'
import type { Result } from './retry-checks.ts'

// The app itself, in a real browser: it renders an answer and logs no errors.
// Each call opens a context of its own: /assets answers, 404s included, are
// sent as cacheable for a year, so a reused one would repeat a brief 404.
export async function browserChecks(
  browser: Browser,
  site: string,
): Promise<Result[]> {
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
  try {
    const errors: string[] = []
    page.on('pageerror', (e) => errors.push(e.message))
    page.on('console', (m) => {
      if (m.type() === 'error')
        errors.push(`${m.text()} ${m.location().url}`.trim())
    })
    const open = (hash: string) =>
      page
        .goto(`${site}/${hash}`, { waitUntil: 'load' })
        .catch((e: unknown) => {
          errors.push(e instanceof Error ? e.message : String(e))
        })
    await open('#best=Costco')
    const first = await page
      .locator('ol li')
      .first()
      .textContent({ timeout: 15_000 })
      .catch(() => null)
    await open('#wallet')
    await page.waitForTimeout(1000)
    return [
      {
        name: 'earnrate.dev answers in a browser',
        ok: /Costco/.test(first ?? ''),
        detail: (first?.trim() || 'no answer').slice(0, 60),
      },
      {
        name: 'earnrate.dev logs no errors',
        ok: errors.length === 0,
        detail: errors.slice(0, 3).join(' | '),
      },
    ]
  } finally {
    await page.close()
  }
}
