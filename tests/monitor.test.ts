import { readFile } from 'node:fs/promises'
import { describe, expect, test } from 'vitest'
import {
  CRONS,
  onSchedule,
  PROBES,
  WEEKLY_CHECKS,
} from '../monitor/src/monitor.ts'

const NOW = new Date('2026-11-03T12:00:00Z')

function fakeFetch(options: {
  down?: string[]
  lastDispatch?: { at: string; title: string }
}) {
  const calls: { url: string; method: string; body?: string }[] = []
  const fetcher = ((input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : input.toString()
    const method = init?.method ?? 'GET'
    const body = typeof init?.body === 'string' ? init.body : undefined
    calls.push({ url, method, ...(body === undefined ? {} : { body }) })
    if (url.endsWith('/dispatches'))
      return Promise.resolve(new Response(null, { status: 204 }))
    if (url.includes('/runs?'))
      return Promise.resolve(
        Response.json({
          workflow_runs: options.lastDispatch
            ? [
                {
                  created_at: options.lastDispatch.at,
                  display_title: options.lastDispatch.title,
                },
              ]
            : [],
        }),
      )
    const down = (options.down ?? []).some((d) => url.startsWith(d))
    return Promise.resolve(new Response('ok', { status: down ? 503 : 200 }))
  }) as typeof fetch
  const dispatches = () =>
    calls
      .filter((c) => c.url.endsWith('/dispatches'))
      .map(
        (c) =>
          JSON.parse(c.body ?? '{}') as {
            inputs: { quick: string; reason?: string }
          },
      )
  const workflows = () =>
    calls
      .filter((c) => c.url.endsWith('/dispatches'))
      .map((c) => /workflows\/([^/]+)\/dispatches$/.exec(c.url)?.[1])
  return { fetcher, calls, dispatches, workflows }
}

const MONDAY_15 = new Date('2026-12-14T15:00:00Z')
const THURSDAY_11 = new Date('2026-12-10T11:00:00Z')

describe('the uptime monitor', () => {
  test('all up: probes only, dispatches nothing', async () => {
    const f = fakeFetch({})
    expect(await onSchedule(CRONS.probe, 'token', f.fetcher, NOW)).toBe(
      'all up',
    )
    expect(f.calls.map((c) => c.url)).toEqual(PROBES.map((p) => p.url))
    expect(f.dispatches()).toEqual([])
  })

  test('a failed probe is retried, then dispatches a quick check', async () => {
    const f = fakeFetch({ down: ['https://earnrate.dev/'] })
    const result = await onSchedule(CRONS.probe, 'token', f.fetcher, NOW)
    expect(result).toMatch(/down \(earnrate\.dev\); dispatched/)
    expect(
      f.calls.filter((c) => c.url === 'https://earnrate.dev/'),
    ).toHaveLength(2)
    expect(f.dispatches()).toEqual([
      { ref: 'main', inputs: { quick: 'true', reason: 'probe failed' } },
    ])
  })

  test('a failed probe right after a check does not dispatch again', async () => {
    const f = fakeFetch({
      down: ['https://mcp.earnrate.dev/'],
      lastDispatch: {
        at: '2026-11-03T11:45:00Z',
        title: 'Live check (probe failed)',
      },
    })
    expect(await onSchedule(CRONS.probe, 'token', f.fetcher, NOW)).toMatch(
      /a check ran recently/,
    )
    expect(f.dispatches()).toEqual([])
  })

  test("the hourly check doesn't hold back a check for an outage", async () => {
    const f = fakeFetch({
      down: ['https://earnrate.dev/'],
      lastDispatch: { at: '2026-11-03T11:55:00Z', title: 'Live check' },
    })
    expect(await onSchedule(CRONS.probe, 'token', f.fetcher, NOW)).toMatch(
      /dispatched the quick check/,
    )
    expect(f.dispatches()).toHaveLength(1)
  })

  test('the hourly and daily triggers dispatch the quick and full checks', async () => {
    const f = fakeFetch({})
    await onSchedule(CRONS.hourly, 'token', f.fetcher, NOW)
    await onSchedule(CRONS.daily, 'token', f.fetcher, NOW)
    expect(f.dispatches().map((d) => d.inputs.quick)).toEqual(['true', 'false'])
    expect(f.workflows()).toEqual(['live-check.yml', 'live-check.yml'])
  })

  test('the Monday and Thursday triggers dispatch the source and offers checks, with no inputs', async () => {
    const f = fakeFetch({})
    expect(await onSchedule(CRONS.sources, 'token', f.fetcher, MONDAY_15)).toBe(
      'dispatched the source check',
    )
    expect(
      await onSchedule(CRONS.offers, 'token', f.fetcher, THURSDAY_11),
    ).toBe('dispatched the offers check')
    expect(f.workflows()).toEqual(['check-sources.yml', 'check-offers.yml'])
    expect(f.dispatches()).toEqual([{ ref: 'main' }, { ref: 'main' }])
    expect(f.calls.map((c) => c.url)).not.toContain(PROBES[0]?.url)
  })

  test('a weekly trigger spelled another way is matched by its time', async () => {
    const f = fakeFetch({})
    await onSchedule('0 15 * * 2', 'token', f.fetcher, MONDAY_15)
    await onSchedule('0 11 * * thu', 'token', f.fetcher, THURSDAY_11)
    expect(f.workflows()).toEqual(['check-sources.yml', 'check-offers.yml'])
  })

  test('the weekly checks match their workflows and fire when those are scheduled', async () => {
    for (const check of WEEKLY_CHECKS) {
      const workflow = await readFile(
        new URL(`../.github/workflows/${check.workflow}`, import.meta.url),
        'utf8',
      )
      const cron = /- cron: '([^']+)'/.exec(workflow)?.[1] ?? ''
      const [minute, hour, , , day] = cron.split(' ')
      expect([minute, hour, day]).toEqual([
        '0',
        String(check.hour),
        String(check.day),
      ])
      expect(check.cron).toBe(
        `0 ${String(check.hour)} * * ${['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'][check.day] ?? ''}`,
      )
    }
  })

  test('the probe trigger never dispatches a weekly check, even on Monday at 15:00', async () => {
    const f = fakeFetch({})
    expect(await onSchedule(CRONS.probe, 'token', f.fetcher, MONDAY_15)).toBe(
      'all up',
    )
    expect(f.workflows()).toEqual([])
  })

  test('a refused weekly dispatch fails loudly', async () => {
    const fetcher = (() =>
      Promise.resolve(new Response(null, { status: 403 }))) as typeof fetch
    await expect(
      onSchedule(CRONS.sources, 'token', fetcher, MONDAY_15),
    ).rejects.toThrow(/GitHub refused the dispatch: 403/)
  })

  test('without a token it fails loudly', async () => {
    await expect(
      onSchedule(CRONS.probe, undefined, fakeFetch({}).fetcher, NOW),
    ).rejects.toThrow(/GH_DISPATCH_TOKEN/)
  })

  test('the cron triggers match wrangler.jsonc', async () => {
    const config = await readFile(
      new URL('../monitor/wrangler.jsonc', import.meta.url),
      'utf8',
    )
    const crons = /"crons": (\[[^\]]*\])/.exec(config)?.[1] ?? '[]'
    expect(JSON.parse(crons.replace(/,\s*\]$/, ']'))).toEqual(
      Object.values(CRONS),
    )
  })
})
