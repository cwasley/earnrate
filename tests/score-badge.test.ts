import { readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, test, vi } from 'vitest'
import {
  litDots,
  RANK_COLORS,
  RANKS,
  type Rank,
} from '../site/app/score-badge.ts'
import { ROOT } from './helpers.ts'

// The root project has no JSX or DOM types, so these load at run time only.
type Node = { type: unknown; props: Record<string, unknown> }
const COMPONENT = path.join(ROOT, 'site/app/ScoreBadge.tsx')
const component = (await import(COMPONENT)) as {
  ScoreBadge: (p: { rank: Rank; size?: 'small' | 'regular' }) => Node
  RANK_COLORS: unknown
}
const { ScoreBadge } = component
const PICTURE = path.join(ROOT, 'site/app/score-badge-picture.ts')
const { drawScoreBadge, scoreBadgeFile } = (await import(PICTURE)) as {
  drawScoreBadge: (
    ctx: unknown,
    rank: Rank,
    x: number,
    y: number,
    width: number,
  ) => void
  scoreBadgeFile: (rank: Rank) => File | null
}

const children = (node: Node): unknown[] => {
  const c = node.props.children
  return Array.isArray(c) ? c.flat(Infinity) : [c]
}

const all = (node: unknown): Node[] => {
  if (Array.isArray(node)) return node.flatMap(all)
  if (node === null || typeof node !== 'object') return []
  const v = node as Node
  return [v, ...all(v.props.children)]
}

const text = (node: unknown): string => {
  if (node === null || node === undefined || typeof node === 'boolean')
    return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(text).join('')
  return text((node as Node).props.children)
}

const byClass = (badge: Node, cls: string) =>
  all(badge).find((n) => n.props.class === cls)

const css = readFileSync(path.join(ROOT, 'site/app/app.css'), 'utf8')

