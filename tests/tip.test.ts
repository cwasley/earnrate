import { readdirSync, readFileSync } from 'node:fs'
import path from 'node:path'
import { describe, expect, test } from 'vitest'
import {
  TIP_MIN,
  TIP_THANKS,
  TIP_URL,
  tipShown,
  type TipPer,
} from '../site/tip.ts'
import { ROOT } from './helpers.ts'

const read = (file: string) => readFileSync(path.join(ROOT, file), 'utf8')

// The root project has no JSX, so the component is loaded at run time only.
type Node = { type: unknown; props: Record<string, unknown> }
const COMPONENT = path.join(ROOT, 'site/app/TipThanks.tsx')
const { TipThanks } = (await import(COMPONENT)) as {
  TipThanks: (p: {
    gain: number | null | undefined
    per: TipPer
  }) => Node | null
}

// A function's source, from its declaration to the next top-level one.
const body = (source: string, name: string) => {
  const start = source.indexOf(`\nfunction ${name}(`)
  expect(start, name).toBeGreaterThan(-1)
  const end = source.indexOf('\nfunction ', start + 1)
  return source.slice(start, end === -1 ? undefined : end)
}

const text = (node: unknown): string => {
  if (node === null || node === undefined || typeof node === 'boolean')
    return ''
  if (typeof node === 'string' || typeof node === 'number') return String(node)
  if (Array.isArray(node)) return node.map(text).join('')
  const v = node as Node
  return v.type === 'svg' ? '' : text(v.props.children)
}

const links = (node: unknown): Node[] => {
  if (Array.isArray(node)) return node.flatMap(links)
  if (node === null || typeof node !== 'object') return []
  const v = node as Node
  return [...(v.type === 'a' ? [v] : []), ...links(v.props.children)]
}

describe('the tip line', () => {
  test('shows from $100 a year on Rate my wallet, as the figure is shown', () => {
    expect(TIP_MIN.year).toBe(100)
    expect(tipShown(99.49, 'year')).toBe(false)
    expect(tipShown(99.5, 'year')).toBe(true)
    expect(tipShown(100, 'year')).toBe(true)
    expect(tipShown(1200, 'year')).toBe(true)
  })

  test('shows from $25 on one statement file, to the cent', () => {
    expect(TIP_MIN.statement).toBe(25)
    expect(tipShown(24.99, 'statement')).toBe(false)
    expect(tipShown(24.996, 'statement')).toBe(true)
    expect(tipShown(25, 'statement')).toBe(true)
  })

  test('needs a gain', () => {
    for (const per of ['year', 'statement'] as const) {
      expect(tipShown(null, per)).toBe(false)
      expect(tipShown(undefined, per)).toBe(false)
      expect(tipShown(Number.NaN, per)).toBe(false)
      expect(tipShown(-500, per)).toBe(false)
      expect(tipShown(0, per)).toBe(false)
    }
  })

  test("doesn't render below the threshold or before there's an answer", () => {
    expect(TipThanks({ gain: 99, per: 'year' })).toBeNull()
    expect(TipThanks({ gain: 24.5, per: 'statement' })).toBeNull()
    expect(TipThanks({ gain: undefined, per: 'year' })).toBeNull()
    expect(TipThanks({ gain: null, per: 'year' })).toBeNull()
  })

  test('renders one plain line with the tip link at the threshold', () => {
    const line = TipThanks({ gain: 100, per: 'year' })
    if (line === null) throw new Error('no line at the threshold')
    expect(line.type).toBe('p')
    expect(line.props.class).toBe('muted small')
    expect(text(line)).toBe(`${TIP_THANKS.lead} ${TIP_THANKS.link}.`)
    const [a, ...more] = links(line)
    expect(more).toEqual([])
    expect(a?.props.href).toBe(TIP_URL)
    expect(a?.props.rel).toBe('noopener')
  })

  test('its words are written once', () => {
    const files = ['site', 'scripts', 'src'].flatMap((dir) =>
      readdirSync(path.join(ROOT, dir), { recursive: true, encoding: 'utf8' })
        .filter((f) => /\.(ts|tsx|html)$/.test(f))
        .map((f) => `${dir}/${f}`),
    )
    expect(files.filter((f) => read(f).includes(TIP_THANKS.lead))).toEqual([
      'site/tip.ts',
    ])
  })

  test("on Rate my wallet, only the visitor's own report passes it, under the card to add", () => {
    const rate = read('site/rate/Rate.tsx')
    expect(body(rate, 'Rated')).toContain(
      'thanks={<TipThanks gain={parts.next?.gain} per="year" />}',
    )
    expect(rate.match(/<TipThanks\b/g)).toHaveLength(1)
    expect(body(rate, 'Shared')).not.toMatch(/thanks|TipThanks/)
    expect(body(rate, 'Report')).toContain('after={thanks}')
  })

  test("on the statement check, it follows the file's gain", () => {
    expect(read('site/statement/Result.tsx')).toContain(
      '<TipThanks gain={gain} per="statement" />',
    )
  })
})
