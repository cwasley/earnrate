import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import { ROOT } from './helpers.ts'

const source = (file: string) =>
  readFileSync(path.join(ROOT, file), 'utf8').replace(/\s+/g, ' ')

const SAVERS = {
  '/rate': 'site/rate/SaveImage.tsx',
  'the cheat sheet': 'site/app/CheatSheetParts.tsx',
  '/statement': 'site/statement/SaveImage.tsx',
}

describe("the site's pictures", () => {
  test.each(Object.entries(SAVERS))(
    '%s draws its picture in the light or dark mode the person uses, at the tap',
    (_, file) => {
      expect(source(file)).toMatch(/prefersDark\(\)/)
    },
  )

  test.each(Object.entries(SAVERS))(
    '%s goes to the share sheet where there is one, and downloads elsewhere',
    (_, file) => {
      expect(source(file)).toMatch(/savePicture\(.*?\{ share: true \}\)/)
    },
  )

  test('the cheat sheet picture is drawn in the mode it is given', () => {
    expect(source('site/app/sheet-image.ts')).toContain(
      'newPicture(W, H, dark)',
    )
  })

  test('the cheat sheet picture button says Save as image', () => {
    const parts = source('site/app/CheatSheetParts.tsx')
    expect(parts).toContain('aria-label="Save as image"')
    expect(parts).toContain('title="Save as image"')
    expect(parts).not.toContain('Download as an image')
  })
})
