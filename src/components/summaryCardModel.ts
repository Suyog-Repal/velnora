import { formatMinor } from '../ui/currency.ts';
import { signedAmount } from './transactionRowModel.ts';

export function summaryAmount(paise: number, kind: 'net' | 'received' | 'paid', hidden: boolean) {
  const positive = kind !== 'paid' && paise > 0;
  const direction = kind === 'net' ? (paise < 0 ? 'expense' : null) : kind === 'received' ? 'income' : 'expense';
  const text = hidden ? '••••••' : paise && direction ? signedAmount(direction, paise) : formatMinor(paise);
  return { text, tone: positive ? 'income' : 'neutral' };
}

export function netCaption(paise: number): string {
  return paise > 0 ? 'You received more' : paise < 0 ? 'You paid more' : 'All settled';
}

export function transactionCount(count: number): string {
  return `${count} transaction${count === 1 ? '' : 's'}`;
}
