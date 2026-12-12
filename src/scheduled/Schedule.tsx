import { memo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { ChevronRight, TrendingDown } from 'lucide-react-native';
import { palette, radius, space } from '../../theme';
import { type } from '../../typography';
import type { AccountView } from '../services/accountService';
import { addDays } from '../investments/schedule';
import type { Colors } from '../ui/common';
import { AmountText, cardSurface, StatusChip } from '../ui/display';
import { amountDisplay } from '../ui/displayModel';
import { AccountChoice, Bank, bankText, Page, PaymentIcon, s, shortDate } from './controls';
import { forecast, type Occurrence } from './model';

const PaymentRow = memo(function PaymentRow({ item, colors, account, today, open, first }: {
  item: Occurrence; colors: Colors; account?: AccountView; today: string; open: () => void; first: boolean;
}) {
  return <Pressable onPress={open} accessibilityRole="button" accessibilityHint={item.sip ? 'Open Investments' : 'Open payment details'}
    style={[s.line, { borderTopWidth: first ? 0 : StyleSheet.hairlineWidth, borderColor: colors.border }]}>
    <PaymentIcon item={item} />
    <View style={[s.fill, { gap: 3 }]}>
      <Text style={[s.title, { color: colors.text }]}>{item.name}</Text>
      <Text style={[type.caption, { color: colors.muted }]}>{shortDate(item.due)} · {item.sip ? 'SIP · Read only' : item.monthly ? 'Bill · Monthly' : 'One-time'}</Text>
      {account && <Bank account={account} colors={colors} small />}
      {!account && !!item.account_id && <Text style={[type.caption, { color: palette.amber }]}>Account unavailable</Text>}
    </View>
    <View style={{ maxWidth: '40%', alignItems: 'flex-end', gap: 4 }}>
      <AmountText colors={colors} paise={item.amount} sign="plain" muted={!!item.paid_at} style={type.bodyStrong} />
      {item.paid_at ? <StatusChip label="Paid" tone="success" colors={colors} /> :
        item.due <= today ? <StatusChip label={item.due === today ? 'Due today' : 'Overdue'} colors={colors} tone={item.due === today ? 'warning' : 'danger'} /> : null}
    </View>
  </Pressable>;
});

export function Schedule({ colors, accounts, items, today, back, add, open, showForecast, message }: {
  colors: Colors; accounts: AccountView[]; items: Occurrence[]; today: string; back: () => void; add: () => void;
  open: (item: Occurrence) => void; showForecast: (bank: string) => void; message: string;
}) {
  const [filter, setFilter] = useState('');
  const bank = accounts.find(a => a.id === filter);
  const end = addDays(today, 29);
  const visible = items.filter(p => !bank || p.account_id === bank.id);
  const upcoming = visible.filter(p => !p.paid_at && p.due >= today && p.due <= end);
  const overdue = visible.filter(p => !p.paid_at && p.due < today);
  const later = visible.filter(p => !p.paid_at && p.due > end);
  const paid = visible.filter(p => !!p.paid_at).reverse();
  const total = upcoming.reduce((sum, p) => sum + p.amount, 0);
  const now = new Date();
  const warnings = (bank ? [bank] : accounts).flatMap(a => {
    const result = forecast(a.id, a.balance, upcoming, now);
    return result.state === 'ready' && result.low.balance < 0 ? [{ account: a, low: result.low }] : [];
  });
  const rows = (list: Occurrence[]) => <View style={[cardSurface(colors), { paddingHorizontal: 12 }]}>
    {list.map((p, index) => <PaymentRow key={p.id} item={p} colors={colors} today={today} first={index === 0}
      account={accounts.find(a => a.id === p.account_id)} open={() => open(p)} />)}
  </View>;
  const heading = [type.cardTitle, { color: colors.text }];
  const caption = [type.body, { color: colors.muted }];
  const white = palette.onNavy;
  return <Page title="Scheduled Payments" colors={colors} back={back}
    action={items.length ? '+ Add scheduled payment' : '+ Schedule your first payment'} onAction={add}>
    {!!message && <Text accessibilityLiveRegion="polite" style={[type.caption, { color: palette.report }]}>{message}</Text>}
    {!items.length ? <View style={{ flex: 1, justifyContent: 'center', gap: 14, paddingHorizontal: 12, alignItems: 'center' }}>
      <PaymentIcon />
      <Text style={[type.heading, { color: colors.text, textAlign: 'center' }]}>No payments scheduled yet</Text>
      <Text style={[...caption, { textAlign: 'center' }]}>Add a bill, a recharge, or another upcoming payment to see when it will affect your bank balance.</Text>
      <Text style={[type.caption, { color: palette.report, backgroundColor: palette.emeraldSoft, borderRadius: radius.md, padding: 14, textAlign: 'center' }]}>
        Money someone owes you still belongs in Expected Payments.
      </Text>
    </View> : <>
      <View style={{ backgroundColor: palette.purpleHeroStart, borderRadius: radius.lg, overflow: 'hidden', padding: space.lg, gap: 6 }}>
        <View pointerEvents="none" style={StyleSheet.absoluteFill}>
          <Svg width="100%" height="100%">
            <Defs><LinearGradient id="outflow" x1="0%" y1="0%" x2="100%" y2="100%">
              <Stop offset="0%" stopColor={palette.purpleHeroStart} /><Stop offset="100%" stopColor={palette.purpleFill} />
            </LinearGradient></Defs>
            <Rect width="100%" height="100%" fill="url(#outflow)" />
          </Svg>
        </View>
        <View style={[s.row, { justifyContent: 'space-between', flexWrap: 'wrap' }]}>
          <Text style={{ color: white, fontSize: 13 }}>Next 30 days · {shortDate(today)}–{shortDate(end)}</Text>
          {bank && <Bank small light colors={colors} account={bank} />}
        </View>
        <AmountText fit colors={colors} sign="plain" style={{ ...type.display, color: white }} paise={total} />
        <Text style={{ color: white, fontSize: 13 }}>Scheduled outflows · {upcoming.length} payment{upcoming.length === 1 ? '' : 's'}</Text>
      </View>
      {warnings.map(({ account, low }) => <Pressable accessibilityRole="button" key={account.id} onPress={() => showForecast(account.id)}
        style={[s.row, { backgroundColor: palette.warningBg, borderRadius: radius.md, padding: 14, minHeight: 48 }]}>
        <Text style={[s.label, s.fill, { color: palette.amber }]}>{bankText(account, true)} {low.id === 'start' ? 'is already' : 'may be'} {amountDisplay(-low.balance, 'plain').text} short{low.id === 'start' ? '' : ' on ' + shortDate(low.due)}</Text>
        <ChevronRight size={18} color={palette.amber} />
      </Pressable>)}
      {!!accounts.length && <Pressable accessibilityRole="button" onPress={() => showForecast(bank?.id ?? warnings[0]?.account.id ?? accounts[0].id)}
        style={[s.row, { minHeight: 44, paddingHorizontal: 4 }]}>
        <TrendingDown color={palette.report} size={18} />
        <Text style={[s.title, s.fill, { color: palette.report }]}>Balance forecast</Text><ChevronRight color={palette.report} size={19} />
      </Pressable>}
      {!accounts.length && <Text style={caption}>Add a bank account in Accounts and balances to see a forecast.</Text>}
      <View style={[s.row, { justifyContent: 'space-between' }]}>
        <Text style={heading}>Upcoming</Text>
        {!!accounts.length && <AccountChoice mode="filter" accounts={accounts} colors={colors} value={bank?.id ?? ''} onChange={setFilter} />}
      </View>
      {upcoming.length ? rows(upcoming) : <Text style={caption}>No payments due in the next 30 days.</Text>}
      {!!overdue.length && <><Text style={heading}>Overdue</Text>{rows(overdue)}</>}
      {!!later.length && <><Text style={heading}>Coming up later</Text>{rows(later)}</>}
      <Text style={heading}>Paid</Text>
      {paid.length ? rows(paid) : <Text style={caption}>Completed payments appear here.</Text>}
    </>}
  </Page>;
}
