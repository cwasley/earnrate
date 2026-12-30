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

// Parts of an automatic page the run never sees, opened in Chrome each week
// and recorded on their own, as the page's address with `#<view>`.
export const handViews: readonly {
  url: string
  view: string
  compare: string
}[] = [
  {
    url: 'https://www.thankyou.com/pointsTransparency.htm',
    view: 'other-cards',
    compare:
      'Pick each card in the tool. Cash back is 0.75¢ on Strata Premier and Strata Elite, and 1.0¢ on Double Cash and Custom Cash',
  },
]

// Pages replaced on a schedule: when their quotes go, the data is out of
// date, and another look at the page can't pass it.
export const pageUpdates: readonly { url: string; update: string }[] = [
  {
    url: 'https://thepointsguy.com/loyalty-programs/monthly-valuations/',
    update:
      "If it shows a new month's table, update the data from it: the ranges and notes in data/currencies.yaml and the quotes in data/page-quotes.yaml. Don't record the old ones as checked",
  },
]

// Cited only by data/changes.yaml, for a fact that is now quoted from
// another page: nothing earnrate says today rests on them.
export const historyPages: readonly { url: string; reason: string }[] = [
  {
    url: 'https://disclosures.capitalone.com/disclosure.42201.en-US.html',
    reason: "Venture X's terms are quoted from disclosure 43203 now",
  },
  {
    url: 'https://cards.barclaycardus.com/banking/cards/jetblue-plus-card/',
    reason:
      "JetBlue Plus is quoted from its terms and Barclays' card list now, since its own page doesn't open",
  },
]
