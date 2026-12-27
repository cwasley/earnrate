import { cheaperWordsHold } from './cheaper-words-helpers.ts'

await cheaperWordsHold({
  'no other card': [],
  'two no-fee cards': ['citi-double-cash', 'chase-freedom-flex'],
  'a flat 2% card': ['wells-fargo-active-cash'],
})
