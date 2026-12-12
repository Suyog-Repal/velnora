import { ActivityIndicator, Alert } from 'react-native';
import { ArrowDownRight, ArrowUpRight, CalendarDays, CalendarSearch, Info } from 'lucide-react-native';
import { AmountText } from '../ui/display';
import { FundTile, NoteCard, investmentStyles as ds, surface } from './display';
import { ContributionBars as Bars } from './ContributionBars';
import { AllocationChart } from './AllocationChart';
import { comparisonParts } from './displayModel';
/**
 * Investments > Insights: contributions over time, allocation, month and year analysis, and exports, all from what
 * the person recorded. No valuation data exists, so no value, return or performance chart is drawn; the screen says so.
 */
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { palette, radius, space, tint } from '../../theme';
import { type } from '../../typography';
import { ChevronLeft, ChevronRight, FileText } from '../../icons';
import { Button, Chip, Labeled, Segmented, formatPaise, type Colors } from '../ui/common';
import { DateField } from '../ui/CalendarDatePicker';
import { showToast } from '../ui/Toast';
import { activeCurrency } from '../ui/currency';
import { expoReportExportPort } from '../services/monthlyReportExportExpo';
import { saveExportedFile, type ExportedFile } from '../services/monthlyReportExport';
import { formatDisplayDate, type Ymd } from '../services/dateUtils';
import { moneyFormatFor } from './alarmMirror';
import {
  RANGE_LABELS, allocation, analyzePeriod, compareContributions, monthKey, monthPeriod, monthTitle, monthlySeries, rangeFor, shiftMonth, yearOf, yearPeriod, yearTitle,
  type AllocationBy, type InvestData, type Period, type PeriodAnalysis, type RangePreset, type YearKind,
} from './analytics';
import { exportInvestments } from './investExport';



