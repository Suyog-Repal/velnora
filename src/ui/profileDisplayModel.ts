import { createNameResolver, isVpaKey, normalizeMerchantKey } from '../services/payeeIdentity.ts';
import { categoryLabel, toTitleCase } from '../utils/format.ts';
import type { CategoryView } from '../services/categoryService.ts';
import type { MerchantAlias } from '../services/merchantAliasService.ts';
import { reservedCategories } from './transactionPresentation.ts';
import type { HealthRow } from '../services/captureHealth.ts';

export function groupCategories(categories: readonly CategoryView[], direction: CategoryView['type']) {
  const system = Object.values(reservedCategories);
  const selected = categories.filter((row) => row.type === direction);
  const reserved = (row: CategoryView) => direction === 'expense' && !row.isCustom && system.some((item) => item.id === row.id);
  const own = selected.filter((row) => row.isCustom);
  const defaults = selected.filter((row) => !row.isCustom && !reserved(row));
  const groups = own.length ? [{ title: 'Your categories · ' + own.length, rows: own, system: false }] : [];
  groups.push({ title: 'Default', rows: defaults, system: false });
  if (direction === 'expense') groups.push({ title: 'System', system: true,
    rows: system.map((item) => selected.find((row) => row.id === item.id) ??
      { id: item.id, name: item.name, type: direction, icon: item.icon, color: item.color, isCustom: false }) });
  return groups;
}

export interface MerchantGroup {
  key: string; name: string; category: string | null; count: number;
  /** Names and UPI IDs shown under this one; `key` is the alias to unlink. */
  links: { key: string; text: string; upi: boolean }[];
  saved: boolean;
}

/**
 * The Merchant names list: one entry per payee with everything linked to it. Payees nothing is saved for appear only in a
 * search, so any of them can be renamed or linked from here.
 */
export function merchantGroups(aliases: readonly MerchantAlias[], payees: ReadonlyMap<string, { name: string; count: number }>, search: string): MerchantGroup[] {
  const resolver = createNameResolver(aliases);
  const groups = new Map<string, MerchantGroup>();
  for (const alias of aliases) {
    const shown = resolver.resolveName(alias.display_name);
    const key = normalizeMerchantKey(shown);
    const group = groups.get(key) ?? { key, name: toTitleCase(shown), category: null, count: payees.get(key)?.count ?? 0, links: [], saved: true };
    group.category ??= alias.category;
    if (alias.match_key !== key) group.links.push({ key: alias.match_key, text: isVpaKey(alias.match_key) ? alias.original_text : toTitleCase(alias.original_text), upi: isVpaKey(alias.match_key) });
    groups.set(key, group);
  }
  const query = search.trim().toLowerCase();
  if (query) for (const [key, payee] of payees) if (!groups.has(key)) groups.set(key, { key, name: toTitleCase(payee.name), category: null, count: payee.count, links: [], saved: false });
  return [...groups.values()]
    .filter((group) => [group.name, ...group.links.map((link) => link.text), group.category, group.category && categoryLabel(group.category)].some((value) => value?.toLowerCase().includes(query)))
    .sort((a, b) => Number(b.saved) - Number(a.saved) || a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

export function captureOverall(rows: readonly HealthRow[]) {
  const checks = rows.filter((row) => row.status === 'attention');
  const critical = checks.find((row) => row.id === 'sms_permission' || row.id === 'notification_access' || row.id === 'listener');
  if (critical) return { tone: 'danger', chip: 'Action needed', title: "Capture isn’t working", detail: critical.detail } as const;
  if (checks.length) return { tone: 'warning', chip: checks.length + ' to check', title: checks.length + ' ' + (checks.length === 1 ? 'thing' : 'things') + ' to check', detail: 'Everything else is working.' } as const;
  if (rows.some((row) => row.status === 'unknown' || row.status === 'off')) return { tone: 'neutral', chip: 'See status', title: 'Capture status', detail: '' } as const;
  return { tone: 'success', chip: 'All good', title: 'Everything is working', detail: '' } as const;
}

export const ACCOUNT_BALANCE_EXPLANATION = 'The total of the balances in Accounts & balances. Each starts from the balance you entered (or a bank SMS stated) and moves with every payment tagged to that bank since. Velnora never reads your bank, so it can differ from your real balance.';
