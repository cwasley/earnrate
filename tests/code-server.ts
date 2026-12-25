import { type Env, makeWorker } from '../remote/src/app.ts'
import { WalletVault, type VaultStorage } from '../remote/src/vault.ts'
import { TODAY } from './golden/fixtures.ts'
import {
  BUILD,
  catalog,
  memoryKv,
  memoryStorage,
  ORIGIN,
} from './remote-helpers.ts'

type Kill = { at: number; when: 'before' | 'after' }

// A wallet object on the version before: Workers RPC refuses a method it
// doesn't have, and it ignores arguments it doesn't know.
const beforeParking = (vault: WalletVault): WalletVault =>
  new Proxy(vault, {
    get(of, name) {
      if (
        [
          'parked',
          'giveUp',
          'takeBack',
          'forget',
          'claim',
          'claimed',
          'putTicket',
          'takeTicket',
          'endTicket',
          'codeChanged',
        ].includes(String(name))
      )
        return () =>
          Promise.reject(
            new TypeError(
              `The RPC receiver does not implement the method "${String(name)}".`,
            ),
          )
      if (name === 'finishMove') return (token: string) => of.finishMove(token)
      if (name === 'create')
        return (...a: Parameters<WalletVault['create']>) =>
          of.create(a[0], a[1])
      return (Reflect.get(of, name) as () => unknown).bind(of)
    },
  })

// A server whose storage outlives it. Every storage call is a step: a kill
// stops everything at one, and restart() is the next request finding a new
// instance. `during` runs once, whole, ahead of the call it names: a wallet
// object finishes one call before the next, so calls are where two requests
// can meet.
// `older` gives wallet objects from the version before parking.
export function server({
  older = () => false,
}: { older?: (id: string) => boolean } = {}) {
  const storages = new Map<string, ReturnType<typeof memoryStorage>>()
  const kv = memoryKv()
  let vaults = new Map<string, WalletVault>()
  let step = 0
  let call = 0
  let kill: Kill | null = null
  let during: { at: number; run: () => Promise<void> } | null = null
  let dead = false

  const stepped = <T extends object>(target: T): T =>
    new Proxy(target, {
      get(of, name) {
        const value: unknown = Reflect.get(of, name)
        if (typeof value !== 'function') return value
        return async (...args: unknown[]) => {
          if (dead) throw new Error('killed')
          const at = step++
          if (kill?.at === at && kill.when === 'before') dead = true
          if (dead) throw new Error('killed')
          const done: unknown = await (
            value as (...a: unknown[]) => unknown
          ).apply(of, args)
          if (kill?.at === at) dead = true
          if (dead) throw new Error('killed')
          return done
        }
      },
    })

  const meeting = <T extends object>(target: T): T =>
    new Proxy(target, {
      get(of, name) {
        const value: unknown = Reflect.get(of, name)
        if (typeof value !== 'function') return value
        return async (...args: unknown[]) => {
          if (during?.at === call++) {
            const { run } = during
            during = null
            await run()
          }
          return (value as (...a: unknown[]) => unknown).apply(of, args)
        }
      },
    })

  const build = () =>
    makeWorker<Env>(
      { catalog, version: '0.0.0-test', build: BUILD },
      (_env, walletId) => {
        let storage = storages.get(walletId)
        if (!storage) storages.set(walletId, (storage = memoryStorage()))
        let vault = vaults.get(walletId)
        if (!vault) {
          vault = meeting(
            new WalletVault(stepped<VaultStorage>(storage), catalog),
          )
          if (older(walletId)) vault = beforeParking(vault)
          vaults.set(walletId, vault)
        }
        return vault
      },
      () => TODAY,
    )
  let worker = build()
  const env: Env = { OAUTH_KV: meeting(stepped(kv)) }
  const fetch = (
    input: string | Request,
    init?: RequestInit,
    extra: Partial<Env> = {},
  ) =>
    worker.fetch(
      typeof input === 'string'
        ? new Request(`${ORIGIN}${input}`, init)
        : input,
      { ...env, ...extra },
      { waitUntil: () => undefined },
    )
  return {
    env,
    fetch,
    storages,
    get worker() {
      return worker
    },
    // Starts counting steps, with a kill at one of them.
    arm(next: Kill | null = null) {
      step = 0
      kill = next
    },
    interrupt(at: number, run: () => Promise<void>) {
      call = 0
      during = { at, run }
    },
    died: () => dead,
    interrupted: () => during === null,
    restart() {
      dead = false
      kill = null
      during = null
      vaults = new Map()
      worker = build()
    },
  }
}
export type Server = ReturnType<typeof server>
