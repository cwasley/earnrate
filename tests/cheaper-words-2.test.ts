import { cheaperWordsHold } from './cheaper-words-helpers.ts'

await cheaperWordsHold({
  'travel cards': ['chase-sapphire-preferred', 'capital-one-ventureone'],
  'groceries and dining': ['amex-blue-cash-everyday', 'capital-one-savor'],
  'VentureOne and Ink Cash': [
    'capital-one-ventureone',
    'chase-ink-business-cash',
  ],
})
