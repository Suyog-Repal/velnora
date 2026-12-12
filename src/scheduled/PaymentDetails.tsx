import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Check, Link2 } from 'lucide-react-native';
import { palette, radius } from '../../theme';
import { type } from '../../typography';
import type { AccountView } from '../services/accountService';
import type { Scope } from '../services/categoryService';
import { addDays } from '../investments/schedule';
import { formatDisplayDate, localYmd } from '../services/dateUtils';
import { getServiceDb } from '../services/transactionService';
import type { Colors } from '../ui/common';
import { AmountText, cardSurface, PillButton, StatusChip } from '../ui/display';
import { categoryLabel, toTitleCase } from '../utils/format';
import { Bank, Page, PaymentIcon, s } from './controls';
import type { Occurrence } from './model';
import { markPaid, matchingDebits, type Debit } from './service';

export function PaymentDetails({ colors, item, account, scope, back, edit, done }: {
  colors: Colors; item: Occurrence; account?: AccountView; scope: Scope;
  back: () => void; edit: () => void; done: () => void;
}) {
  const [paying, setPaying] = useState(false);
  const [debits, setDebits] = useState<Debit[] | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  useEffect(() => {
    if (!paying) return;
    let live = true;
    matchingDebits(getServiceDb(), scope, item).then(list => { if (live) setDebits(list); })
      .catch(() => { if (live) setError('Could not load debits. Reopen this payment to try again.'); });
    return () => { live = false; };
  }, [scope, item, paying]);
  const confirm = async () => {
    if (lock.current || !chosen) return;
    lock.current = true;
    setBusy(true);
    try {
      await markPaid(getServiceDb(), scope, item, chosen === 'manual' ? null : chosen);
      done();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Unable to mark as paid.');
      setBusy(false);
      lock.current = false;
    }
  };
  const today = localYmd();
  const status = item.paid_at ? 'Paid' : item.due < today ? 'Overdue' : item.due === today ? 'Due today' : 'Upcoming';
  return <Page key={String(paying)} title={paying ? 'Mark as paid' : 'Payment details'} colors={colors}
    back={() => { if (!busy) { if (paying) setPaying(false); else back(); } }}
    action={item.paid_at ? undefined : paying ? chosen === 'manual' ? 'Mark paid without a debit' : 'Confirm payment' : 'Mark as paid'}
    disabled={busy || (paying && !chosen)} onAction={() => paying ? void confirm() : setPaying(true)}
    secondary={!item.paid_at && !paying && <PillButton label={item.historical ? 'Edit payment' : 'Edit schedule'} colors={colors} height={48} onPress={edit} />}>
    <View style={[cardSurface(colors), s.inset]}>
      <View style={[s.row, { justifyContent: 'space-between', marginBottom: 4 }]}>
        <PaymentIcon item={item} /><StatusChip label={status} colors={colors} tone={item.paid_at ? 'success' : item.due <= today ? 'warning' : 'accent'} />
      </View>
      <Text style={[type.cardTitle, { color: colors.text }]}>{item.name}</Text>
      <AmountText fit colors={colors} paise={item.amount} sign="plain" style={type.display} />
      <Text style={[type.body, { color: colors.muted }]}>Due · {formatDisplayDate(item.due)}</Text>
      {item.paid_at && <Text style={[type.caption, { color: colors.muted }]}>Marked paid {formatDisplayDate(localYmd(new Date(item.paid_at)))} · {item.transaction_id ? 'Linked to a recorded debit' : 'No ledger entry added'}</Text>}
    </View>
    {paying ? <>
      <Text style={[type.cardTitle, { color: colors.text }]}>Link a recorded debit</Text>
      <Text style={[type.caption, { color: colors.muted }]}>Choose an unlinked debit with the same amount{account ? ' and bank account' : ''}. This won’t record another expense.</Text>
      {debits === null && !error && <Text style={{ color: colors.muted }}>Checking transactions…</Text>}
      {debits?.length === 0 && <Text style={{ color: colors.muted }}>No matching debits found.</Text>}
      {debits?.map(t => <Pressable key={t.id} accessibilityRole="radio" accessibilityState={{ checked: chosen === t.id }}
        onPress={() => setChosen(t.id)} style={[cardSurface(colors), s.inset, s.row, chosen === t.id && { borderColor: palette.report }]}>
        <Link2 color={palette.report} size={18} />
        <View style={s.fill}>
          <Text style={[s.title, { color: colors.text }]}>{toTitleCase(t.counterparty)}</Text>
          <Text style={[type.caption, { color: colors.muted }]}>{new Date(t.transaction_date).toLocaleString('en-IN')} · {t.bank_name ?? 'No bank'} {t.account_last4 && '··' + t.account_last4}</Text>
        </View>
        {chosen === t.id && <Check size={20} color={palette.report} />}
      </Pressable>)}
      <Pressable accessibilityRole="radio" accessibilityState={{ checked: chosen === 'manual' }} onPress={() => setChosen('manual')}
        style={[cardSurface(colors), s.inset, s.row, chosen === 'manual' && { borderColor: palette.report }]}>
        <View style={s.fill}><Text style={[s.title, { color: colors.text }]}>Mark paid without linking</Text>
          <Text style={[type.caption, { color: colors.muted }]}>Removes this payment from the forecast. No change to your recorded balance or spending.</Text></View>
        {chosen === 'manual' && <Check size={20} color={palette.report} />}
      </Pressable>
      {!!error && <Text accessibilityRole="alert" style={{ color: palette.expenseText }}>{error}</Text>}
    </> : <>
      <Text style={[type.cardTitle, { color: colors.text }]}>Schedule</Text>
      <View style={[cardSurface(colors), { paddingHorizontal: 14 }]}>
        {[
          ['Bank account', account ? <Bank colors={colors} account={account} /> : item.account_id ? 'Account unavailable' : 'Not linked'],
          ['Frequency', item.monthly ? 'Monthly' : 'Does not repeat'],
          ['Reminder', item.remind ? '1 day before · ' + formatDisplayDate(addDays(item.due, -1)) : 'Off'],
          ...(item.category ? [['Category', categoryLabel(item.category)]] : []),
        ].map(([label, value], index) => <View key={String(label)} style={[s.line, { borderTopWidth: index ? StyleSheet.hairlineWidth : 0, borderColor: colors.border }]}>
          <Text style={[s.title, { color: colors.text, flex: 1 }]}>{label}</Text>
          <View style={{ flex: 1.5, alignItems: 'flex-end' }}>{typeof value === 'string' ?
            <Text style={{ color: colors.text, textAlign: 'right' }}>{value}</Text> : value}</View>
        </View>)}
      </View>
      {!item.paid_at && <Text style={[type.body, { color: palette.report, backgroundColor: palette.emeraldSoft, padding: 12, borderRadius: radius.md }]}>
        Already paid? Link the recorded transaction to avoid entering it twice.
      </Text>}
    </>}
  </Page>;
}
