import { useState } from 'react';
import { Text, View } from 'react-native';
import { palette, radius } from '../../theme';
import { type } from '../../typography';
import { addDays } from '../investments/schedule';
import type { AccountView } from '../services/accountService';
import { localYmd } from '../services/dateUtils';
import { DateField } from '../ui/CalendarDatePicker';
import type { Colors } from '../ui/common';
import { AmountText, cardSurface, PillButton } from '../ui/display';
import { amountDisplay } from '../ui/displayModel';
import { AccountChoice, Choice, Page, s, shortDate } from './controls';
import { forecast, type Forecast, type Occurrence } from './model';

function Low({ colors, result, title }: { colors: Colors; result: Forecast; title: string }) {
  if (result.state !== 'ready') return <View style={[s.inset, { backgroundColor: palette.warningBg, borderRadius: radius.lg }]}>
    <Text style={[type.bodyStrong, { color: palette.amber }]}>{result.state === 'stale' ? 'Balance out of date' : 'Balance unavailable'}</Text>
    <Text style={[type.caption, { color: palette.amber }]}>Update this account’s balance in Accounts and balances to see an estimate.</Text>
  </View>;
  const { low, shortfall } = result;
  const color = shortfall ? palette.amber : palette.report;
  return <View style={[s.inset, { backgroundColor: shortfall ? palette.warningBg : palette.emeraldSoft, borderRadius: radius.lg }]}>
    <Text style={[s.label, { color }]}>{title}</Text>
    <AmountText fit paise={low.balance} colors={colors} sign="plain" style={{ ...type.display, color: low.balance < 0 ? palette.expenseText : colors.text }} />
    <Text style={[s.title, { color }]}>{shortDate(low.due)} · {low.id === 'start' ? low.name : 'After ' + low.name}</Text>
    {shortfall && shortfall !== low && <Text style={[type.caption, { color }]}>First shortfall · {shortDate(shortfall.due)} · {shortfall.name}</Text>}
  </View>;
}

export function BalanceForecast({ accounts, items, initial, colors, back, manage }: {
  accounts: AccountView[]; items: Occurrence[]; initial: string; colors: Colors; back: () => void; manage: () => void;
}) {
  const [bank, setBank] = useState(initial);
  const [preview, setPreview] = useState<{ id: string; due: string } | null>(null);
  const account = accounts.find(a => a.id === bank);
  const now = new Date();
  const today = localYmd(now);
  const result = forecast(bank, account?.balance ?? null, items, now);
  const sips = result.state === 'ready' ? result.points.filter(p => p.sip) : [];
  const sip = sips.find(p => p.id === preview?.id);
  const previewing = !!(sip && preview);
  const proposed = previewing && preview.due && preview.due !== sip.due
    ? forecast(bank, account?.balance ?? null, items, now, [], preview) : null;
  const startPreview = (id: string) => setPreview({ id, due: '' });
  return <Page colors={colors} title={previewing ? 'Preview a different SIP date' : 'Balance forecast'}
    back={previewing ? () => setPreview(null) : back}
    action={previewing ? 'Back to forecast' : sips.length ? 'Preview a different SIP date' : undefined}
    onAction={previewing ? () => setPreview(null) : () => startPreview(sips[0].id)}
    secondary={previewing && <PillButton colors={colors} label="Open Investments" onPress={manage} />}>
    <View style={[s.row, { justifyContent: 'space-between' }]}>
      <AccountChoice mode="forecast" accounts={accounts} value={bank} colors={colors} onChange={id => { setBank(id); setPreview(null); }} />
      <Text style={[type.caption, { color: colors.muted }]}>Next 30 days</Text>
    </View>
    {previewing && <>
      <Choice label="SIP payment" colors={colors} value={sip.id} onChange={startPreview}
        options={sips.map(p => ({ id: p.id, content: shortDate(p.due) + ' · ' + p.name + ' · ' + amountDisplay(-p.delta, 'plain').text }))} />
      <Text style={[s.label, { color: colors.muted }]}>Proposed date</Text>
      <DateField purple title="Proposed date" value={preview.due || null} min={today} max={addDays(today, 29)} colors={colors}
        onChange={due => setPreview({ id: sip.id, due })} />
      {preview.due === sip.due && <Text style={{ color: palette.amber }}>Choose a different date for this SIP.</Text>}
    </>}
    <Low result={result} colors={colors} title={previewing ? 'Original lowest balance' : 'Lowest projected balance'} />
    {proposed && <Low result={proposed} colors={colors} title="Proposed lowest balance" />}
    {previewing && <Text style={[type.body, { color: colors.muted }]}>This estimate moves only the selected payment. Your plan, bank, reminders and debit date stay unchanged. Manage the real SIP with your provider.</Text>}
    {result.state === 'ready' && !previewing && <>
      <Text style={[type.cardTitle, { color: colors.text, marginTop: 6 }]}>Projected balance after each payment</Text>
      <View style={[cardSurface(colors), { paddingHorizontal: 14 }]}>
        {[result.start, ...result.points].map((point, index) => <View key={point.id}
          style={[s.line, { borderTopWidth: index ? 0.5 : 0, borderColor: colors.border }]}>
          <View style={s.fill}>
            <Text style={[s.title, { color: colors.text }]}>{shortDate(point.due)} · {point.name}</Text>
            {index === 0 ? <Text style={[type.caption, { color: colors.muted }]}>{account?.balance?.estimated ? 'Recorded balance with tagged payments' : 'Last recorded balance'}</Text>
              : <AmountText colors={colors} muted paise={point.delta} style={type.caption} />}
          </View>
          <View style={{ maxWidth: '46%' }}>
            <AmountText paise={point.balance} sign="plain" colors={colors} style={{ ...type.bodyStrong, color: point.balance < 0 ? palette.expenseText : colors.text }} />
          </View>
        </View>)}
      </View>
      {!result.points.length && <Text style={[type.caption, { color: colors.muted }]}>No upcoming payments for this account in the next 30 days.</Text>}
    </>}
    <Text style={[type.caption, { color: colors.muted }]}>Estimate based on this account’s recorded balance and dated payments. Overdue bills, unlinked payments and money owed by friends are excluded. Link recorded debits to avoid counting them twice.</Text>
  </Page>;
}
