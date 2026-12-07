export const MAX_NAME_LINES = 3

// How many lines words take at `width`, wrapped between words only (a word
// wider than the line takes a line of its own).
export function lineCount(
  words: string[],
  width: number,
  measure: (text: string) => number,
): number {
  let lines = 0
  let line = ''
  for (const word of words) {
    const next = line === '' ? word : `${line} ${word}`
    if (line !== '' && measure(next) > width) {
      lines++
      line = word
    } else line = next
  }
  return line === '' ? lines : lines + 1
}
