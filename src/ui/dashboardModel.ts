import type { BudgetProgress, BudgetState } from '../services/budgetService.ts';

export function flowProportions(income: number, spent: number) {
  const total = income + spent;
  return total > 0 ? { income: income / total, spent: spent / total } : null;
}

export function showChartTick(index: number, selected: number, regular: boolean, clearance = 1.5) {
  return index === selected || (regular && (selected < 0 || Math.abs(index - selected) > clearance));
}

export function toggleCategory(selected: string | null, category: string) {
  return selected === category ? null : category;
}

export function budgetBarPercent(used: number, limit: number) {
  return limit > 0 ? Math.round(used * 100 / limit) : 0;
}

export function summarizeBudgets(rows: BudgetProgress[], totalSpent: number) {
  const overall = rows.find((row) => row.budget.category === null);
  if (overall) return { overall: true, used: overall.spentPaise, limit: overall.budget.amount_paise,
    count: 1, state: overall.state, stateCount: 1, outside: 0 };
  const categories = rows.filter((row) => row.budget.category !== null);
  if (!categories.length) return null;
  const counts: Record<BudgetState, number> = { within: 0, near: 0, exceeded: 0 };
  const spending = new Map<string, number>();
  let limit = 0;
  for (const row of categories) {
    const key = row.budget.category!.toLowerCase();
    spending.set(key, Math.max(spending.get(key) ?? 0, row.spentPaise));
    limit += row.budget.amount_paise;
    counts[row.state]++;
  }
  const used = [...spending.values()].reduce((sum, amount) => sum + amount, 0);
  const state: BudgetState = counts.exceeded ? 'exceeded' : counts.near ? 'near' : 'within';
  return { overall: false, used, limit, count: categories.length, state, stateCount: counts[state],
    outside: Math.max(0, totalSpent - used) };
}

export function overviewAxis(largestPaise: number) {
  const largest = Math.max(100, largestPaise);
  const unit = 10 ** Math.floor(Math.log10(largest));
  const stops = [1, 2, 2.5, 4, 5, 6, 8, 10, 12.5];
  // The approved 580 → 600 example needs slightly less than 5% headroom.
  const expected = stops.find((stop) => stop * unit >= largest * 1.05);
  const tighter = stops.find((stop) => stop * unit >= largest * 1.03);
  const max = (tighter === 6 ? tighter : expected ?? 12.5) * unit;
  return { max, ticks: Array.from({ length: 5 }, (_, index) => index * max / 4) };
}
