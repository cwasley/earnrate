import { readFileSync } from 'node:fs'
import path from 'node:path'
import { runInNewContext } from 'node:vm'
import { describe, expect, test } from 'vitest'
import { ROOT } from './helpers.ts'

const home = readFileSync(path.join(ROOT, 'site', 'index.html'), 'utf8')
const script =
  /<script>\s*\/\/ A link to \/#claude([\s\S]*?)<\/script>/.exec(home)?.[0] ??
  ''

type Listener = (e: { target: unknown }) => void

const COMPUTER = ['code', 'desktop', 'cli']

// The page at a width: on a phone the computer-only tabs' labels are hidden.
function load(hash: string, phone = false) {
  let on = 'iphone'
  const radio = (t: string) => ({
    id: `tab-${t}`,
    get checked() {
      return on === t
    },
    set checked(v: boolean) {
      if (v) on = t
    },
  })
  const label = (t: string) => ({
    display: phone && COMPUTER.includes(t) ? 'none' : 'block',
  })
  const listeners = new Map<string, Listener>()
  let resized: Listener = () => undefined
  const location = { hash }
  const where = {
    querySelector: (q: string) =>
      q === 'input:checked'
        ? radio(on)
        : q.startsWith('[for=')
          ? label(/tab-([a-z]+)/.exec(q)?.[1] ?? '')
          : radio(q.replace('#tab-', '')),
  }
  runInNewContext(script.replace(/<\/?script>/g, ''), {
    document: { currentScript: { previousElementSibling: where } },
    location,
    addEventListener: (name: string, f: Listener) => listeners.set(name, f),
    getComputedStyle: (l: { display: string }) => l,
    matchMedia: () => ({
      addEventListener: (_: string, f: Listener) => {
        resized = f
      },
    }),
  })
  return {
    location,
    listeners,
    checked: () => on,
    pick: (t: string) => {
      on = t
    },
    toPhone: () => {
      phone = true
      resized({ target: null })
    },
  }
}

describe("the home page's use-it tabs", () => {
  test('the script is on the page', () => {
    expect(script).not.toBe('')
  })

  test('open on the iPhone tab with no hash, and on Claude for /#claude', () => {
    expect(load('').checked()).toBe('iphone')
    expect(load('#wallet').checked()).toBe('iphone')
    expect(load('#claude').checked()).toBe('claude')
  })

  test('a link to #claude opens the Claude tab, followed again too', () => {
    const page = load('')
    page.location.hash = '#claude'
    page.listeners.get('hashchange')?.({ target: null })
    expect(page.checked()).toBe('claude')
    page.pick('iphone')
    const link = { closest: (q: string) => (q.includes('#claude') ? {} : null) }
    page.listeners.get('click')?.({ target: link })
    expect(page.checked()).toBe('claude')
    page.pick('iphone')
    page.listeners.get('click')?.({ target: { closest: () => null } })
    expect(page.checked()).toBe('iphone')
  })

  test('phone tabs hide the computer radios along with their labels', () => {
    expect(home).toMatch(/\.where \.computer\s*\{\s*display: none/)
    for (const tab of COMPUTER) {
      expect(home).toContain(`id="tab-${tab}" class="computer"`)
      expect(home).toContain(`for="tab-${tab}" class="computer"`)
    }
  })

  test('a computer-only tab left open gives way to Claude on a phone', () => {
    const page = load('')
    page.pick('cli')
    page.toPhone()
    expect(page.checked()).toBe('claude')
    expect(load('', true).checked()).toBe('iphone')
    expect(load('#claude', true).checked()).toBe('claude')
  })
})
