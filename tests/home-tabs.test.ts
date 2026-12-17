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

function load(hash: string) {
  let on = 'iphone'
  const radio = (t: string) => ({
    get checked() {
      return on === t
    },
    set checked(v: boolean) {
      if (v) on = t
    },
  })
  const listeners = new Map<string, Listener>()
  const location = { hash }
  const where = {
    querySelector: (q: string) => radio(q.replace('#tab-', '')),
  }
  runInNewContext(script.replace(/<\/?script>/g, ''), {
    document: { currentScript: { previousElementSibling: where } },
    location,
    addEventListener: (name: string, f: Listener) => listeners.set(name, f),
  })
  return {
    location,
    listeners,
    checked: () => on,
    pick: (t: string) => {
      on = t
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
})
