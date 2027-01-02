/**
 * Who a payment was to or from, as the person names them. Pure (no database, no React), so every rule is tested.
 *
 * The ledger always keeps the name the bank sent. A saved alias only says "show this name as that one", and names that lead
 * to the same preferred name are one identity. Nothing is rewritten or merged, so removing an alias undoes it completely,
 * and it applies to past and future payments alike.
 */

/**
 * Conservative merchant identity: case, repeated whitespace and surrounding punctuation are ignored; nothing else.
 * No fuzzy/substring matching, so "SPJIMR MESS" never merges with "SPJIMR MESS 2" or "SPJ MESS".
 */
export function normalizeMerchantKey(text: string): string {
  return (text ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}\s&'./-]+/gu, ' ').replace(/\s+/g, ' ').replace(/^[\s.\-/']+|[\s.\-/']+$/g, '').trim();
}

const VPA = 'vpa:';
/** Key of an alias that recognises a UPI ID. A name key never contains ":", so the two cannot be confused. */
export const vpaKey = (vpa: string): string => VPA + vpa.trim().toLowerCase();
export const isVpaKey = (key: string): boolean => key.startsWith(VPA);

export interface AliasLink { match_key: string; original_text: string; display_name: string; category: string | null }

/** The stored fields that say who a transaction was with. */
export interface NamedRow {
  counterparty: string;
  /** The bank's own name, kept when the person renamed just this transaction. */
  original_counterparty?: string | null;
  payee_vpa?: string | null;
}

/** Added when a row is shown; never stored and never synced. */
export interface ShownName {
  /** The name on the bank record, when another one is shown. */
  source_name?: string;
  /** Every name linked to this identity, for search. */
  linked_names?: string[];
}

/**
 * The stored fields for "this transaction only": the bank's name is kept beside the new one. Going back to the bank's name
 * clears that, unless a saved alias would then rename the row again (the person is saying the alias is wrong here).
 */
export function renameOne(row: NamedRow & { capture_source?: string | null }, name: string, resolver: NameResolver): { counterparty: string; original_counterparty: string | null } {
  const next = name.trim();
  const typed = !row.original_counterparty && row.capture_source === 'manual';
  const bank = typed ? next : row.original_counterparty ?? row.counterparty;
  if (!samePayee(bank, next)) return { counterparty: next, original_counterparty: bank };
  const plain = { counterparty: next, payee_vpa: row.payee_vpa };
  return { counterparty: next, original_counterparty: samePayee(resolver.resolve(plain), next) ? null : bank };
}

export interface NameResolver {
  /** The preferred name for a plain name (an expected payment, a typed name). */
  resolveName(name: string): string;
  /** The preferred name for a stored transaction. */
  resolve(row: NamedRow): string;
  /** The category the person saved for this payee, if any. */
  categoryOf(row: NamedRow): string | null;
  /** Names and UPI IDs linked to the identity with this preferred name. */
  linkedTo(name: string): string[];
  show<T extends NamedRow>(row: T): T & ShownName;
}

export const samePayee = (a: string, b: string): boolean => normalizeMerchantKey(a) === normalizeMerchantKey(b);

