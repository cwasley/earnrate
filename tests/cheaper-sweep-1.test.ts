import { cheaperSweep } from './cheaper-sweep-helpers.ts'

await cheaperSweep({
  'no other card': [],
  'two no-fee cards': ['citi-double-cash', 'chase-freedom-flex'],
})
