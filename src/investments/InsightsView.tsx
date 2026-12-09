/**
 * Investments > Insights: contributions over time, allocation, month and year analysis, and exports, all from what
 * the person recorded. No valuation data exists, so no value, return or performance chart is drawn; the screen says so.
 */
import { useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import Svg, { Circle } from 'react-native-svg';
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
  type AllocationBy, type InvestData, type MonthBucket, type Period, type PeriodAnalysis, type RangePreset, type YearKind,
} from './analytics';
import { exportInvestments } from './investExport';

const SERIES = ['#7951E5', '#BD9EF7', '#76C8AC', '#DBA04E', '#D87EAD'];
const PLOT = 120;
const pctText = (tenths: number) => `${(tenths / 10).toFixed(1)}%`;

export function InsightsView({ data, accounts, today, colors }: { data: InvestData; accounts: Map<string, string>; today: Ymd; colors: Colors }) {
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
  const allocatedPaise = slices.reduce((sum, slice) => sum + slice.paise, 0);
  const monthA = useMemo(() => analyzePeriod(data, monthPeriod(month), today), [data, month, today]);
  const prevMonthA = useMemo(() => analyzePeriod(data, monthPeriod(shiftMonth(month, -1)), today), [data, month, today]);
  const yearP = yearPeriod(year, yearKind);
  const yearA = useMemo(() => analyzePeriod(data, yearP, today), [data, yearP.from, today]); // eslint-disable-line react-hooks/exhaustive-deps
  const prevYearA = useMemo(() => analyzePeriod(data, yearPeriod(year - 1, yearKind), today), [data, year, yearKind, today]);
  const yearSeries = useMemo(() => monthlySeries(data.txns, yearP), [data, yearP.from]); // eslint-disable-line react-hooks/exhaustive-deps
  const thisYear = yearOf(today, yearKind);

  const doExport = async (kind: 'pdf' | 'csv') => {
    setExporting(kind); setSaveable(null);
    const cur = activeCurrency();
    const r = await exportInvestments(expoReportExportPort, { data, period, today, currencyCode: cur.code, money: moneyFormatFor(cur), accounts, generatedAt: new Date() }, kind);
    setExporting(null);
    if (r.ok) return;
    if (!r.cancelled) showToast(r.error, 'warning', 'invest-export');
    if (r.file) setSaveable(r.file);
  };

  return <View>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingVertical: 4 }}>
      {(Object.keys(RANGE_LABELS) as RangePreset[]).map((p) => <Chip key={p} label={RANGE_LABELS[p]} active={preset === p} colors={colors} onPress={() => setPreset(p)} />)}
    </ScrollView>
    {preset === 'custom' ? <View style={{ flexDirection: 'row', gap: 10, marginTop: space.sm }}>
      <View style={{ flex: 1 }}><Labeled label="From" colors={colors}><DateField value={custom.from} max={custom.to} onChange={(from) => setCustom((c) => ({ ...c, from }))} colors={colors} title="From" /></Labeled></View>
      <View style={{ flex: 1 }}><Labeled label="To" colors={colors}><DateField value={custom.to} min={custom.from} onChange={(to) => setCustom((c) => ({ ...c, to }))} colors={colors} title="To" /></Labeled></View>
    </View> : null}
    <Text style={{ color: colors.muted, ...type.caption, marginTop: 6 }}>{formatDisplayDate(period.from)} – {formatDisplayDate(period.to)}</Text>

    <Section title="Contributions" colors={colors}>
      <Text style={{ color: colors.text, ...type.display, marginBottom: space.md }}>{formatPaise(range.totals.contributedPaise)}</Text>
      {series.some((b) => b.contributedPaise || b.redeemedPaise)
        ? <Bars buckets={series} selected={month} onSelect={(m) => setMonth(m)} colors={colors} />
        : <Empty text="No contributions recorded in this range." colors={colors} />}
      <Text style={{ color: colors.muted, ...type.caption, marginTop: 6 }}>Tap a month to see it below. Only completed or confirmed entries are counted.</Text>
    </Section>

    <Section title="Allocation" colors={colors}>
      <Segmented options={[['plan', 'By plan'], ['platform', 'By platform'], ['type', 'By type']] as const} value={by} onChange={setBy} colors={colors} />
      {slices.length ? <>
        <View style={{ alignItems: 'center', justifyContent: 'center', marginVertical: space.md }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
          <Svg width={140} height={140} viewBox="0 0 140 140">
            {slices.map((slice, index) => {
              const circumference = 2 * Math.PI * 57;
              const previous = slices.slice(0, index).reduce((sum, entry) => sum + entry.paise, 0);
              return <Circle key={slice.key} cx={70} cy={70} r={57} fill="none" stroke={SERIES[index % SERIES.length]} strokeWidth={15}
                strokeDasharray={[circumference * slice.paise / allocatedPaise, circumference]}
                strokeDashoffset={-circumference * previous / allocatedPaise} rotation={-90} origin="70, 70" />;
            })}
          </Svg>
          <View style={{ position: 'absolute', width: 100, alignItems: 'center' }}>
            <Text numberOfLines={1} adjustsFontSizeToFit style={{ color: colors.text, ...type.bodyStrong }}>{formatPaise(allocatedPaise)}</Text>
          </View>
        </View>
        {slices.map((s, i) => <View key={s.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 7 }} accessible accessibilityLabel={`${s.label}, ${pctText(s.tenths)}, ${formatPaise(s.paise)}`}>
          <View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: SERIES[i % SERIES.length] }} />
          <Text style={{ color: colors.text, ...type.body, flex: 1 }} numberOfLines={1}>{s.label}</Text>
          <Text style={{ color: colors.muted, ...type.caption }}>{pctText(s.tenths)}</Text>
          <Text style={{ color: colors.text, ...type.bodyStrong, minWidth: 84, textAlign: 'right' }}>{formatPaise(s.paise)}</Text>
        </View>)}
        <Text style={{ color: colors.muted, ...type.caption }}>Shares of the amount contributed in this range, not of current value.</Text>
      </> : <Empty text="Nothing contributed in this range." colors={colors} />}
    </Section>

    <SummaryCard a={range} colors={colors} />

    <Section title="Month" colors={colors}>
      <Stepper label={monthTitle(month)} onPrev={() => setMonth((m) => shiftMonth(m, -1))} onNext={() => setMonth((m) => shiftMonth(m, 1))} canNext={month < monthKey(today)} colors={colors} />
      <Analysis a={monthA} previous={prevMonthA} previousLabel="last month" colors={colors} />
    </Section>

    <Section title="Year" colors={colors}>
      <Segmented options={[['financial', 'Financial year'], ['calendar', 'Calendar year']] as const} value={yearKind}
        onChange={(k) => { setYearKind(k); setYear(yearOf(today, k)); }} colors={colors} />
      <View style={{ marginTop: space.md }}>
        <Stepper label={yearTitle(year, yearKind)} onPrev={() => setYear((y) => y - 1)} onNext={() => setYear((y) => y + 1)} canNext={year < thisYear} colors={colors} />
      </View>
      {yearSeries.some((b) => b.contributedPaise || b.redeemedPaise) ? <Bars buckets={yearSeries} selected={null} onSelect={(m) => setMonth(m)} colors={colors} /> : null}
      <Analysis a={yearA} previous={prevYearA} previousLabel="the year before" colors={colors} />
    </Section>

    <Section title="Export" colors={colors}>
      <Text style={{ color: colors.muted, ...type.caption, marginBottom: space.sm }}>For {formatDisplayDate(period.from)} – {formatDisplayDate(period.to)}. Files are created on this phone and shared only where you choose.</Text>
      <View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={{ flex: 1 }}><Button title="PDF" icon={FileText} kind="ghost" busy={exporting === 'pdf'} disabled={!!exporting} onPress={() => void doExport('pdf')} /></View>
        <View style={{ flex: 1 }}><Button title="CSV" icon={FileText} kind="ghost" busy={exporting === 'csv'} disabled={!!exporting} onPress={() => void doExport('csv')} /></View>
      </View>
      {saveable ? <Button title="Save to device instead" kind="ghost" onPress={() => void saveExportedFile(expoReportExportPort, saveable).then((r) => { if (!r.cancelled) showToast(r.message, r.ok ? 'success' : 'warning', 'invest-export'); })} /> : null}
    </Section>

    <Text style={{ color: colors.muted, ...type.caption, marginTop: space.lg }}>Portfolio value and performance charts need valuation data, which Velnora doesn’t have, so they aren’t shown.</Text>
  </View>;
}

