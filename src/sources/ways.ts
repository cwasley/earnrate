// How each page the data cites is checked every week (Collin's rule,
// 2026-12-24): automatically, unless it's listed here.
export const WAYS = ['automatic', 'chrome', 'collin'] as const
export type Way = (typeof WAYS)[number]

export type HandPage = {
  url: string
  // `chrome`: Claude opens it in Chrome. `collin`: only Collin can see it.
  way: Exclude<Way, 'automatic'>
  compare: string
}

export const handPages: readonly HandPage[] = [
  {
    url: 'https://www.msccruises.com/manage-booking/before-you-go/on-board-payment',
    way: 'chrome',
    compare: 'Which cruises bill in euros, U.S. dollars and pounds',
  },
  {
    url: 'https://citicards.citi.com/hc/dwk-pdfs/Business-Benefits-Overview.pdf',
    way: 'chrome',
    compare:
      'A picture: "former AAdvantage Aviator World Elite Business Mastercard cardmembers"',
  },
  {
    url: 'https://citicards.citi.com/hc/dwk-pdfs/Globe-Benefits-Overview.pdf',
    way: 'chrome',
    compare:
      'A picture: "former AAdvantage Aviator Silver World Elite Mastercard cardmembers"',
  },
  {
    url: 'https://citicards.citi.com/hc/dwk-pdfs/Platinum-Benefits-Overview.pdf',
    way: 'chrome',
    compare:
      'A picture: "former AAdvantage Aviator Red World Elite Mastercard cardmembers"',
  },
  {
    url: 'https://www.amazon.com/primevisa/benefits',
    way: 'collin',
    compare:
      'The 5% list (Audible, Amazon Music, Kindle, Shopbop) and the rate without Prime',
  },
]

// Cited only by data/changes.yaml, for a fact that is now quoted from
// another page: nothing earnrate says today rests on them.
export const historyPages: readonly { url: string; reason: string }[] = [
  {
    url: 'https://disclosures.capitalone.com/disclosure.42201.en-US.html',
    reason: "Venture X's terms are quoted from disclosure 43203 now",
  },
]
