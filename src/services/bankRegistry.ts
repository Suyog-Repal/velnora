/**
 * The bank registry: one entry per supported bank, with a stable key, its display name, a colour for the monogram badge,
 * the SMS sender ids it uses and the names people (and Velnora's own parser) write for it. Pure data and pure functions,
 * so it is unit-tested and shared by the UI, the account screens and SMS balance capture.
 *
 * - `ledgerName` is the exact bank name the SMS parser already stamps on transactions (transactionParser.ts). Accounts
 *   created from the registry use it, so a hand-added account and the one learned from messages are the same account.
 * - Colours are only for the initials badge. They are not logos, and no logo is drawn here: real logo files are bundled
 *   separately (assets/banks/<key>.png, see bankLogoAssets.ts) and the badge is the fallback when a file is missing.
 * - Sender patterns run on the cleaned sender label ("AX-HDFCBK-S" -> "HDFCBK"). For banks the parser does not know yet
 *   they are conservative, best-effort DLT headers: a missed sender only falls back to the name in the message text.
 * - A payment app is never a bank. "Paytm" alone is the app; only "Paytm Payments Bank" is the bank.
 */

export type BankKey =
  | 'sbi' | 'bob' | 'hdfc' | 'icici' | 'axis' | 'kotak' | 'pnb' | 'canara' | 'union' | 'boi' | 'indian' | 'idbi'
  | 'idfc' | 'yes' | 'indusind' | 'federal' | 'bandhan' | 'uco' | 'central' | 'iob' | 'ippb' | 'paytm' | 'au' | 'generic';

export interface BankInfo {
  key: BankKey;
  /** Full display name. */
  name: string;
  /** Short name for tight rows. */
  short: string;
  /** Name written on transactions and account profiles (matches the SMS parser where it knows the bank). */
  ledgerName: string;
  /** 1 to 4 letters shown on the badge when there is no logo file. */
  monogram: string;
  /** Badge background (#RRGGBB). */
  color: string;
  /** Sender ids, tested against the cleaned sender label. */
  senders: RegExp[];
  /** Names and abbreviations people write for this bank (lowercase, single spaces). */
  aliases: string[];
}

export const GENERIC_BANK_KEY: BankKey = 'generic';

