import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import {
  formatRepeatFailures,
  updateWeeklyFailures,
  WeeklyHistorySchema,
  WeeklyPartSchema,
} from './weekly.ts'

const [historyFile, ...partFiles] = process.argv.slice(2)
if (historyFile === undefined || partFiles.length !== 2)
  throw new Error('Pass the history file and both weekly check parts')

const read = async (file: string): Promise<unknown> =>
  JSON.parse(await readFile(file, 'utf8'))
const parts = await Promise.all(
  partFiles.map(async (file) => WeeklyPartSchema.parse(await read(file))),
)
const previous = await read(historyFile).catch((error: unknown) => {
  if (error instanceof Error && 'code' in error && error.code === 'ENOENT')
    return []
  throw error
})
const { history, repeat } = updateWeeklyFailures(
  WeeklyHistorySchema.parse(previous),
  parts,
)
await mkdir(path.dirname(historyFile), { recursive: true })
await writeFile(historyFile, `${JSON.stringify(history, null, 2)}\n`)
process.stdout.write(formatRepeatFailures(repeat))
