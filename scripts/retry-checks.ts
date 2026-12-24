// Runs a set of live checks again until one try passes whole, for what is
// briefly true after a deploy (Cloudflare still moving to the new build). A
// real problem fails every try. A pass that took more than one says so.
import { setTimeout as wait } from 'node:timers/promises'

export type Result = {
  name: string
  ok: boolean
  detail: string
  retried?: boolean
}

export async function retryChecks(
  attempt: () => Promise<Result[]>,
  options: {
    forMs?: number // no try starts later than this
    everyMs?: number
    now?: () => number
    sleep?: (ms: number) => Promise<unknown>
  } = {},
): Promise<Result[]> {
  const { forMs = 90_000, everyMs = 10_000, now = Date.now } = options
  const sleep = options.sleep ?? wait
  const start = now()
  const firstFailure = new Map<string, string>()
  for (let tries = 1; ; tries++) {
    const results = await attempt()
    const seconds = () => String(Math.round((now() - start) / 1000))
    if (results.every((r) => r.ok))
      return results.map((r) => {
        const before = firstFailure.get(r.name)
        return before === undefined
          ? r
          : {
              ...r,
              retried: true,
              detail: `PASSED ONLY ON TRY ${String(tries)}, after ${seconds()} s; at first: ${before}`,
            }
      })
    for (const r of results)
      if (!r.ok && !firstFailure.has(r.name))
        firstFailure.set(r.name, r.detail || 'failed')
    if (now() - start + everyMs > forMs)
      return results.map((r) =>
        r.ok
          ? r
          : {
              ...r,
              detail: `${r.detail} (${String(tries)} tries over ${seconds()} s)`,
            },
      )
    await sleep(everyMs)
  }
}
