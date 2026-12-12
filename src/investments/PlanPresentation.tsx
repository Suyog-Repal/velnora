import { memo } from 'react';
import { Pressable, Text, View } from 'react-native';
import { CalendarDays, CircleCheck, CircleAlert, Info } from 'lucide-react-native';
import { palette, tint } from '../../theme';
import { AmountText, StatusChip } from '../ui/display';
import { BankLogo } from '../ui/BankLogo';
import { PlatformLogo } from '../ui/PlatformLogo';
import { PurpleGradient } from '../ui/PurpleGradient';
import { formatPaise, type Colors } from '../ui/common';
import { localYmd, parseYmd } from '../services/dateUtils';
import { calendarMonth, type InvestData } from './analytics';
import { FREQUENCY_LABELS, platformLabel, typeLabel } from './types';
import type { PlanView } from './planService';
import type { BalanceLine } from './reminderStatus';
import { FundTile, investmentStyles as ds, surface } from './display';
import { frequencyUnit, fundingTone, nextDateLabel } from './displayModel';
const LABEL = { active: 'Active', paused: 'Paused', completed: 'Completed', archived: 'Archived' };
export const PlanCard = memo(function PlanCard({ view, line, colors, onPress }: { view: PlanView; line: BalanceLine | null; colors: Colors; onPress: () => void }) {
  const p = view.plan;
  const tone = fundingTone(line?.state, !!view.account);
  const color = tone === 'success' ? palette.incomeText : tone === 'warning' ? palette.amber : colors.muted;
  const Icon = tone === 'success' ? CircleCheck : tone === 'warning' ? CircleAlert : Info;
  return <Pressable onPress={onPress} accessibilityRole="button" style={[surface(colors), { padding: 14 }]}>
    <View style={ds.row}>
      <FundTile colors={colors} platform={platformLabel(p)} />
      <View style={ds.fill}><Text style={[ds.title, { color: colors.text }]}>{p.name}</Text>
        <Text style={[ds.caption, { color: colors.muted, marginTop: 3 }]}>{FREQUENCY_LABELS[p.frequency]}{view.next ? ' · next ' + nextDateLabel(view.next.date, localYmd()) : ''}</Text></View>
      <View style={{ maxWidth: '30%', alignItems: 'flex-end' }}><AmountText fit paise={p.amount_paise} sign="plain" colors={colors} style={{ fontSize: 17 }} />
        <Text style={{ color: colors.muted, fontSize: 11 }}>{frequencyUnit(p.frequency)}</Text></View>
    </View>
    <View style={[ds.row, { flexWrap: 'wrap', gap: 6, marginTop: 12 }]}>
      <StatusChip label={LABEL[view.state]} tone={view.state === 'active' ? 'success' : view.state === 'paused' ? 'warning' : 'neutral'} colors={colors} />
      <StatusChip label={typeLabel(p.investment_type)} colors={colors} />
      <StatusChip label={platformLabel(p)} icon={<PlatformLogo platformId={p.platform} name={platformLabel(p)} size={14} colors={colors} />} colors={colors} />
    </View>
    {line && view.account && <View style={[ds.row, { marginTop: 12, borderRadius: 14, paddingHorizontal: 12, paddingVertical: 10,
      backgroundColor: tone === 'success' ? palette.successBg : tone === 'warning' ? palette.warningBg : palette.neutralBg }]}>
      <BankLogo bankKey={view.account.bank_key} name={view.account.bank_name} size={24} colors={colors} />
      <Text style={[ds.caption, ds.fill, { color }]}>{line.text}</Text><Icon size={18} color={color} />
    </View>}
  </Pressable>;
});
export function PlansSummary({ data, total, today, colors, count }: { data: InvestData; total: number; today: string; colors: Colors; count: number }) {
  const date = parseYmd(today)!;
  const days = calendarMonth(data, date.year, date.month0, today);
  const planned = [...days.values()].flatMap(day => day.scheduled).filter(event => event.status === 'upcoming').reduce((sum, event) => sum + event.amountPaise, 0);
  return <View style={{ marginTop: 14, borderRadius: 24, padding: 18, overflow: 'hidden', backgroundColor: palette.purpleHeroStart }}>
    <PurpleGradient />
    <Text style={{ color: palette.onNavy, opacity: 0.9, fontSize: 13 }}>Recorded contributions</Text>
    <View style={{ marginTop: 4, marginBottom: 12 }}><AmountText fit paise={total} sign="plain" colors={colors} style={{ fontSize: 34, color: palette.onNavy }} /></View>
    <View style={[ds.row, { flexWrap: 'wrap', gap: 8 }]}>
      {[planned ? formatPaise(planned) + ' upcoming this month' : '', count ? count + ' recorded' : ''].filter(Boolean).map((label, i) =>
        <View key={label} style={[ds.row, { gap: 5, backgroundColor: tint(palette.onNavy, 0.18), paddingHorizontal: 10, paddingVertical: 3, borderRadius: 999 }]}>
          {!i && planned > 0 && <CalendarDays size={14} color={palette.onNavy} />}<Text style={{ color: palette.onNavy, fontSize: 12 }}>{label}</Text>
        </View>)}
    </View>
  </View>;
}
