const PROBLEMS: Record<string, string> = {
  ENOENT: 'no such file or folder',
  ENOTDIR: 'no such file or folder',
  EISDIR: "it's a folder, not a file",
  EACCES: "you don't have permission",
  EPERM: "you don't have permission",
}

// Why a file couldn't be read or written, in plain words; null when the error
// isn't one of these.
export const fileProblem = (e: unknown): string | null =>
  e instanceof Error && 'code' in e && typeof e.code === 'string'
    ? (PROBLEMS[e.code] ?? null)
    : null