describe('the rank badge', () => {
  test.each(RANKS)(
    '%s shows its multiplier under the brand, labeled once',
    (rank) => {
      const badge = ScoreBadge({ rank })
      expect(badge.props.role).toBe('img')
      expect(badge.props['aria-label']).toBe(`earnrate rank ${rank}`)
      expect(all(badge).filter((n) => 'aria-label' in n.props)).toHaveLength(1)
      expect(text(byClass(badge, 'score-badge-brand'))).toBe('earnrate')
      expect(text(byClass(badge, 'score-badge-mult'))).toBe(rank)
      expect(text(badge)).toBe(`earnrate${rank}`)
    },
  )

  test.each(RANKS.map((rank, i) => [rank, i + 1] as const))(
    '%s lights %i of six dots, from the left',
    (rank, lit) => {
      const row = byClass(ScoreBadge({ rank }), 'score-badge-dots')
      if (!row) throw new Error('no dots')
      const dots = children(row)
      expect(dots).toHaveLength(6)
      expect(dots.map((d) => (d as Node).props['data-on'])).toEqual(
        Array.from({ length: 6 }, (_, i) => (i < lit ? 'true' : 'false')),
      )
      expect(litDots(rank)).toBe(lit)
    },
  )

  test('the rank and size ride in data-*, never a class', () => {
    for (const rank of RANKS)
      for (const size of ['small', 'regular'] as const) {
        const badge = ScoreBadge({ rank, size })
        expect(badge.props['data-rank']).toBe(rank)
        expect(badge.props['data-size']).toBe(size)
        for (const n of all(badge)) {
          expect(n.props.class ?? '').not.toContain(rank)
          expect(n.props.id).toBeUndefined()
        }
      }
    expect(ScoreBadge({ rank: '4x' }).props['data-size']).toBe('regular')
  })

  test('the component file hands out the color table the picture draws with', () => {
    expect(component.RANK_COLORS).toBe(RANK_COLORS)
    expect(Object.keys(RANK_COLORS)).toEqual([...RANKS])
  })

  test('app.css colors each rank as the picture draws it', () => {
    const rule = (selector: string) => {
      const start = css.indexOf(`${selector} {`)
      expect(start, selector).toBeGreaterThan(-1)
      return css.slice(start, css.indexOf('}', start))
    }
    for (const rank of RANKS) {
      const block = rule(
        rank === '1x' ? '.score-badge' : `.score-badge[data-rank='${rank}']`,
      )
      const { bg, bg2, ink } = RANK_COLORS[rank]
      expect(block).toContain(`--bg: ${bg};`)
      expect(block).toContain(`--bg2: ${bg2};`)
      expect(block).toContain(`--ink: ${ink};`)
    }
  })

  test('reduced motion drops the shine and the foil drift', () => {
    const start = css.indexOf(
      '@media (prefers-reduced-motion: reduce) {\n  .score-badge::after',
    )
    expect(start).toBeGreaterThan(-1)
    const block = css.slice(start, css.indexOf('\n}\n', start))
    expect(block).toMatch(/\.score-badge::after \{\s*display: none;/)
    expect(block).toContain(".score-badge[data-rank='10x']::before")
    expect(block).toContain(".score-badge[data-rank='10x'] .score-badge-brand")
    expect(block).toContain(".score-badge[data-rank='10x'] .score-badge-mult")
    expect(block).toContain('animation: none;')
  })
})

describe('the rank badge in a picture', () => {
  // A context that records the text drawn and the dots' alpha.
  const recorder = () => {
    const texts: string[] = []
    const dots: number[] = []
    const gradient = { addColorStop: () => undefined }
    const ctx = {
      globalAlpha: 1,
      letterSpacing: '0px',
      save: () => undefined,
      restore: () => undefined,
      translate: () => undefined,
      beginPath: () => undefined,
      roundRect: () => undefined,
      fill() {
        if (arcs > 0) {
          dots.push(this.globalAlpha)
          arcs = 0
        }
      },
      clip: () => undefined,
      fillRect: () => undefined,
      arc: () => {
        arcs++
      },
      fillText: (t: string) => {
        texts.push(t)
      },
      measureText: (t: string) => ({ width: t.length * 10 }),
      createLinearGradient: () => gradient,
    }
    let arcs = 0
    return { ctx, texts, dots }
  }

  test.each(RANKS)(
    '%s draws the brand, its multiplier and its dots',
    (rank) => {
      const { ctx, texts, dots } = recorder()
      drawScoreBadge(ctx, rank, 40, 60, 280)
      expect(texts).toEqual(['earnrate', rank.slice(0, -1), 'x'])
      expect(dots).toHaveLength(6)
      expect(dots.filter((a) => a === 1)).toHaveLength(litDots(rank))
    },
  )

  test('the share sheet gets the badge alone as a PNG, three times its size', () => {
    const { ctx, texts } = recorder()
    const canvas = {
      width: 0,
      height: 0,
      getContext: () => ctx,
      toDataURL: () => 'data:image/png;base64,iVBORw0KGgo=',
    }
    vi.stubGlobal('document', { createElement: () => canvas })
    try {
      const file = scoreBadgeFile('4x')
      expect(file?.name).toBe('earnrate-score.png')
      expect(file?.type).toBe('image/png')
    } finally {
      vi.unstubAllGlobals()
    }
    expect([canvas.width, canvas.height]).toEqual([540, 387])
    expect(texts).toEqual(['earnrate', '4', 'x'])
  })

  test("Share on /rate sends no badge while the score is being worked out again or the page has its own changes, so it never carries the last score's rank", () => {
    const page = readFileSync(path.join(ROOT, 'site/rate/Rate.tsx'), 'utf8')
    expect(page).toContain(
      "const scoreSettled = parts.score !== undefined && !busy('score')",
    )
    expect(page).toContain(
      'rank={edited || !scoreSettled ? null : (shownScore?.rank ?? null)}',
    )
  })
})
