import { spawn, type ChildProcess } from 'node:child_process'
import { constants } from 'node:os'

export type Step = { name: string; bin: string; args: string[] }

const seconds = (ms: number) => `${String(Math.round(ms / 100) / 10)}s`

export async function runParallel(
  steps: Step[],
  cwd: string,
): Promise<string[]> {
  const color = process.stdout.isTTY
  const env = color ? { ...process.env, FORCE_COLOR: '1' } : process.env
  const children = new Set<ChildProcess>()
  const stop = (signal: NodeJS.Signals) => {
    for (const child of children) child.kill(signal)
    process.exit(128 + constants.signals[signal])
  }
  const signals = ['SIGINT', 'SIGTERM', 'SIGHUP'] as const
  for (const signal of signals) process.once(signal, stop)

  const failed: string[] = []
  await Promise.all(
    steps.map(
      (step) =>
        new Promise<void>((resolve) => {
          const started = Date.now()
          const output: Buffer[] = []
          const child = spawn(process.execPath, [step.bin, ...step.args], {
            cwd,
            env,
          })
          children.add(child)
          child.stdout.on('data', (chunk: Buffer) => output.push(chunk))
          child.stderr.on('data', (chunk: Buffer) => output.push(chunk))
          let done = false
          const finish = (ok: boolean, error?: string, reason?: string) => {
            if (done) return
            done = true
            children.delete(child)
            if (!ok) failed.push(step.name)
            const text = Buffer.concat(output).toString('utf8').trimEnd()
            console.log(
              `\n▶ ${step.name}: ${ok ? 'ok' : `FAILED${reason === undefined ? '' : ` (${reason})`}`} in ${seconds(Date.now() - started)}`,
            )
            if (text !== '') console.log(text)
            if (error !== undefined) console.log(error)
            resolve()
          }
          child.on('error', (e) => {
            finish(false, e.message)
          })
          child.on('close', (code, signal) => {
            finish(
              code === 0,
              undefined,
              signal === null
                ? code === null
                  ? undefined
                  : `exit code ${String(code)}`
                : `killed by ${signal}`,
            )
          })
        }),
    ),
  )
  for (const signal of signals) process.off(signal, stop)
  return failed
}