export function InsightsView({ data, accounts, today, colors, onOpenPlan }: { onOpenPlan: (id: string) => void; data: InvestData; accounts: Map<string, string>; today: Ymd; colors: Colors }) {
  const [preset, setPreset] = useState<RangePreset>('6m');
  const [custom, setCustom] = useState<Period>({ from: monthPeriod(monthKey(today)).from, to: today });
  const [by, setBy] = useState<AllocationBy>('plan');
  const [month, setMonth] = useState(monthKey(today));
  const [yearKind, setYearKind] = useState<YearKind>('financial');
  const [year, setYear] = useState(() => yearOf(today, 'financial'));
  const [exporting, setExporting] = useState<'pdf' | 'csv' | null>(null);
  const [saveable, setSaveable] = useState<ExportedFile | null>(null);

  const period = rangeFor(preset, today, data, preset === 'custom' ? custom : null);
  const range = useMemo(() => analyzePeriod(data, period, today), [data, period.from, period.to, today]); // eslint-disable-line react-hooks/exhaustive-deps
  const series = useMemo(() => monthlySeries(data.txns, period), [data, period.from, period.to]); // eslint-disable-line react-hooks/exhaustive-deps
  const slices = useMemo(() => allocation(data, period, by), [data, period.from, period.to, by]); // eslint-disable-line react-hooks/exhaustive-deps
  const monthA = useMemo(() => analyzePeriod(data, monthPeriod(month), today), [data, month, today]);
  const prevMonthA = useMemo(() => analyzePeriod(data, monthPeriod(shiftMonth(month, -1)), today), [data, month, today]);
  const yearP = yearPeriod(year, yearKind);
  const yearA = useMemo(() => analyzePeriod(data, yearP, today), [data, yearP.from, today]); // eslint-disable-line react-hooks/exhaustive-deps
  const prevYearA = useMemo(() => analyzePeriod(data, yearPeriod(year - 1, yearKind), today), [data, year, yearKind, today]);
  const yearSeries = useMemo(() => monthlySeries(data.txns, yearP), [data, yearP.from]); // eslint-disable-line react-hooks/exhaustive-deps
  const thisYear = yearOf(today, yearKind);

  const doExport = async (kind: 'pdf' | 'csv') => {
    if (exporting) return;
    setExporting(kind); setSaveable(null);
    const cur = activeCurrency();
    try {
    const r = await exportInvestments(expoReportExportPort, { data, period, today, currencyCode: cur.code, money: moneyFormatFor(cur), accounts, generatedAt: new Date() }, kind);
    setExporting(null);
    if (r.ok) return;
    if (!r.cancelled) showToast(r.error, 'warning', 'invest-export');
    if (r.file) setSaveable(r.file);
    } catch (e) { showToast(e instanceof Error ? e.message : 'Export failed', 'warning'); }
    finally { setExporting(null); }
  };

  return <View>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingVertical: 4 }}>
      {(Object.keys(RANGE_LABELS) as RangePreset[]).map((p) => <Chip color={palette.purpleFill} key={p} label={RANGE_LABELS[p]} active={preset === p} colors={colors} onPress={() => setPreset(p)} />)}
    </ScrollView>
    {preset === 'custom' ? <View style={{ flexDirection: 'row', gap: 10, marginTop: space.sm }}>
      <View style={{ flex: 1 }}><Labeled sentence label="From" colors={colors}><DateField purple value={custom.from} max={custom.to} onChange={(from) => setCustom((c) => ({ ...c, from }))} colors={colors} title="From" /></Labeled></View>
      <View style={{ flex: 1 }}><Labeled sentence label="To" colors={colors}><DateField purple value={custom.to} min={custom.from} onChange={(to) => setCustom((c) => ({ ...c, to }))} colors={colors} title="To" /></Labeled></View>
    </View> : null}
    <View style={[ds.row, { marginTop: 6 }]}><CalendarDays size={14} color={colors.muted} /><Text style={[ds.caption, { color: colors.muted }]}>{formatDisplayDate(period.from)} – {formatDisplayDate(period.to)}</Text></View>

    <Section title="Contributions" colors={colors}>
      <View style={{ marginBottom: 12 }}><AmountText fit colors={colors} paise={range.totals.contributedPaise} sign="plain" style={{ fontSize: 30 }} /></View>
      {series.some((b) => b.contributedPaise || b.redeemedPaise)
        ? <Bars buckets={series} selected={month} onSelect={(m) => setMonth(m)} colors={colors} />
        : <Empty text="No contributions recorded in this range." colors={colors} />}
      <Text style={{ color: colors.muted, ...type.caption, marginTop: 6 }}>Tap a month to see it below. Only completed or confirmed entries are counted.</Text>
    </Section>

    <Section title="Allocation" colors={colors}>
      <Segmented purple options={[['plan', 'By plan'], ['platform', 'By platform'], ['type', 'By type']] as const} value={by} onChange={setBy} colors={colors} />
      {slices.length ? <>
        <AllocationChart key={by} slices={slices} platform={by === 'platform'} colors={colors} />
        <Text style={{ color: colors.muted, ...type.caption }}>Shares of the amount contributed in this range, not of current value.</Text>
      </> : <Empty text="Nothing contributed in this range." colors={colors} />}
    </Section>

    <SummaryCard a={range} colors={colors} />
    {range.notRecordedCount > 0 && <Pressable accessibilityRole="button" onPress={() => {
      const id = range.perPlan.find(p => p.notRecorded)?.planId; if (id) onOpenPlan(id);
    }} style={[ds.row, { backgroundColor: palette.warningBg, borderRadius: 18, padding: 14, marginTop: 12 }]}>
      <CalendarSearch size={22} color={palette.amber} /><View style={ds.fill}>
      <Text style={{ color: palette.amber, fontSize: 14, fontWeight: '500' }}>{range.notRecordedCount} plan dates not recorded</Text>
      <Text style={[ds.caption, { color: palette.amber }]}>Record them if they were paid</Text></View><ChevronRight size={19} color={palette.amber} />
    </Pressable>}

    <Section title="Month" colors={colors}>
      <Stepper label={monthTitle(month)} onPrev={() => setMonth((m) => shiftMonth(m, -1))} onNext={() => setMonth((m) => shiftMonth(m, 1))} canNext={month < monthKey(today)} colors={colors} />
      <Analysis a={monthA} previous={prevMonthA} previousLabel="last month" colors={colors} data={data} />
    </Section>

    <Section title="Year" colors={colors}>
      <Segmented purple options={[['financial', 'Financial year'], ['calendar', 'Calendar year']] as const} value={yearKind}
        onChange={(k) => { setYearKind(k); setYear(yearOf(today, k)); }} colors={colors} />
      <View style={{ marginTop: space.md }}>
        <Stepper label={yearTitle(year, yearKind)} onPrev={() => setYear((y) => y - 1)} onNext={() => setYear((y) => y + 1)} canNext={year < thisYear} colors={colors} />
      </View>
      <Bars panel={false} buckets={yearSeries} selected={monthKey(today)} onSelect={(m) => setMonth(m)} colors={colors} />
      <Analysis a={yearA} previous={prevYearA} previousLabel="the year before" colors={colors} data={data} />
    </Section>

    <Section title="Export" colors={colors}>
      <Text style={{ color: colors.muted, ...type.caption, marginBottom: space.sm }}>For {formatDisplayDate(period.from)} – {formatDisplayDate(period.to)}. Files are created on this phone and shared only where you choose.</Text>
      <View style={[ds.row, { gap: 10 }]}>
        {(['pdf', 'csv'] as const).map(kind => <Pressable key={kind} accessibilityRole="button" accessibilityLabel={'Export ' + kind.toUpperCase()}
          accessibilityState={{ disabled: !!exporting, busy: exporting === kind }} disabled={!!exporting} onPress={() => void doExport(kind)}
          style={[ds.row, { flex: 1, minHeight: 46, justifyContent: 'center', backgroundColor: palette.emeraldSoft, borderRadius: 999, opacity: exporting ? 0.6 : 1 }]}>
          {exporting === kind ? <ActivityIndicator color={palette.report} size="small" /> : <FileText size={18} color={palette.report} />}
          <Text style={{ color: palette.report, fontSize: 15, fontWeight: '500' }}>{kind.toUpperCase()}</Text>
        </Pressable>)}
      </View>
      {saveable ? <Button purple title="Save to device instead" kind="ghost" onPress={() => void saveExportedFile(expoReportExportPort, saveable).then((r) => { if (!r.cancelled) showToast(r.message, r.ok ? 'success' : 'warning', 'invest-export'); })} /> : null}
    </Section>

    <NoteCard colors={colors}>Portfolio value and performance charts need valuation data, which Velnora doesn't have, so they aren't shown. Investment records are stored on this device.</NoteCard>
  </View>;
}