function Section({ title, colors, children }: { title: string; colors: Colors; children: React.ReactNode }) {
  return <View style={{ marginTop: space.lg, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, padding: space.lg }}>
    <Text style={{ color: colors.text, ...type.section, marginBottom: space.md }}>{title}</Text>
    {children}
  </View>;
}

const Empty = ({ text, colors }: { text: string; colors: Colors }) => <Text style={{ color: colors.muted, ...type.body, paddingVertical: space.md }}>{text}</Text>;

function Stepper({ label, onPrev, onNext, canNext, colors }: { label: string; onPrev: () => void; onNext: () => void; canNext: boolean; colors: Colors }) {
  const btn = (Icon: typeof ChevronLeft, onPress: () => void, enabled: boolean, a11y: string) => <Pressable onPress={onPress} disabled={!enabled} accessibilityRole="button" accessibilityLabel={a11y}
    style={({ pressed }) => ({ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', opacity: !enabled ? 0.3 : pressed ? 0.6 : 1 })}>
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
  const cell = (label: string, value: string, sub?: string) => <View style={{ width: '50%', paddingVertical: 8, paddingRight: 8 }}>
    <Text style={{ color: colors.muted, ...type.label }}>{label}</Text>
    <Text style={{ color: colors.text, ...type.bodyStrong, marginTop: 2 }}>{value}</Text>
    {sub ? <Text style={{ color: colors.muted, ...type.caption }}>{sub}</Text> : null}
  </View>;
  return <View style={{ marginTop: space.md, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, padding: space.lg, flexDirection: 'row', flexWrap: 'wrap' }}>
    {cell('CONTRIBUTED', formatPaise(t.contributedPaise), `${t.contributionCount} recorded`)}
    {cell('REDEEMED', formatPaise(t.redeemedPaise), `${t.redemptionCount} recorded`)}
    {cell('REALIZED', t.redemptionCount ? (t.realizedPaise === null ? 'Unknown' : `${t.realizedPaise < 0 ? '−' : ''}${formatPaise(Math.abs(t.realizedPaise))}`) : '—', t.realizedPaise === null ? 'Cost of redeemed units missing' : undefined)}
    {cell('CURRENT VALUE', 'Not available', 'No valuation data')}
    {t.pendingCount ? cell('PENDING', formatPaise(t.pendingPaise), `${t.pendingCount} not confirmed`) : null}
    {a.notRecordedCount ? cell('PLAN DATES NOT RECORDED', String(a.notRecordedCount), 'Record them if they were paid') : null}
  </View>;
}

function Analysis({ a, previous, previousLabel, colors }: { a: PeriodAnalysis; previous: PeriodAnalysis; previousLabel: string; colors: Colors }) {
  const t = a.totals;
  const cmp = compareContributions(a, previous);
  const line = (label: string, value: string, color = colors.text) => <View style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 6, gap: 12 }}>
    <Text style={{ color: colors.muted, ...type.body }}>{label}</Text><Text style={{ color, ...type.bodyStrong }}>{value}</Text>
  </View>;
  const empty = !t.contributionCount && !t.redemptionCount && !t.pendingCount && !a.failedCount && !a.notRecordedCount;
  if (empty) return <Empty text="Nothing recorded and no plan dates in this period." colors={colors} />;
  return <View style={{ marginTop: space.sm }}>
    {line('Contributed', `${formatPaise(t.contributedPaise)} (${t.contributionCount})`)}
    {a.recordedDates || a.notRecordedCount ? line('Plan dates recorded', `${a.recordedDates} of ${a.recordedDates + a.notRecordedCount}`) : null}
    {t.pendingCount ? line('Pending', `${formatPaise(t.pendingPaise)} (${t.pendingCount})`, palette.warning) : null}
    {a.failedCount ? line('Failed', String(a.failedCount), palette.expenseText) : null}
    {a.cancelledCount ? line('Cancelled', String(a.cancelledCount), colors.muted) : null}
    {t.redemptionCount ? line('Redeemed', formatPaise(t.redeemedPaise)) : null}
    {t.redemptionCount ? line('Realized', t.realizedPaise === null ? 'Unknown' : `${t.realizedPaise >= 0 ? 'Gain' : 'Loss'} ${formatPaise(Math.abs(t.realizedPaise))}`) : null}
    {cmp ? line(`Compared with ${previousLabel}`, `${cmp.changePaise >= 0 ? '+' : '−'}${formatPaise(Math.abs(cmp.changePaise))}${cmp.changeTenths !== null ? ` (${cmp.changeTenths >= 0 ? '+' : '−'}${pctText(Math.abs(cmp.changeTenths))})` : ''}`) : null}
    {a.perPlan.length ? <View style={{ marginTop: space.sm, borderTopWidth: 1, borderTopColor: colors.border, paddingTop: space.sm }}>
      {a.perPlan.map((r) => <View key={r.planId} style={{ paddingVertical: 6 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12 }}>
          <Text style={{ color: colors.text, ...type.body, flex: 1 }} numberOfLines={1}>{r.name}</Text>
          <Text style={{ color: colors.text, ...type.bodyStrong }}>{formatPaise(r.contributedPaise)}</Text>
        </View>
        <Text style={{ color: colors.muted, ...type.caption }}>{[r.platform, `${r.contributions} contribution${r.contributions === 1 ? '' : 's'}`, r.redeemedPaise ? `redeemed ${formatPaise(r.redeemedPaise)}` : '', r.notRecorded ? `${r.notRecorded} date${r.notRecorded === 1 ? '' : 's'} not recorded` : ''].filter(Boolean).join(' · ')}</Text>
      </View>)}
    </View> : null}
  </View>;
}

/** Contributions per month (and redemptions, when any). Tapping a month selects it. Every bar has a spoken label. */
function Bars({ buckets, selected, onSelect, colors }: { buckets: MonthBucket[]; selected: string | null; onSelect: (month: string) => void; colors: Colors }) {
  const max = Math.max(1, ...buckets.map((b) => Math.max(b.contributedPaise, b.redeemedPaise)));
  const hasRedeemed = buckets.some((b) => b.redeemedPaise);
  const h = (p: number) => (p ? Math.max(3, Math.round((p / max) * PLOT)) : 0);
  const shown = buckets.find((b) => b.month === selected) ?? null;
  return <View>
    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 6, minWidth: '100%' }}>
        {buckets.map((b) => {
          const on = b.month === selected;
          return <Pressable key={b.month} onPress={() => onSelect(b.month)} accessibilityRole="button" accessibilityState={{ selected: on }}
            accessibilityLabel={`${b.label}: contributed ${formatPaise(b.contributedPaise)}${b.redeemedPaise ? `, redeemed ${formatPaise(b.redeemedPaise)}` : ''}`}
            style={{ alignItems: 'center', minWidth: 40, flex: 1, borderRadius: 8, paddingTop: 6, backgroundColor: on ? tint(SERIES[0], 0.12) : 'transparent' }}>
            <View style={{ height: PLOT, flexDirection: 'row', alignItems: 'flex-end', gap: 2 }}>
              <View style={{ width: hasRedeemed ? 10 : 18, height: h(b.contributedPaise), backgroundColor: on ? SERIES[0] : SERIES[1], borderTopLeftRadius: 4, borderTopRightRadius: 4 }} />
              {hasRedeemed ? <View style={{ width: 10, height: h(b.redeemedPaise), backgroundColor: palette.info, borderTopLeftRadius: 3, borderTopRightRadius: 3 }} /> : null}
            </View>
            <Text style={{ color: on ? colors.text : colors.muted, ...type.caption, marginTop: 4 }}>{b.label.slice(0, 3)}</Text>
          </Pressable>;
        })}
      </View>
    </ScrollView>
    <View style={{ flexDirection: 'row', gap: 14, marginTop: 8 }}>
      <Legend color={SERIES[0]} label="Contributed" colors={colors} />
      {hasRedeemed ? <Legend color={palette.info} label="Redeemed" colors={colors} /> : null}
    </View>
    {shown ? <Text style={{ color: colors.text, ...type.caption, marginTop: 6 }}>{shown.label}: {formatPaise(shown.contributedPaise)} contributed{shown.redeemedPaise ? `, ${formatPaise(shown.redeemedPaise)} redeemed` : ''}</Text> : null}
  </View>;
}

const Legend = ({ color, label, colors }: { color: string; label: string; colors: Colors }) => <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
  <View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: color }} /><Text style={{ color: colors.muted, ...type.caption }}>{label}</Text>
</View>;
