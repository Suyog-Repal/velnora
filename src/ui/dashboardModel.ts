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
  return { used, limit, count: categories.length, state, stateCount: counts[state],
    outside: Math.max(0, totalSpent - used) };
}
