import { useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { ChevronDown, ChevronLeft, ChevronRight, ChevronUp } from '../../icons';
import { palette } from '../../theme';
import { AmountText, StatusChip } from '../ui/display';
import { PlatformLogo } from '../ui/PlatformLogo';
import { formatPaise, type Colors } from '../ui/common';
import { MONTH_NAMES, WEEKDAYS_SHORT, formatDisplayDate, monthCells, parseYmd, shiftMonth, toYmd, type Ymd } from '../services/dateUtils';
import { calendarMonth, type InvestData } from './analytics';
import { DATE_STATUS_LABELS } from './txnService';
import { CalendarCell } from './CalendarCell';
import { calendarState, type CellState } from './displayModel';
import { FundTile, NoteCard, surface, investmentStyles as ds } from './display';
import { platformLabel } from './types';
const labels: [CellState, string][] = [['done', 'All recorded'], ['partial', 'Partly recorded'], ['upcoming', 'Upcoming'], ['not_recorded', 'Not recorded'], ['pending', 'Pending'], ['failed', 'Failed'], ['extra', 'Extra contribution']];
export function InvestCalendar({ data, today, colors, onOpenPlan }: { data: InvestData; today: Ymd; colors: Colors; onOpenPlan: (planId: string) => void }) {
  const t = parseYmd(today)!;
  const [ym, setYm] = useState({ year: t.year, month0: t.month0 });
  const [selections, setSelections] = useState<Record<string, string>>({});
  const key = ym.year + '-' + ym.month0;
  const picked = selections[key] ?? (ym.year === t.year && ym.month0 === t.month0 ? today : toYmd(ym.year, ym.month0, 1));
  const [expanded, setExpanded] = useState(false);
  const days = useMemo(() => calendarMonth(data, ym.year, ym.month0, today), [data, ym.year, ym.month0, today]);
  const day = days.get(picked);
  const upcoming = [...days.entries()].sort(([a], [b]) => a.localeCompare(b)).flatMap(([date, entry]) => entry.scheduled.filter(event => event.status === 'upcoming').map(event => ({ date, event })));
  const platform = (id: string) => { const plan = data.plans.find(p => p.id === id); return plan ? platformLabel(plan) : undefined; };
  const move = (n: number) => { setYm(v => shiftMonth(v.year, v.month0, n)); setExpanded(false); };
  const extra = data.txns.filter(tx => tx.kind === 'contribution' && (tx.status === 'completed' || tx.status === 'confirmed') && !tx.scheduled_date && tx.occurred_date === picked);
  const nav = (Icon: typeof ChevronLeft, direction: number) => <Pressable accessibilityRole="button" accessibilityLabel={direction < 0 ? 'Previous month' : 'Next month'} onPress={() => move(direction)}
    style={{ width: 44, height: 44, borderRadius: 22, borderWidth: 0.5, borderColor: colors.border, backgroundColor: colors.canvas, alignItems: 'center', justifyContent: 'center' }}><Icon size={19} color={colors.text} /></Pressable>;
  return <View style={{ marginTop: 14 }}>
    <View style={[surface(colors), { padding: 16 }]}>
      <View style={[ds.row, { marginBottom: 12 }]}>
        {nav(ChevronLeft, -1)}<Text style={[ds.title, ds.fill, { color: colors.text, textAlign: 'center' }]}>{MONTH_NAMES[ym.month0]} {ym.year}</Text>{nav(ChevronRight, 1)}
      </View>
      <View style={ds.row}>{WEEKDAYS_SHORT.map(w => <Text key={w} allowFontScaling={false} style={{ flex: 1, textAlign: 'center', color: colors.muted, fontSize: 11 }}>{w}</Text>)}</View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 6 }}>
        {monthCells(ym.year, ym.month0).map((n, i) => {
          if (!n) return <View key={'empty' + i} style={{ width: '14.2857%', height: 48 }} />;
          const date = toYmd(ym.year, ym.month0, n);
          const state = calendarState(days.get(date));
          return <Pressable key={date} accessibilityRole="button" accessibilityLabel={formatDisplayDate(date) + ', ' + (labels.find(([id]) => id === state)?.[1] ?? 'Nothing planned')} accessibilityState={{ selected: date === picked }}
            onPress={() => setSelections(v => ({ ...v, [key]: date }))} style={{ width: '14.2857%', height: 48, alignItems: 'center', justifyContent: 'center' }}>
            <CalendarCell state={state} selected={date === picked} colors={colors} label={String(n)} />
          </Pressable>;
        })}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', borderTopWidth: 0.5, borderColor: colors.border, paddingTop: 12, marginTop: 10 }}>
        {labels.map(([state, label]) => <View key={state} style={[ds.row, { width: '50%', paddingVertical: 4, gap: 6 }]}>
          <CalendarCell state={state} colors={colors} size={20} /><Text style={[ds.caption, ds.fill, { color: colors.muted }]}>{label}</Text>
        </View>)}
      </View>
    </View>
    <Text style={{ color: colors.muted, fontSize: 13, fontWeight: '500', marginTop: 18, marginBottom: 8 }}>
      {WEEKDAYS_SHORT[new Date(picked + 'T12:00:00').getDay()]}, {formatDisplayDate(picked)}
    </Text>
    <View style={[surface(colors), { paddingHorizontal: 12 }]}>
      {day?.scheduled.map((e, i) => <Pressable key={e.planId} onPress={() => onOpenPlan(e.planId)} accessibilityRole="button"
        style={[ds.row, { minHeight: 64, paddingVertical: 10, borderTopWidth: i ? 0.5 : 0, borderColor: colors.border }]}>
        <FundTile colors={colors} size={40} /><Text style={[ds.title, ds.fill, { color: colors.text, fontSize: 14 }]}>{e.name}</Text>
        <StatusChip colors={colors} label={DATE_STATUS_LABELS[e.status]} tone={e.status === 'done' ? 'success' : e.status === 'failed' ? 'danger' : e.status === 'pending' ? 'warning' : e.status === 'upcoming' ? 'accent' : 'neutral'} />
        <View style={{ maxWidth: '27%' }}><AmountText fit colors={colors} paise={e.amountPaise} sign="plain" style={{ fontSize: 15 }} /></View>
      </Pressable>)}
      {extra.map(tx => <Pressable key={tx.id} onPress={() => onOpenPlan(tx.plan_id)} accessibilityRole="button" style={[ds.row, { minHeight: 64, paddingVertical: 10 }]}>
        <FundTile colors={colors} size={40} /><Text style={[ds.title, ds.fill, { color: colors.text }]}>{data.plans.find(p => p.id === tx.plan_id)?.name ?? 'Extra contribution'}</Text>
        <StatusChip colors={colors} tone="accent" label="Extra" /><AmountText fit colors={colors} sign="plain" paise={tx.amount_paise} style={{ fontSize: 15 }} />
      </Pressable>)}
      {!day && <Text style={[ds.caption, { color: colors.muted, paddingVertical: 14 }]}>Nothing planned for this day</Text>}
    </View>
    <Text style={[ds.section, { color: colors.text, marginTop: 20 }]}>Upcoming · {upcoming.length}</Text>
    <Text style={[ds.caption, { color: colors.muted, marginTop: 4, marginBottom: 10 }]}>Planned contributions for {MONTH_NAMES[ym.month0]}</Text>
    <View style={[surface(colors), { overflow: 'hidden' }]}>
      {(expanded ? upcoming : upcoming.slice(0, 3)).map(({ date, event }, i) => <Pressable key={date + event.planId} accessibilityRole="button" onPress={() => onOpenPlan(event.planId)}
        style={[ds.row, { padding: 12, minHeight: 56, borderTopWidth: i ? 0.5 : 0, borderColor: colors.border }]}>
        <Text style={{ color: palette.report, fontSize: 12, fontWeight: '500', minWidth: 52, textAlign: 'center', paddingVertical: 6, paddingHorizontal: 8, borderRadius: 10, backgroundColor: palette.emeraldSoft }}>
          {parseYmd(date)!.day} {MONTH_NAMES[ym.month0].slice(0, 3)}
        </Text>
        <Text style={[ds.title, ds.fill, { color: colors.text, fontSize: 14 }]}>{event.name}</Text>
        <PlatformLogo name={platform(event.planId)} size={20} colors={colors} />
        <View style={{ maxWidth: '27%' }}><AmountText fit colors={colors} sign="plain" paise={event.amountPaise} style={{ fontSize: 15 }} /></View>
      </Pressable>)}
      {upcoming.length > 3 && <Pressable accessibilityRole="button" onPress={() => setExpanded(v => !v)} style={[ds.row, { minHeight: 48, justifyContent: 'center', borderTopWidth: 0.5, borderColor: colors.border }]}>
        <Text style={{ fontSize: 13, fontWeight: '500', color: palette.report }}>{expanded ? 'Show less' : 'Show all ' + upcoming.length}</Text>
        {expanded ? <ChevronUp color={palette.report} size={16} /> : <ChevronDown color={palette.report} size={16} />}
      </Pressable>}
      {!upcoming.length && <Text style={{ color: colors.muted, fontSize: 12, padding: 14 }}>No upcoming contributions this month.</Text>}
    </View>
    <NoteCard colors={colors}>Plan amounts are what the plan says, not what was paid. Open a plan to record a date. Investment records are stored on this device.</NoteCard>
  </View>;
}