export function createNameResolver(aliases: readonly AliasLink[]): NameResolver {
  const byKey = new Map(aliases.map((a) => [a.match_key, a]));

  /** Aliases can arrive from two devices as A -> B and B -> C, so links are followed; a loop stops where it began. */
  const follow = (start: AliasLink): string => {
    const seen = new Set([start.match_key]);
    let name = start.display_name;
    for (;;) {
      const key = normalizeMerchantKey(name);
      const next = byKey.get(key);
      if (!next || seen.has(key)) return name;
      seen.add(key); name = next.display_name;
    }
  };

  const links = new Map<string, { texts: string[]; vpas: Set<string> }>();
  for (const a of aliases) {
    const key = normalizeMerchantKey(follow(a));
    const group = links.get(key) ?? { texts: [], vpas: new Set<string>() };
    if (a.match_key !== key) group.texts.push(a.original_text);
    if (isVpaKey(a.match_key)) group.vpas.add(a.match_key);
    links.set(key, group);
  }

  const resolveName = (name: string): string => {
    const alias = byKey.get(normalizeMerchantKey(name));
    return alias ? follow(alias) : name;
  };

  /** The alias that speaks for this row: its UPI ID first, then its name, or none. */
  const aliasFor = (row: NamedRow): AliasLink | undefined => {
    const byVpa = row.payee_vpa && !row.original_counterparty ? byKey.get(vpaKey(row.payee_vpa)) : undefined;
    if (byVpa) return byVpa;
    const byName = byKey.get(normalizeMerchantKey(row.counterparty));
    // The same name with a UPI ID other than the ones confirmed for that payee may be somebody else: leave it alone.
    if (byName && row.payee_vpa && !row.original_counterparty && !samePayee(row.counterparty, follow(byName))
      && links.get(normalizeMerchantKey(follow(byName)))?.vpas.size) return undefined;
    return byName;
  };

  const resolve = (row: NamedRow): string => {
    // Renamed back to the bank's own name for this payment only: the person said the alias is wrong here.
    if (row.original_counterparty && samePayee(row.original_counterparty, row.counterparty)) return row.counterparty;
    const alias = aliasFor(row);
    return alias ? follow(alias) : row.counterparty;
  };

  return {
    resolveName, resolve,
    categoryOf: (row) => {
      const alias = aliasFor(row);
      if (!alias || alias.category) return alias?.category ?? null;
      // Recognised by UPI ID, while the category was saved with the name.
      const byName = byKey.get(normalizeMerchantKey(row.counterparty));
      return byName && samePayee(follow(byName), follow(alias)) ? byName.category : null;
    },
    linkedTo: (name) => links.get(normalizeMerchantKey(name))?.texts ?? [],
    show: (row) => {
      const name = resolve(row);
      const source = row.original_counterparty ?? row.counterparty;
      const linked = links.get(normalizeMerchantKey(name))?.texts;
      const renamed = !samePayee(name, source);
      if (name === row.counterparty && !renamed && !linked?.length) return row;
      return { ...row, counterparty: name, ...(renamed ? { source_name: source } : {}), ...(linked?.length ? { linked_names: linked } : {}) };
    },
  };
}

/** True when the text occurs in the shown name's bank name or any name linked to it. `query` is already lower case. */
export const matchesLinkedName = (row: ShownName, query: string): boolean =>
  !!row.source_name?.toLowerCase().includes(query) || !!row.linked_names?.some((n) => n.toLowerCase().includes(query));

// ---------------------------------------------------------------------------------------------- possible duplicates

const words = (name: string) => normalizeMerchantKey(name).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

/**
 * Names that MIGHT be one payee: the same letters with different spacing, or a full name with a middle name left out
 * ("Aksh Khator" / "Aksh Amol Khator"). Only ever used to ask; a similar name is never proof.
 */
export function namesLookAlike(a: string, b: string): boolean {
  const x = words(a); const y = words(b);
  if (!x.length || !y.length) return false;
  if (x.join('') === y.join('')) return true;
  const [short, long] = x.length <= y.length ? [x, y] : [y, x];
  if (short.length < 2 || short[0] !== long[0] || short[short.length - 1] !== long[long.length - 1]) return false;
  let at = 0;
  for (const w of long) if (w === short[at]) at += 1;
  return at === short.length;
}

export interface PayeeSummary { name: string; count: number; vpas: string[]; phones: string[] }
export interface DuplicateSuggestion {
  a: PayeeSummary; b: PayeeSummary; key: string;
  reason: 'upi' | 'phone' | 'name';
  /** Why this one needs extra care, or null. */
  caution: string | null;
}

export const pairKey = (a: string, b: string): string => [normalizeMerchantKey(a), normalizeMerchantKey(b)].sort().join('|');

