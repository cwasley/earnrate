export function stripProcessorPrefixes(description: string): string {
  return description
    .trimStart()
    .replace(/^(AplPay|AmzOne|GglPay|GOOGLE\s*\*)\s*/i, '')
    .replace(/^(SQ|TST|BT|EB|SP|PP|PAYPAL|DD|IC|SMK)\s*\*\s*/i, '')
    .replace(/^SP\s+(?=\S)/, '')
}
