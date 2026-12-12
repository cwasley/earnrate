// What a build can say about itself beyond its version. Only a deployed
// Worker has these: an npm install has no commit to report.
export type BuildStamp = { commit?: string; dataVersion?: string }

export function runningText(version: string, build: BuildStamp = {}): string {
  const extra = [
    ...(build.commit === undefined ? [] : [build.commit]),
    ...(build.dataVersion === undefined ? [] : [`data ${build.dataVersion}`]),
  ]
  return extra.length === 0 ? version : `${version} (${extra.join(', ')})`
}
