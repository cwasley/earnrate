// The places a trip can go, by ISO code, with the name earnrate shows and
// whether a sentence says it with "the" ("in the Netherlands", "in the
// U.K."). The trip page's sheet, its lines and reminders take every name
// from here and pass it to `tripPlan` as `place`. Pure and Node-free.

export type Country = {
  code: string
  name: string
  the: boolean
}

export const US_TRIP: Country = { code: 'US', name: 'U.S.', the: true }

// Whether a bank's foreign fee applies in a U.S. territory isn't on file.
export const US_TERRITORIES: Record<string, string> = {
  AS: 'American Samoa',
  GU: 'Guam',
  MP: 'Northern Mariana Islands',
  PR: 'Puerto Rico',
  VI: 'U.S. Virgin Islands',
}

export const isUsTerritory = (code: string) =>
  US_TERRITORIES[code.toUpperCase()] !== undefined

// The sheet's first chips, after the U.S.
export const COMMON_TRIPS = ['JP', 'MX', 'GB', 'IT', 'CA'] as const

// Every other country and territory, by code, with "*" for one said with
// "the". Left out: U.S. territories (issuers count many of them as the
// U.S. for foreign fees, which earnrate has no data on) and places with
// no one to buy from.
const LIST = `AD Andorra|AE *United Arab Emirates|AF Afghanistan|AG Antigua and Barbuda|AI Anguilla|AL Albania|AM Armenia|AO Angola|AR Argentina|AT Austria|AU Australia|AW Aruba|AX *Åland Islands|AZ Azerbaijan|BA Bosnia and Herzegovina|BB Barbados|BD Bangladesh|BE Belgium|BF Burkina Faso|BG Bulgaria|BH Bahrain|BI Burundi|BJ Benin|BL St. Barthélemy|BM Bermuda|BN Brunei|BO Bolivia|BQ *Caribbean Netherlands|BR Brazil|BS *Bahamas|BT Bhutan|BW Botswana|BY Belarus|BZ Belize|CA Canada|CC *Cocos Islands|CD *Democratic Republic of the Congo|CF *Central African Republic|CG *Republic of the Congo|CH Switzerland|CI Côte d'Ivoire|CK *Cook Islands|CL Chile|CM Cameroon|CN China|CO Colombia|CR Costa Rica|CU Cuba|CV Cape Verde|CW Curaçao|CX Christmas Island|CY Cyprus|CZ Czechia|DE Germany|DJ Djibouti|DK Denmark|DM Dominica|DO *Dominican Republic|DZ Algeria|EC Ecuador|EE Estonia|EG Egypt|EH Western Sahara|ER Eritrea|ES Spain|ET Ethiopia|FI Finland|FJ Fiji|FK *Falkland Islands|FM Micronesia|FO *Faroe Islands|FR France|GA Gabon|GB *U.K.|GD Grenada|GE Georgia|GF French Guiana|GG Guernsey|GH Ghana|GI Gibraltar|GL Greenland|GM *Gambia|GN Guinea|GP Guadeloupe|GQ Equatorial Guinea|GR Greece|GT Guatemala|GW Guinea-Bissau|GY Guyana|HK Hong Kong|HN Honduras|HR Croatia|HT Haiti|HU Hungary|ID Indonesia|IE Ireland|IL Israel|IM *Isle of Man|IN India|IQ Iraq|IR Iran|IS Iceland|IT Italy|JE Jersey|JM Jamaica|JO Jordan|JP Japan|KE Kenya|KG Kyrgyzstan|KH Cambodia|KI Kiribati|KM *Comoros|KN St. Kitts and Nevis|KP North Korea|KR South Korea|KW Kuwait|KY *Cayman Islands|KZ Kazakhstan|LA Laos|LB Lebanon|LC St. Lucia|LI Liechtenstein|LK Sri Lanka|LR Liberia|LS Lesotho|LT Lithuania|LU Luxembourg|LV Latvia|LY Libya|MA Morocco|MC Monaco|MD Moldova|ME Montenegro|MF St. Martin|MG Madagascar|MH *Marshall Islands|MK North Macedonia|ML Mali|MM Myanmar|MN Mongolia|MO Macao|MQ Martinique|MR Mauritania|MS Montserrat|MT Malta|MU Mauritius|MV *Maldives|MW Malawi|MX Mexico|MY Malaysia|MZ Mozambique|NA Namibia|NC New Caledonia|NE Niger|NF Norfolk Island|NG Nigeria|NI Nicaragua|NL *Netherlands|NO Norway|NP Nepal|NR Nauru|NU Niue|NZ New Zealand|OM Oman|PA Panama|PE Peru|PF French Polynesia|PG Papua New Guinea|PH *Philippines|PK Pakistan|PL Poland|PM St. Pierre and Miquelon|PN *Pitcairn Islands|PS Palestine|PT Portugal|PW Palau|PY Paraguay|QA Qatar|RE Réunion|RO Romania|RS Serbia|RU Russia|RW Rwanda|SA Saudi Arabia|SB *Solomon Islands|SC *Seychelles|SD Sudan|SE Sweden|SG Singapore|SH St. Helena|SI Slovenia|SJ Svalbard|SK Slovakia|SL Sierra Leone|SM San Marino|SN Senegal|SO Somalia|SR Suriname|SS South Sudan|ST São Tomé and Príncipe|SV El Salvador|SX Sint Maarten|SY Syria|SZ Eswatini|TC *Turks and Caicos Islands|TD Chad|TG Togo|TH Thailand|TJ Tajikistan|TK Tokelau|TL Timor-Leste|TM Turkmenistan|TN Tunisia|TO Tonga|TR Türkiye|TT Trinidad and Tobago|TV Tuvalu|TW Taiwan|TZ Tanzania|UA Ukraine|UG Uganda|UY Uruguay|UZ Uzbekistan|VA Vatican City|VC St. Vincent and the Grenadines|VE Venezuela|VG *British Virgin Islands|VN Vietnam|VU Vanuatu|WF Wallis and Futuna|WS Samoa|XK Kosovo|YE Yemen|YT Mayotte|ZA South Africa|ZM Zambia|ZW Zimbabwe`

