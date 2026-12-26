import { readFile } from 'node:fs/promises'
import { describe, expect, test } from 'vitest'

const read = (file: string) =>
  readFile(new URL(`../${file}`, import.meta.url), 'utf8')

const flat = (text: string) => text.replace(/\s+/g, ' ')

function paragraph(page: string, id: string) {
  const start = page.indexOf(`id="${id}"`)
  expect(start, id).toBeGreaterThan(-1)
  return flat(page.slice(start, page.indexOf('</p>', start)))
}

describe('the privacy page on Easy mode', () => {
  test('keeps the choice apart from My spending and its iCloud copy', async () => {
    const easy = paragraph(await read('site/privacy.html'), 'easy-mode')
    expect(easy).toContain('worked out on the phone')
    expect(easy).toContain('only on that phone')
    expect(easy).toContain('left out of backups and out of the iCloud copy')
    expect(easy).toContain('sends it nowhere')
    expect(easy).toContain('My spending is still copied as before')
    expect(easy).toContain('Turn off deletes it')
  })

  test('says card names can show on the Lock Screen', async () => {
    const easy = paragraph(await read('site/privacy.html'), 'easy-mode')
    expect(easy).toContain('Lock Screen widget')
    expect(easy).toContain('by name, even while the phone is locked')
  })

  test('a preview with no saved cards saves nothing', async () => {
    const easy = paragraph(await read('site/privacy.html'), 'easy-mode')
    expect(easy).toContain('With no saved cards')
    expect(easy).toContain('saves nothing')
  })

  test('the changelog dates it', async () => {
    const page = flat(await read('site/privacy.html'))
    expect(page).toContain("December 17, 2026: the iPhone app's Easy mode")
    expect(page).toContain('Updated December 25, 2026.')
  })
})
