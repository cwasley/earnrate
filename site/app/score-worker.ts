import { scoreAnswer, type ScoreRequest } from './score-job.ts'

// One job per worker: the page starts another when the wallet or spending
// changes.
self.onmessage = (e: MessageEvent<ScoreRequest>) => {
  self.postMessage(scoreAnswer(e.data.catalog, e.data.job))
}