export const COUNTRIES: Country[] = LIST.split('|')
  .map((entry) => {
    const code = entry.slice(0, 2)
    const rest = entry.slice(3)
    const the = rest.startsWith('*')
    return { code, name: the ? rest.slice(1) : rest, the }
  })
  .sort((a, b) => a.name.localeCompare(b.name, 'en'))

// Shorter names, "*" as above, for a line with little room (the iPhone's
// trip reminder title), used only where the full name doesn't fit.
const SHORT = `AE *U.A.E.|BA Bosnia|BQ Caribbean Netherlands|CD DR Congo|CF Central African Rep.|CG Republic of the Congo|DO Dominican Republic|PM St. Pierre|TC *Turks and Caicos|VC St. Vincent|VG *BVI`

const SHORT_NAMES = new Map(
  SHORT.split('|').map((entry) => {
    const rest = entry.slice(3)
    const the = rest.startsWith('*')
    return [entry.slice(0, 2), { name: the ? rest.slice(1) : rest, the }]
  }),
)

// The place's shorter name, or the place itself when it has none.
export function shortPlace(c: Country): Country {
  const short = SHORT_NAMES.get(c.code)
  return short === undefined ? c : { ...c, ...short }
}

// A trip's place by its code: the U.S., a listed country, or null.
export function countryOf(code: string): Country | null {
  const upper = code.toUpperCase()
  if (upper === US_TRIP.code) return US_TRIP
  return COUNTRIES.find((c) => c.code === upper) ?? null
}

// "Japan", "the Netherlands": the name as a sentence says it.
export const placeWords = (c: Country) => (c.the ? `the ${c.name}` : c.name)

// The flag from a code's two letters (regional indicator symbols).
export function flagOf(code: string): string {
  const upper = code.toUpperCase()
  if (!/^[A-Z]{2}$/.test(upper)) return ''
  return String.fromCodePoint(
    0x1f1e6 + upper.charCodeAt(0) - 65,
    0x1f1e6 + upper.charCodeAt(1) - 65,
  )
}