export const BANKS: readonly BankInfo[] = [
  { key: 'sbi', name: 'State Bank of India', short: 'SBI', ledgerName: 'SBI', monogram: 'SBI', color: '#2D5BA9',
    senders: [/^SBI|SBIINB|SBIUPI|SBIPSG|ATMSBI|CBSSBI/i], aliases: ['state bank of india', 'state bank', 'sbi'] },
  { key: 'bob', name: 'Bank of Baroda', short: 'Bank of Baroda', ledgerName: 'Bank of Baroda', monogram: 'BOB', color: '#E8641F',
    senders: [/BOBTXN|BOBSMS|^BOB/i], aliases: ['bank of baroda', 'baroda', 'bob'] },
  { key: 'hdfc', name: 'HDFC Bank', short: 'HDFC', ledgerName: 'HDFC Bank', monogram: 'HDFC', color: '#0B4C8C',
    senders: [/HDFC/i], aliases: ['hdfc bank', 'hdfc'] },
  { key: 'icici', name: 'ICICI Bank', short: 'ICICI', ledgerName: 'ICICI Bank', monogram: 'IC', color: '#A8292F',
    senders: [/ICICI/i], aliases: ['icici bank', 'icici'] },
  { key: 'axis', name: 'Axis Bank', short: 'Axis', ledgerName: 'Axis Bank', monogram: 'AX', color: '#8E1B4B',
    senders: [/AXIS/i], aliases: ['axis bank', 'axis'] },
  { key: 'kotak', name: 'Kotak Mahindra Bank', short: 'Kotak', ledgerName: 'Kotak Bank', monogram: 'K', color: '#D72630',
    senders: [/KOTAK/i], aliases: ['kotak mahindra bank', 'kotak bank', 'kotak'] },
  { key: 'pnb', name: 'Punjab National Bank', short: 'PNB', ledgerName: 'PNB', monogram: 'PNB', color: '#9A1B3F',
    senders: [/^PNB|PNBSMS/i], aliases: ['punjab national bank', 'pnb'] },
  { key: 'canara', name: 'Canara Bank', short: 'Canara', ledgerName: 'Canara Bank', monogram: 'CB', color: '#0A86C7',
    senders: [/CANBNK|CANARA/i], aliases: ['canara bank', 'canara'] },
  { key: 'union', name: 'Union Bank of India', short: 'Union Bank', ledgerName: 'Union Bank', monogram: 'UBI', color: '#C8232C',
    senders: [/UNIONB/i], aliases: ['union bank of india', 'union bank', 'ubi'] },
  { key: 'boi', name: 'Bank of India', short: 'Bank of India', ledgerName: 'Bank of India', monogram: 'BOI', color: '#E07A1F',
    senders: [/^BOIIND|^BOISMS/i], aliases: ['bank of india', 'boi'] },
  { key: 'indian', name: 'Indian Bank', short: 'Indian Bank', ledgerName: 'Indian Bank', monogram: 'IB', color: '#23408E',
    senders: [/^INDBNK/i], aliases: ['indian bank'] },
  { key: 'idbi', name: 'IDBI Bank', short: 'IDBI', ledgerName: 'IDBI Bank', monogram: 'IDBI', color: '#0B7A64',
    senders: [/^IDBIBK|^IDBI/i], aliases: ['idbi bank', 'idbi'] },
  { key: 'idfc', name: 'IDFC First Bank', short: 'IDFC First', ledgerName: 'IDFC First Bank', monogram: 'IDFC', color: '#8F1D27',
    senders: [/IDFC/i], aliases: ['idfc first bank', 'idfc first', 'idfc bank', 'idfc'] },
  { key: 'yes', name: 'Yes Bank', short: 'Yes Bank', ledgerName: 'Yes Bank', monogram: 'YES', color: '#0A4F8C',
    senders: [/YESBNK|YESBANK/i], aliases: ['yes bank'] },
  { key: 'indusind', name: 'IndusInd Bank', short: 'IndusInd', ledgerName: 'IndusInd Bank', monogram: 'IIB', color: '#7E1F3E',
    senders: [/INDUSB/i], aliases: ['indusind bank', 'indusind'] },
  { key: 'federal', name: 'Federal Bank', short: 'Federal', ledgerName: 'Federal Bank', monogram: 'FB', color: '#1D4F91',
    senders: [/FEDBNK|FEDERAL/i], aliases: ['federal bank'] },
  { key: 'bandhan', name: 'Bandhan Bank', short: 'Bandhan', ledgerName: 'Bandhan Bank', monogram: 'BB', color: '#C4213A',
    senders: [/^BANDHN|^BANDHAN/i], aliases: ['bandhan bank', 'bandhan'] },
  { key: 'uco', name: 'UCO Bank', short: 'UCO', ledgerName: 'UCO Bank', monogram: 'UCO', color: '#1F4E9E',
    senders: [/^UCOBNK|^UCOBANK/i], aliases: ['uco bank', 'uco'] },
  { key: 'central', name: 'Central Bank of India', short: 'Central Bank', ledgerName: 'Central Bank of India', monogram: 'CBI', color: '#B8202A',
    senders: [/^CENTBK|^CBOISM/i], aliases: ['central bank of india', 'central bank'] },
  { key: 'iob', name: 'Indian Overseas Bank', short: 'IOB', ledgerName: 'Indian Overseas Bank', monogram: 'IOB', color: '#0F4C97',
    senders: [/^IOBBNK|^IOBCHN|^IOBSMS/i], aliases: ['indian overseas bank', 'iob'] },
  { key: 'ippb', name: 'India Post Payments Bank', short: 'IPPB', ledgerName: 'India Post Payments Bank', monogram: 'IPPB', color: '#C9271D',
    senders: [/^IPPB|^IPBMSG/i], aliases: ['india post payments bank', 'india post payment bank', 'ippb'] },
  { key: 'paytm', name: 'Paytm Payments Bank', short: 'Paytm Bank', ledgerName: 'Paytm Payments Bank', monogram: 'PPB', color: '#0A7FB8',
    senders: [/^PYTMBK|^PAYTMB/i], aliases: ['paytm payments bank', 'paytm payment bank', 'ppbl'] },
  { key: 'au', name: 'AU Small Finance Bank', short: 'AU Bank', ledgerName: 'AU Small Finance Bank', monogram: 'AU', color: '#6D2077',
    senders: [/^AUBANK|^AUSFB/i], aliases: ['au small finance bank', 'au small finance', 'au bank', 'au sfb', 'au'] },
  { key: 'generic', name: 'Other bank', short: 'Bank', ledgerName: 'Bank', monogram: '', color: '#64748B', senders: [], aliases: [] },
];