function Section({ title, colors, children }: { title: string; colors: Colors; children: React.ReactNode }) {
  return <View style={{ marginTop: space.lg, ...surface(colors), padding: 16 }}>
    <Text style={{ color: title === 'Contributions' ? colors.muted : colors.text, fontSize: title === 'Contributions' ? 13 : 15, fontWeight: '500', marginBottom: 12 }}>{title}</Text>
    {children}
  </View>;
}

const Empty = ({ text, colors }: { text: string; colors: Colors }) => <Text style={{ color: colors.muted, ...type.body, paddingVertical: space.md }}>{text}</Text>;

function Stepper({ label, onPrev, onNext, canNext, colors }: { label: string; onPrev: () => void; onNext: () => void; canNext: boolean; colors: Colors }) {
  const btn = (Icon: typeof ChevronLeft, onPress: () => void, enabled: boolean, a11y: string) => <Pressable onPress={onPress} disabled={!enabled} accessibilityRole="button" accessibilityLabel={a11y}
    style={({ pressed }) => ({ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', opacity: !enabled ? 0.4 : pressed ? 0.6 : 1 })}>
    <Icon color={colors.text} size={20} />
  </Pressable>;
  return <View style={{ flexDirection: 'row', alignItems: 'center' }}>
    {btn(ChevronLeft, onPrev, true, 'Previous')}
    <Text style={{ color: colors.text, ...type.bodyStrong, flex: 1, textAlign: 'center' }}>{label}</Text>
    {btn(ChevronRight, onNext, canNext, 'Next')}
  </View>;
}

function SummaryCard({ a, colors }: { a: PeriodAnalysis; colors: Colors }) {
  const t = a.totals;
  const cell = (label: string, amount: number | null, sub?: string, unavailable?: string) =>
    <View style={[surface(colors), { flex: 1, padding: 14, minWidth: 0, gap: 3 }]}>
      <View style={ds.row}><Text style={[ds.caption, { color: colors.muted }]}>{label}</Text>
        {label === 'Current value' && <Pressable accessibilityRole="button" accessibilityLabel="Why not available" onPress={() => Alert.alert('No valuation data', "Portfolio value and performance charts need valuation data, which Velnora doesn't have, so they aren't shown.")}
          style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}><Info size={13} color={colors.muted} /></Pressable>}
      </View>
      {amount !== null ? <AmountText fit colors={colors} paise={amount} sign="plain" style={{ fontSize: 20 }} /> :
        <Text style={{ fontSize: unavailable === 'Not available' ? 16 : 20, fontWeight: '500', color: colors.muted }}>{unavailable}</Text>}
      {sub && <Text style={{ fontSize: 11, color: colors.muted }}>{sub}</Text>}
    </View>;
  return <View style={{ gap: 10, marginTop: 14 }}>
    <View style={[ds.row, { alignItems: 'stretch' }]}>{cell('Contributed', t.contributedPaise, t.contributionCount + ' recorded')}{cell('Redeemed', t.redeemedPaise, t.redemptionCount + ' recorded')}</View>
    <View style={[ds.row, { alignItems: 'stretch' }]}>{cell('Realised', t.redemptionCount ? t.realizedPaise : null, t.realizedPaise === null ? 'Cost of redeemed units missing' : undefined, t.redemptionCount ? 'Unknown' : '—')}{cell('Current value', null, 'No valuation data', 'Not available')}</View>
    {t.pendingCount > 0 && cell('Pending', t.pendingPaise, t.pendingCount + ' not confirmed')}
  </View>;
}

function Analysis({ a, previous, previousLabel, colors, data }: { a: PeriodAnalysis; previous: PeriodAnalysis; previousLabel: string; colors: Colors; data: InvestData }) {
  const t = a.totals;
  const cmp = compareContributions(a, previous);
  const line = (label: string, value: string, color = colors.text) => <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 9, gap: 12 }}>
    <Text style={{ color: colors.muted, fontSize: 14, flex: 1 }}>{label}</Text><Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={{ color, fontSize: 14, fontWeight: '500', flexShrink: 1, textAlign: 'right', fontVariant: ['tabular-nums'] }}>{value}</Text>
  </View>;
  const empty = !t.contributionCount && !t.redemptionCount && !t.pendingCount && !a.failedCount && !a.notRecordedCount;
  if (empty) return <Empty text="Nothing recorded and no plan dates in this period." colors={colors} />;
  const parts = cmp ? comparisonParts(cmp.changePaise, cmp.changeTenths) : null;
  const Arrow = parts?.arrow === 'down' ? ArrowDownRight : ArrowUpRight;
  return <View style={{ marginTop: 8 }}>
    {line('Contributed', formatPaise(t.contributedPaise) + ' (' + t.contributionCount + ')')}
    {a.recordedDates || a.notRecordedCount ? line('Plan dates recorded', a.recordedDates + ' of ' + (a.recordedDates + a.notRecordedCount)) : null}
    {t.pendingCount ? line('Pending', formatPaise(t.pendingPaise) + ' (' + t.pendingCount + ')', palette.amber) : null}
    {a.failedCount ? line('Failed', String(a.failedCount), palette.expenseText) : null}
    {a.cancelledCount ? line('Cancelled', String(a.cancelledCount), colors.muted) : null}
    {t.redemptionCount ? line('Redeemed', formatPaise(t.redeemedPaise)) : null}
    {t.redemptionCount ? line('Realised', t.realizedPaise === null ? 'Unknown' : (t.realizedPaise >= 0 ? 'Gain ' : 'Loss ') + formatPaise(Math.abs(t.realizedPaise))) : null}
    {cmp && parts && <View style={[ds.row, { paddingVertical: 9 }]}>
      <Text style={{ flex: 1, color: colors.muted, fontSize: 14 }}>Compared with {previousLabel}</Text><Arrow size={16} color={colors.text} />
      <Text numberOfLines={1} adjustsFontSizeToFit style={{ fontSize: 14, fontWeight: '500', color: colors.text, flexShrink: 1, fontVariant: ['tabular-nums'] }}>{parts.sign + formatPaise(Math.abs(cmp.changePaise)) + parts.percent}</Text>
    </View>}
    {a.perPlan.map(r => <View key={r.planId} style={[ds.row, { paddingVertical: 12, borderTopWidth: 0.5, borderColor: colors.border }]}>
      <FundTile size={40} platform={r.platform} colors={colors} /><View style={ds.fill}>
        <Text style={{ color: colors.text, fontSize: 14, fontWeight: '500' }}>{r.name}</Text>
        <Text style={[ds.caption, { color: colors.muted }]}>{[r.platform, r.contributions + ' contribution' + (r.contributions === 1 ? '' : 's'), r.redeemedPaise ? 'redeemed ' + formatPaise(r.redeemedPaise) : '', r.notRecorded ? r.notRecorded + ' date' + (r.notRecorded === 1 ? '' : 's') + ' not recorded' : ''].filter(Boolean).join(' · ')}</Text>
      </View><View style={{ maxWidth: '30%' }}><AmountText colors={colors} paise={r.contributedPaise} sign="plain" style={{ fontSize: 15 }} /></View>
    </View>)}
  </View>;
}
