// A federal tax by its form, its collector or the kind it is ("1040-ES",
// "Internal Revenue Service (IRS)", "federal taxes owed"). Every word has to
// be one of these: "Federal Tax Service" and "1040 Bar & Grill" are
// businesses, and a state's tax is never the IRS's. A processor that takes
// other bills too (ACI Payments) isn't one.
const COLLECTOR =
  '(?:irs|internal revenue services?|pay ?1040|payusatax(?:\\.com)?|usataxpymt)'
const DETAIL =
  '(?:tax(?:es)?|income|estimated|quarterly|back|owed|due|bill|payments?|pymt)'
const FORM =
  '(?:(?:pay|form|irs|irs form) )?1040(?: ?es)?(?: (?:tax )?payments?)?'

const FEDERAL_TAX = new RegExp(
  `^(?:(?:the )?u\\.?s\\.? )?(?:${FORM}|${COLLECTOR}(?: (?:${COLLECTOR}|${DETAIL}))*` +
    `|(?=.* tax(?:es)?\\b)federal(?: ${DETAIL})+` +
    `|self employ(?:ment|ed) tax(?:es)?(?: ${DETAIL})*)$`,
)

// `query` is the text as normalizeMerchantName leaves it.
export const namesFederalTax = (query: string): boolean =>
  FEDERAL_TAX.test(query)