export function summarizePayees(rows: readonly (NamedRow & { merchant_phone?: string | null })[], resolver: NameResolver, skip: (name: string) => boolean): PayeeSummary[] {
  const map = new Map<string, { name: string; count: number; vpas: Set<string>; phones: Set<string> }>();
  for (const row of rows) {
    const name = resolver.resolve(row);
    const key = normalizeMerchantKey(name);
    if (!key || skip(name)) continue;
    const p = map.get(key) ?? { name, count: 0, vpas: new Set<string>(), phones: new Set<string>() };
    p.count += 1;
    if (row.payee_vpa && !row.original_counterparty) p.vpas.add(row.payee_vpa.toLowerCase());
    if (row.merchant_phone) p.phones.add(row.merchant_phone);
    map.set(key, p);
  }
  return [...map.values()].map((p) => ({ name: p.name, count: p.count, vpas: [...p.vpas], phones: [...p.phones] }));
}

/** Pairs worth asking about, strongest evidence first. Never links anything. */
export function suggestDuplicates(payees: readonly PayeeSummary[], dismissed: ReadonlySet<string>): DuplicateSuggestion[] {
  const found = new Map<string, DuplicateSuggestion>();
  const bucket = (keyOf: (p: PayeeSummary) => string[]) => {
    const groups = new Map<string, PayeeSummary[]>();
    for (const p of payees) for (const k of new Set(keyOf(p))) groups.set(k, [...(groups.get(k) ?? []), p]);
    return groups.values();
  };
  const add = (a: PayeeSummary, b: PayeeSummary, reason: DuplicateSuggestion['reason']) => {
    const key = pairKey(a.name, b.name);
    if (!dismissed.has(key) && !found.has(key)) found.set(key, { a, b, key, reason, caution: null });
  };
  const pairs = (group: PayeeSummary[], reason: DuplicateSuggestion['reason'], ok = (_a: PayeeSummary, _b: PayeeSummary) => true) => {
    for (let i = 0; i < group.length; i += 1) for (let j = i + 1; j < group.length; j += 1) if (ok(group[i], group[j])) add(group[i], group[j], reason);
  };
  for (const g of bucket((p) => p.vpas)) pairs(g, 'upi');
  for (const g of bucket((p) => p.phones)) pairs(g, 'phone');
  // Only names sharing a first word (or all their letters) can look alike, so the rest is never compared.
  for (const g of bucket((p) => { const w = words(p.name); return w.length ? [w[0], `=${w.join('')}`] : []; })) pairs(g, 'name', (a, b) => namesLookAlike(a.name, b.name));

  const list = [...found.values()];
  const byName = new Map<string, number>();
  for (const s of list) if (s.reason === 'name') for (const p of [s.a, s.b]) byName.set(p.name, (byName.get(p.name) ?? 0) + 1);
  for (const s of list) {
    if (s.reason !== 'name') continue;
    if (s.a.vpas.length && s.b.vpas.length) s.caution = 'They use different UPI IDs, so they may be different people.';
    else if (byName.get(s.a.name)! > 1 || byName.get(s.b.name)! > 1) s.caution = 'This name fits more than one person. Link only if you are sure.';
  }
  const rank = { upi: 0, phone: 1, name: 2 };
  return list.sort((x, y) => rank[x.reason] - rank[y.reason] || (y.a.count + y.b.count) - (x.a.count + x.b.count) || x.key.localeCompare(y.key));
}

/**
 * Existing payees to offer while a name is typed, so the same one is picked instead of a second one being created.
 * Typing a linked name ("Ramesh") offers the payee it belongs to.
 */
export function matchPayees(query: string, known: readonly { name: string; linked?: readonly string[] }[]): string[] {
  const key = normalizeMerchantKey(query);
  const has = (text: string) => normalizeMerchantKey(text).includes(key);
  return known.filter((p) => !key || has(p.name) || p.linked?.some(has) || namesLookAlike(query, p.name)).map((p) => p.name);
}

/** The distinct payees of shown transactions, in the order given. */
export function knownPayees(rows: readonly (Pick<NamedRow, 'counterparty'> & ShownName)[]): { name: string; linked?: string[] }[] {
  const map = new Map<string, { name: string; linked?: string[] }>();
  for (const row of rows) {
    const key = normalizeMerchantKey(row.counterparty);
    if (key && !map.has(key)) map.set(key, { name: row.counterparty, linked: row.linked_names });
  }
  return [...map.values()];
}
