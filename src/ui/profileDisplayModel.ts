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

export function merchantDisplayRows(rows: readonly MerchantAlias[], search: string) {
  const query = search.trim().toLowerCase();
  return rows.map((row) => {
    const name = toTitleCase(row.display_name);
    const original = toTitleCase(row.original_text);
    return { ...row, name, renamedFrom: original.toLowerCase() !== name.toLowerCase() ? original : '' };
  }).filter((row) => [row.name, row.renamedFrom, row.category, categoryLabel(row.category)].some((value) => value?.toLowerCase().includes(query)))
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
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
