import { expect, test } from 'vitest'
import { fileProblem } from './file-problem.ts'
import { unreadableWalletText } from './load.ts'

const failed = (code: string) =>
  Object.assign(new Error(`${code}: raw text, open '/x'`), { code })

test.each([
  ['ENOENT', 'no such file or folder'],
  ['EISDIR', "it's a folder, not a file"],
  ['EACCES', "you don't have permission"],
])('%s is said in plain words', (code, problem) => {
  expect(fileProblem(failed(code))).toBe(problem)
  expect(unreadableWalletText('/x', failed(code))).toBe(
    `The wallet file at /x can't be read: ${problem}.`,
  )
})

test('any other error is left alone', () => {
  expect(fileProblem(failed('EIO'))).toBeNull()
  expect(fileProblem(new Error('it broke'))).toBeNull()
})
