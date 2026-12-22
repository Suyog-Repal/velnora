import { SELF, type PartyAmounts } from './splitMath.ts';

/** Plain text works in WhatsApp and the system share sheet without sending contact data automatically. */
export function splitShareMessage(input: {
  title: string; totalPaise: number; date: string; groupName?: string | null;
  planned?: boolean; payerId: string; payerIds?: string[]; rows: Pick<PartyAmounts, 'party' | 'sharePaise'>[];
  nameOf: (id: string) => string; money: (paise: number) => string;
}): string {
  const lines = [input.title, input.money(input.totalPaise), input.planned ? `Planned payment: ${input.date}` : `Paid: ${input.date}`];
  if (input.groupName) lines.push(`Group: ${input.groupName}`);
  lines.push(`${input.planned ? 'Will be paid by' : 'Paid by'}: ${(input.payerIds?.length ? input.payerIds : [input.payerId]).map((id) => id === SELF ? 'You' : input.nameOf(id)).join(' and ')}`, '', 'Who owes what');
  for (const row of input.rows) lines.push(`${row.party === SELF ? 'You' : input.nameOf(row.party)}: ${input.money(row.sharePaise)}`);
  if (input.planned) lines.push('', 'Payment is planned; balances will update after it is marked paid.');
  return lines.join('\n');
}
