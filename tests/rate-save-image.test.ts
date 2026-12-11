import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import {
  SCORE_PICTURE,
  SCORE_PICTURE_FILE,
  SCORE_PICTURE_WORDS,
  scorePictureTitle,
} from '../src/format/score-picture.ts'
import type { Rank } from '../site/app/score-badge.ts'
import { ROOT } from './helpers.ts'

const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8')

// The root project has no DOM types, so the drawer loads at run time only.
const { drawScorePicture } = (await import(
  path.join(ROOT, 'site/app/score-picture.ts')
)) as {
  drawScorePicture: (
    input: {
      rank: Rank | null
      score: number | null
      cards: { name: string; color: string }[]
      dark: boolean
    },
    canvas: unknown,
  ) => unknown
}

// A canvas whose context records each piece of text drawn and its color.
function recorder() {
  const texts: { text: string; color: unknown; x: number; y: number }[] = []
  const gradient = { addColorStop: () => undefined }
  const ctx = {
    fillStyle: '' as unknown,
    strokeStyle: '' as unknown,
    font: '',
    globalAlpha: 1,
    letterSpacing: '0px',
    scale: () => undefined,
    save: () => undefined,
    restore: () => undefined,
    translate: () => undefined,
    beginPath: () => undefined,
    roundRect: () => undefined,
    fill: () => undefined,
    stroke: () => undefined,
    clip: () => undefined,
    fillRect: () => undefined,
    arc: () => undefined,
    fillText(text: string, x: number, y: number) {
      texts.push({ text, color: this.fillStyle, x, y })
    },
    measureText: (t: string) => ({ width: t.length * 3 }),
    createLinearGradient: () => gradient,
  }
  const canvas = { width: 0, height: 0, getContext: () => ctx }
  return { canvas, texts }
}

// drawCardArt fills the card's sheen from an SVG path.
;(globalThis as { Path2D?: unknown }).Path2D ??= class {
  readonly path = ''
}

const NINE = [
  'Chase Sapphire Preferred',
  'Chase Freedom Unlimited',
  'Prime Visa',
  'Amex Gold',
  'Amex Platinum',
  'Amex Blue Cash Preferred',
  'SoFi Unlimited 2%',
  'My Best Buy Visa',
  'Cash+',
]

