/**
 * Display-only text formatting for names and category labels. Pure: stored values are never changed, only what a row shows.
 */

/** Short all-caps tokens that are acronyms, kept as they are. Add to this list as needed. */
export const KEEP_UPPERCASE: readonly string[] = ['UPI', 'SBI', 'HDFC', 'ICICI', 'BOB', 'ATM', 'EMI', 'SIP', 'IMPS', 'NEFT', 'RTGS', 'NACH', 'POS', 'GST', 'LIC', 'IRCTC', 'PNB', 'IDFC', 'RBL', 'KYC'];
const ACRONYMS = new Set(KEEP_UPPERCASE);

/** Already written in capitals and on the list ("SBI", "UPI:", "(EMI)"). A name like "Bob" is not touched. */
function isAcronym(word: string): boolean {
  const bare = word.replace(/^[^A-Za-z0-9]+|[^A-Za-z0-9]+$/g, '');
  return !!bare && bare === bare.toUpperCase() && ACRONYMS.has(bare);
}

/**
 * "PRADNYA REPAL" -> "Pradnya Repal", "night canteen" -> "Night Canteen", "o'neil-smith" -> "O'Neil-Smith".
 * Lowercases, then capitalises the first letter of each word and the letter after a hyphen or apostrophe.
 * Repeated spaces collapse; known acronyms (UPI, SBI, ...) stay upper case.
 */
export function toTitleCase(name: string | null | undefined): string {
  const clean = (name ?? '').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  return clean.split(' ').map((word) => {
    if (isAcronym(word)) return word;
    // After a hyphen, or after an apostrophe followed by 2+ letters (O'Neil, D'Souza), but not a possessive or contraction ('s, 't).
    return word.toLowerCase().replace(/(^|[-(\/]|['’](?=[a-zà-ɏ]{2}))([a-zà-ɏ])/g, (_, sep: string, ch: string) => sep + ch.toUpperCase());
  }).join(' ');
}

/** "Food & Dining" -> "Food and dining", "OTHER EXPENSES" -> "Other expenses", "family" -> "Family". Acronyms kept. */
export function categoryLabel(name: string | null | undefined): string {
  const clean = (name ?? '').replace(/\s*&\s*/g, ' and ').replace(/\s+/g, ' ').trim();
  if (!clean) return '';
  return clean.split(' ').map((word, i) => {
    if (isAcronym(word)) return word;
    const lower = word.toLowerCase();
    return i === 0 ? lower.charAt(0).toUpperCase() + lower.slice(1) : lower;
  }).join(' ');
}
