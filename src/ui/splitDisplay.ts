import { balancesWithMe, expenseDebts } from '../services/splitBalances.ts';
import { SELF, type PartyAmounts } from '../services/splitMath.ts';

export function friendExpenseEffect(rows: PartyAmounts[], friendId: string): number {
  return balancesWithMe(expenseDebts(rows)).get(friendId) ?? 0;
}

export function splitResultLines(
  payer: string, shares: { party: string; sharePaise: number | null }[], nameOf: (id: string) => string, money: (paise: number) => string,
): { label: string; received: boolean }[] {
  if (payer !== SELF) {
    const mine = shares.find((row) => row.party === SELF)?.sharePaise ?? 0;
    return mine > 0 ? [{ label: 'You owe ' + nameOf(payer) + ' ' + money(mine), received: false }] : [];
  }
  const owed = shares.filter((row) => row.party !== SELF && (row.sharePaise ?? 0) > 0);
  if (owed.length > 2) return [{ label: owed.length + ' people owe you ' + money(owed.reduce((sum, row) => sum + (row.sharePaise ?? 0), 0)), received: true }];
  return owed.map((row) => ({ label: nameOf(row.party) + ' owes you ' + money(row.sharePaise ?? 0), received: true }));
}
