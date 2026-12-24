// yarn check:mac-bundle: exits 1 unless the checked-out commit's Mac bundle
// run (mac-bundle.yml) is green. release.yml runs it before staging on npm.
import { MAC_COMMAND, macCheck } from './deploy-preflight.ts'
import { realRun } from './deploy.ts'

const { stdout: sha } = await realRun('git', ['rev-parse', 'HEAD'])
const check = macCheck(await realRun('gh', MAC_COMMAND(sha.trim())), sha)
if (check.outcome === 'ok') console.log(check.text)
else {
  console.error(check.text)
  process.exitCode = 1
}
