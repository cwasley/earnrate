import { readFile } from 'node:fs/promises'
import { describe, expect, test } from 'vitest'

const read = (file: string) =>
  readFile(new URL(`../${file}`, import.meta.url), 'utf8')

const flat = (text: string) => text.replace(/\s+/g, ' ')

function section(page: string, id: string) {
  const start = page.indexOf(`id="${id}"`)
  expect(start, id).toBeGreaterThan(-1)
  const end = page.indexOf('</section>', start)
  return flat(page.slice(start, end))
}

describe('the privacy page on the earnrate score', () => {
  test('the iPhone section says how many months of score history the app keeps', async () => {
    const [page, history] = await Promise.all([
      read('site/privacy.html'),
      read('ios/earnrate/earnrate/ScoreHistory.swift'),
    ])
    const kept = /static let monthsKept = (\d+)/.exec(history)?.[1]
    expect(kept).toBe('24')
    const iphone = section(page, 'iphone')
    expect(iphone).toContain(`for up to ${kept ?? ''} months`)
    expect(iphone).toContain('The earnrate score is worked out on the phone')
    expect(iphone).toContain('with no amounts')
    expect(iphone).toContain('It never shows what you spend.')
    expect(iphone).toContain('plain link, earnrate.dev/rate, with no score')
  })

  test("the /rate section says the score is worked out in the browser and the app's link carries none", async () => {
    const page = await read('site/privacy.html')
    const rate = section(page, 'rate')
    expect(rate).toContain('worked out in your browser too')
    expect(rate).toContain(
      'a picture with a plain link, earnrate.dev/rate: the score is only in the picture',
    )
    expect(rate).not.toContain('Beat my score')
    expect(flat(page)).not.toMatch(/rate#\d/)
  })
})