describe('the score picture /rate saves', () => {
  test("is the iPhone's size and draws only the badge, the score, the cards' names and the address", () => {
    const { canvas, texts } = recorder()
    drawScorePicture(
      {
        rank: '10x',
        score: 99,
        cards: NINE.map((name) => ({ name, color: '#1d3f7a' })),
        dark: true,
      },
      canvas,
    )
    expect([canvas.width, canvas.height]).toEqual([1080, 1350])
    expect(texts.map((t) => t.text)).toEqual([
      'earnrate',
      '10',
      'x',
      'My earnrate score: 99',
      'out of 100',
      ...NINE,
      'earnrate.dev/rate',
    ])
    const footer = texts.at(-1)
    expect(footer?.color).toBe('#e8a877')
    expect(footer?.y).toBeGreaterThan(
      SCORE_PICTURE.height - SCORE_PICTURE.footer.bottom - 12,
    )
  })

  test('two columns from four cards, side by side up to three', () => {
    const xs = (count: number) => {
      const { canvas, texts } = recorder()
      const cards = NINE.slice(0, count).map((name) => ({
        name,
        color: '#ffffff',
      }))
      drawScorePicture({ rank: '1x', score: 41, cards, dark: false }, canvas)
      return new Set(
        texts.filter((t) => NINE.includes(t.text)).map((t) => Math.round(t.x)),
      ).size
    }
    expect(xs(1)).toBe(1)
    expect(xs(3)).toBe(3)
    expect(xs(4)).toBe(2)
    expect(xs(9)).toBe(2)
  })

  test('with no score, says "My earnrate rank" and no number', () => {
    const { canvas, texts } = recorder()
    drawScorePicture(
      { rank: '2x', score: null, cards: [], dark: false },
      canvas,
    )
    const words = texts.map((t) => t.text)
    expect(words).toContain(SCORE_PICTURE_WORDS.untitled)
    expect(words).not.toContain(SCORE_PICTURE_WORDS.outOf)
  })

  test('never shows a minus', () => {
    for (let score = 0; score <= 100; score++)
      expect(scorePictureTitle(score)).not.toMatch(/[−-]/)
  })

  test('gets nothing about the person but the score, its rank and the cards', () => {
    const save = read('site/rate/SaveImage.tsx')
    const drawn = save.slice(save.indexOf('drawScorePicture({'))
    const call = drawn.slice(0, drawn.indexOf('})\n') + 2)
    expect(call).toMatch(/rank: score\.rank,\s*score: score\.score,/)
    expect(call).toContain(
      'name: scorePictureName(cards.get(id), shortName(id))',
    )
    expect(call).toContain('color: cardColor(catalog, id)')
    expect(call).toContain('dark: prefersDark()')
    const drawer = read('site/app/score-picture.ts')
    expect(drawer).not.toMatch(/spending|valuation|credit|amount|fetch\(/i)
    expect(drawer).not.toMatch(/from '\.\.\/\.\.\/src\/engine/)
  })

  test("is drawn and handed over inside the tap, under the iPhone's file name, light or dark as the browser is then", () => {
    const save = read('site/rate/SaveImage.tsx')
    const tap = save.slice(save.indexOf('onClick={() => {'))
    expect(tap).not.toMatch(/\bawait\b|\.then\(|async/)
    expect(tap.indexOf('drawScorePicture(')).toBeLessThan(
      tap.indexOf(
        'savePicture(pngNow(canvas), SCORE_PICTURE_FILE, { share: true })',
      ),
    )
    expect(SCORE_PICTURE_FILE).toBe('earnrate-score.png')
    expect(save).toContain("track('rate-image')")
  })
})

describe('/rate shows Save as image only on your own report', () => {
  const page = read('site/rate/Rate.tsx')
  const shared = page.slice(
    page.indexOf('function Shared('),
    page.indexOf('function RateYourOwn('),
  )

  test('one button, in your share box, waiting for the score and left out where there is none', () => {
    expect(page.match(/<SaveImage\b/g)).toHaveLength(1)
    expect(page).toMatch(
      /\{score === null \? null : \(?\s*<SaveImage score=\{score\} cardIds=\{cardIds\} \/>\s*\)?\}/,
    )
    expect(page).toContain('score={canWorkOutScores() ? parts.score : null}')
  })

  test('a report someone shared keeps everything but the button', () => {
    expect(shared).not.toContain('SaveImage')
    for (const kept of [
      'voice="neutral"',
      'stored={stored}',
      'scoreAfter={invited ? <ScoreInvite score={invited.score} /> : null}',
      'share={null}',
      '<p>earnrate rates any set of cards this way, with no sign-up.</p>',
      '<a class="row-link primary" href="/rate">',
      'Rate my cards',
      'answers={<CreditLines start={start} />}',
      '<RateYourOwn />',
    ])
      expect(shared, kept).toContain(kept)
  })
})

describe("/rate's share box", () => {
  const page = read('site/rate/Rate.tsx')
  const box = page.slice(
    page.indexOf(
      '<div class="row-buttons">',
      page.indexOf('function ShareBox('),
    ),
  )
  const row = box.slice(0, box.indexOf('</div>'))

  test('reads Share, Save as image, Copy link, with one filled button', () => {
    const at = (s: string) => row.indexOf(s)
    expect(at('{canShare ? (')).toBeLessThan(at('<button'))
    expect(at('class="primary" onClick={share}')).toBeGreaterThan(-1)
    expect(at('class="primary" onClick={share}')).toBeLessThan(
      at('class="primary" onClick={copy}'),
    )
    expect(at('class="primary" onClick={copy}')).toBeLessThan(at('<SaveImage'))
    expect(at('<SaveImage')).toBeLessThan(at('data-beside-share'))
    expect(row.match(/class="primary"/g)).toHaveLength(2)
    expect(row).toMatch(
      /\) : \(\s*<button type="button" class="primary" onClick=\{copy\}>/,
    )
    expect(row).toMatch(
      /\{canShare \? \(\s*<button type="button" data-beside-share onClick=\{copy\}>/,
    )
  })

  test('hides Copy link beside Share only on a phone-sized touch screen', () => {
    const css = read('site/rate/rate.css')
    expect(css).toMatch(
      /@media \(pointer: coarse\) and \(max-width: 767px\) \{\s*\.rate-share button\[data-beside-share\] \{\s*display: none;/,
    )
    expect(css.match(/data-beside-share/g)).toHaveLength(1)
  })
})
