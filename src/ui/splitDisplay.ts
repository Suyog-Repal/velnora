import { balancesWithMe, expenseDebts } from '../services/splitBalances.ts';
import type { PartyAmounts } from '../services/splitMath.ts';

export function friendExpenseEffect(rows: PartyAmounts[], friendId: string): number {
  return balancesWithMe(expenseDebts(rows)).get(friendId) ?? 0;
}
