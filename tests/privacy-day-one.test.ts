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

describe('the privacy page on Day one', () => {
  test('answers go in the wallet and its iCloud copy, never to earnrate', async () => {
    const day = paragraph(await read('site/privacy.html'), 'day-one')
    expect(day).toContain('worked out on the phone')
    expect(day).toContain('saved in your wallet')
    expect(day).toContain('the iCloud copy above has it')
    expect(day).toContain('none of it is sent to earnrate')
  })

  test('a preview saves nothing', async () => {
    const day = paragraph(await read('site/privacy.html'), 'day-one')
    expect(day).toContain("A preview of a card you haven't saved saves nothing")
  })

  test('the cards you add are noted only on the phone, out of the copy', async () => {
    const day = paragraph(await read('site/privacy.html'), 'day-one')
    expect(day).toContain(
      'only on that phone, out of backups and the iCloud copy',
    )
    expect(day).toContain('removing a card deletes its note')
  })

  test('says what the setup reminder shows and that it counts toward the limit', async () => {
    const day = paragraph(await read('site/privacy.html'), 'day-one')
    expect(day).toContain("the card's name and what its credits are worth")
    expect(day).toContain('even on the Lock Screen')
    expect(day).toContain("counts toward the day's limit")
  })

  test('the changelog dates it', async () => {
    const page = flat(await read('site/privacy.html'))
    expect(page).toContain("Also the iPhone app's Day one")
    expect(page).toContain('Updated December 21, 2026.')
  })
})