const BY_KEY = new Map<string, BankInfo>(BANKS.map((b) => [b.key, b]));

/** Registry entries a person can pick (everything except the generic placeholder), in a stable alphabetical order. */
export const PICKABLE_BANKS: readonly BankInfo[] = BANKS.filter((b) => b.key !== 'generic').slice().sort((a, b) => a.name.localeCompare(b.name));

export function bankByKey(key: string | null | undefined): BankInfo | null {
  return key ? BY_KEY.get(key) ?? null : null;
}

const normalize = (text: string): string => text.toLowerCase().replace(/[^a-z0-9& ]+/g, ' ').replace(/\s+/g, ' ').trim();

/**
 * The registry key for a bank name as a person or the parser wrote it, or null for a bank the registry does not know.
 * An exact alias wins. Otherwise the longest alias found inside the name wins (so "State Bank of India" is SBI, not
 * "Bank of India"); short aliases (under 4 letters, such as "au" or "sbi") only ever match exactly.
 */
export function resolveBankKey(name: string | null | undefined): BankKey | null {
  if (!name) return null;
  const text = normalize(name);
  if (!text) return null;
  let best: { key: BankKey; length: number } | null = null;
  for (const bank of BANKS) {
    for (const alias of bank.aliases) {
      if (text === alias) return bank.key;
      if (alias.length < 4) continue;
      if (` ${text} `.includes(` ${alias} `) && (!best || alias.length > best.length)) best = { key: bank.key, length: alias.length };
    }
    if (text === normalize(bank.ledgerName) && bank.key !== 'generic') return bank.key;
  }
  return best?.key ?? null;
}

/** "AX-HDFCBK-S" -> "HDFCBK" (same cleaning as the SMS parser). */
const cleanSender = (sender: string): string => sender.trim().replace(/^[A-Z]{2}-/i, '').replace(/-[A-Z]$/i, '').trim() || sender.trim();

/** The registry key for an SMS sender id, or null when the sender is not a known bank. */
export function bankKeyFromSender(sender: string | null | undefined): BankKey | null {
  if (!sender) return null;
  const label = cleanSender(sender);
  return BANKS.find((b) => b.senders.some((p) => p.test(label)))?.key ?? null;
}

const STOP_WORDS = new Set(['bank', 'of', 'the', 'ltd', 'limited', 'co', 'cooperative', 'co-operative', 'and', '&']);

/** Initials for a bank the registry does not know: the first letters of up to two meaningful words ("Saraswat Co-op Bank" -> "SC"). */
export function monogramFor(name: string | null | undefined): string {
  const words = (name ?? '').trim().split(/[\s.-]+/).filter(Boolean);
  const meaningful = words.filter((w) => !STOP_WORDS.has(w.toLowerCase()));
  const pick = (meaningful.length ? meaningful : words).slice(0, 2);
  const initials = pick.map((w) => w.charAt(0).toUpperCase()).join('').replace(/[^A-Z0-9]/g, '');
  return initials || '?';
}

const CUSTOM_COLORS = ['#475569', '#0F766E', '#7C3AED', '#B45309', '#0369A1', '#BE185D', '#4D7C0F', '#9F1239'];

/** A stable badge colour for a bank the registry does not know (same name, same colour, every time). */
export function colorFor(name: string | null | undefined): string {
  const text = normalize(name ?? '');
  let hash = 0;
  for (let i = 0; i < text.length; i += 1) hash = (hash * 31 + text.charCodeAt(i)) >>> 0;
  return text ? CUSTOM_COLORS[hash % CUSTOM_COLORS.length] : BY_KEY.get('generic')!.color;
}

export interface BankIdentity {
  /** Registry key, or null for a custom bank (and for an account with no bank name at all). */
  key: BankKey | null;
  /** What to call it on screen. */
  name: string;
  monogram: string;
  color: string;
}

/**
 * Everything the UI needs to show an account's bank. A stored key wins (the person chose it); otherwise the name is
 * resolved through the registry; otherwise it is a custom bank with its own initials and colour.
 */
export function bankIdentity(bankKey: string | null | undefined, bankName: string | null | undefined): BankIdentity {
  const known = bankByKey(bankKey) ?? bankByKey(resolveBankKey(bankName));
  if (known && known.key !== 'generic') return { key: known.key, name: known.name, monogram: known.monogram, color: known.color };
  const name = bankName?.trim() || 'Unknown bank';
  return { key: null, name, monogram: bankName?.trim() ? monogramFor(bankName) : '', color: colorFor(bankName) };
}
