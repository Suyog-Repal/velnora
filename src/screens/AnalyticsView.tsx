import { formatMinor as formatInvestment } from '../ui/currency';
import { ArrowRight, CalendarDays, ChartPie, TrendingUp } from 'lucide-react-native';
import { categoryLabel } from '../utils/format';
import { AmountText, IconTile, PillButton, StatusChip } from '../ui/display';
import { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SkeletonDashboard } from '../ui/motion';
import { palette } from '../../theme';
import { type } from '../../typography';
import { Button, Card, CategoryIcon, EmptyBlock, Segmented, type Colors } from '../ui/common';
import { DatePickerModal } from '../ui/CalendarDatePicker';
import { ANALYTICS_PRESETS, analyticsPresetRange, compactRangeLabel, formatDisplayDate, localYmd, rangeToIsoInterval, validateRange, type AnalyticsPreset } from '../services/dateUtils';
import { CategoryPieChart, pct } from './PieChart';
import { categoryBreakdown, previousMonth, type CategoryBreakdown } from '../services/analyticsService';
import { listCategories } from '../services/categoryService';
import { monthLabel } from '../services/cashFlowSeries';
import { currentMonth, monthRange } from '../services/budgetService';
import { getServiceDb } from '../services/transactionService';
import { MonthlyReportView } from './MonthlyReportView';

export function AnalyticsView({ scope, colors, refreshKey, onDrill, initialSection = 'spending', initialPeriod = 'this' }: { scope: string | null; colors: Colors; refreshKey: number; onDrill: (category: string, range: { from: string; to: string }) => void; initialPeriod?: 'this' | 'prev';
  /** Home "Monthly Report" shortcut opens the existing report section directly. */
  initialSection?: 'spending' | 'report' }) {
  const [section, setSection] = useState<'spending' | 'report'>(initialSection);
  const [period, setPeriod] = useState<'this' | 'prev' | 'custom'>(initialPeriod);
  const [from, setFrom] = useState<string | null>(null); const [to, setTo] = useState<string | null>(null);
  const [customRange, setCustomRange] = useState<{ start: string; end: string; label: string } | null>(null);
  const [rangeEditor, setRangeEditor] = useState(true);
  const [picker, setPicker] = useState<'start' | 'end' | null>(null);
  const [preset, setPreset] = useState<AnalyticsPreset | null>(null);
  const [data, setData] = useState<CategoryBreakdown | null>(null);
  const [invested, setInvested] = useState<number | null>(null);
  const [icons, setIcons] = useState<Map<string, string | null>>(new Map());
  const [loading, setLoading] = useState(true);
  const loadedRange = useRef('');
  const [loadError, setLoadError] = useState('');
  const [selected, setSelected] = useState<string | null>(null);

  const load = useCallback(async () => {
    const cm = currentMonth();
    const range = period === 'this' ? monthRange(cm) : period === 'prev' ? monthRange(previousMonth(cm)) : customRange;
    setSelected(null); setLoadError('');
    if (!range) { loadedRange.current = ""; setInvested(null); setData(null); setLoading(false); return; }
    const rangeKey = `${range.start}|${range.end}|${scope ?? ''}`;
    if (loadedRange.current !== rangeKey) { setInvested(null); setData(null); } // new period: placeholder, never the previous period's figures
    loadedRange.current = rangeKey;
    setLoading(true);
    try {
      const db = getServiceDb();
      const [breakdown, investment] = await Promise.all([
        categoryBreakdown(db, scope, range),
        db.getFirstAsync<{ paise: number }>(`SELECT COALESCE(SUM(amount_paise), 0) AS paise
          FROM v_transaction_presentation WHERE user_id IS ? AND classification = 'investment'
          AND direction = 'expense' AND possible_duplicate_of IS NULL AND transaction_date >= ? AND transaction_date < ?`, scope, range.start, range.end),
      ]);
      if (loadedRange.current !== rangeKey) return;
      setInvested(investment?.paise ?? 0);
      setData(breakdown);
      setIcons(new Map((await listCategories(db, scope)).map((c) => [c.name.toLowerCase(), c.icon])));
    } catch {
      if (loadedRange.current === rangeKey) { setData(null); setLoadError('Your spending could not be loaded. Please try again.'); }
    } finally { if (loadedRange.current === rangeKey) setLoading(false); }
  }, [period, customRange, scope]);
  useEffect(() => { void load(); }, [load, refreshKey]);

  const applyCustom = () => {
    const check = validateRange(from, to);
    if (!check.ok) return;
    const interval = rangeToIsoInterval(from!, to!);
    if (!interval) return;
    setCustomRange({ ...interval, label: compactRangeLabel(from!, to!) }); setRangeEditor(false);
  };
  const valid = validateRange(from, to);
  const dateField = (field: 'start' | 'end', value: string | null) => <Pressable onPress={() => setPicker(field)} accessibilityRole="button"
    accessibilityLabel={(field === 'start' ? 'Start' : 'End') + ' date, ' + (formatDisplayDate(value) || 'Select date')}
    style={{ flex: 1, minWidth: 0, minHeight: 54, borderRadius: 16, justifyContent: 'center', padding: 8, gap: 4,
      borderWidth: picker === field ? 1.5 : StyleSheet.hairlineWidth, borderColor: picker === field ? palette.purpleFill : colors.border, backgroundColor: colors.canvas }}>
    <Text style={{ color: colors.muted, fontSize: 11 }}>{field === 'start' ? 'Start' : 'End'}</Text>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}><CalendarDays size={15} color={colors.muted} />
      <Text style={{ color: value ? colors.text : colors.muted, fontSize: 14, fontWeight: '500', flex: 1 }}>{formatDisplayDate(value).replace(/^0/, '') || 'Select date'}</Text>
    </View>
  </Pressable>;
  const periodLabel = period === 'this' ? monthLabel(currentMonth()) : period === 'prev' ? monthLabel(previousMonth(currentMonth())) : customRange?.label ?? 'Custom range';
  // Descriptive facts straight from the breakdown (slices are sorted by amount, so the first is the largest).
  const top = useMemo(() => (data && !data.isEmpty ? data.slices[0] : null), [data]);

  const switcher = <View style={{ marginBottom: 14 }}><Segmented purple colors={colors} value={section} onChange={setSection} options={[['spending', 'Spending'], ['report', 'Monthly report']] as const} /></View>;
  if (section === 'report') return <View>{switcher}<MonthlyReportView scope={scope} colors={colors} refreshKey={refreshKey} /></View>;

  return <View>
    {switcher}
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
      {([['this', 'This month'], ['prev', 'Last month'], ['custom', 'Custom']] as const).map(([id, label]) => <Pressable key={id}
        accessibilityRole="button" accessibilityState={{ selected: period === id }} onPress={() => setPeriod(id)}
        style={{ minHeight: 44, borderRadius: 99, paddingHorizontal: 10, flexDirection: 'row', gap: 5, alignItems: 'center', borderWidth: StyleSheet.hairlineWidth,
          borderColor: period === id ? palette.purpleFill : colors.border, backgroundColor: period === id ? palette.purpleFill : colors.card }}>
        {id === 'custom' && <CalendarDays size={14} color={period === id ? palette.onNavy : palette.report} />}
        <Text style={{ color: period === id ? palette.onNavy : colors.text, fontSize: 13, fontWeight: '500' }}>{label}</Text>
      </Pressable>)}
    </View>
    {period === 'custom' && (!rangeEditor && customRange ? <Card colors={colors} style={{ marginTop: 14, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <CalendarDays size={18} color={palette.report} />
      <Text style={{ flex: 1, color: colors.text, fontWeight: '500' }}>{customRange.label}</Text>
      <PillButton label="Edit" colors={colors} onPress={() => {
        const appliedFrom = localYmd(new Date(customRange.start));
        const appliedTo = localYmd(new Date(Date.parse(customRange.end) - 1));
        setFrom(appliedFrom); setTo(appliedTo); setRangeEditor(true);
      }} />
    </Card> : <Card colors={colors} style={{ marginTop: 14, gap: 10, borderRadius: 20 }}>
      <Text style={{ color: colors.text, fontSize: 15, fontWeight: '500' }}>Choose a range</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }}>
        {ANALYTICS_PRESETS.map(([id, label]) => <Pressable key={id} accessibilityRole="button" accessibilityState={{ selected: preset === id }}
          onPress={() => { const range = analyticsPresetRange(id); setFrom(range.from); setTo(range.to); setPreset(id); }}
          style={{ minHeight: 44, justifyContent: 'center', borderRadius: 99, paddingHorizontal: 10, borderWidth: StyleSheet.hairlineWidth,
            borderColor: preset === id ? palette.purpleFill : colors.border, backgroundColor: preset === id ? palette.emeraldSoft : colors.card }}>
          <Text style={{ color: preset === id ? palette.report : colors.muted, fontSize: 13 }}>{label}</Text>
        </Pressable>)}
      </ScrollView>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        {dateField('start', from)}<ArrowRight size={17} color={colors.muted} />{dateField('end', to)}
      </View>
      {from && to && !valid.ok && <Text style={{ color: palette.expenseText, fontSize: 12 }} accessibilityLiveRegion="polite">{to < from ? 'End date must be after the start date' : valid.error}</Text>}
      <Pressable onPress={applyCustom} accessibilityRole="button" accessibilityState={{ disabled: !valid.ok }} disabled={!valid.ok}
        style={{ minHeight: 48, borderRadius: 99, alignItems: 'center', justifyContent: 'center', backgroundColor: valid.ok ? palette.purpleFill : palette.emeraldSoft }}>
        <Text style={{ color: valid.ok ? palette.onNavy : colors.muted, fontSize: 15, fontWeight: '500' }}>Apply</Text>
      </Pressable>
      {(!from || !to) && <Text style={{ color: colors.muted, fontSize: 12, textAlign: 'center' }}>Choose {!from ? 'a start' : 'an end'} date to continue</Text>}
      <DatePickerModal purple colors={colors} visible={picker !== null} title={picker === 'start' ? 'Start date' : 'End date'}
        value={picker === 'start' ? from : to} min={picker === 'end' ? from : null} onCancel={() => setPicker(null)}
        onConfirm={(value) => { if (picker === 'start') setFrom(value); else setTo(value); setPreset(null); setPicker(null); }} />
    </Card>)}

    {loading && !data ? <SkeletonDashboard cardColor={colors.card} borderColor={colors.border} />
      : loadError ? <View style={{ marginTop: 14 }}><EmptyBlock title="Couldn't load analytics" text={loadError} colors={colors} /><Button purple title="Try again" kind="ghost" onPress={() => void load()} /></View>
      : !data ? <View style={{ alignItems: 'center', gap: 9, marginTop: 32, paddingHorizontal: 12 }}>
          <IconTile size={56} color={palette.report}><ChartPie size={24} color={palette.report} /></IconTile>
          <Text style={{ color: colors.text, fontSize: 15, fontWeight: '500' }}>Pick a date range</Text>
          <Text style={{ color: colors.muted, fontSize: 13, textAlign: 'center' }}>Choose start and end dates to see where your money went.</Text>
        </View>
      : <>
        <Card colors={colors} style={{ marginTop: 14, borderRadius: 20 }}>
          <Text style={{ fontSize: 13, color: colors.muted }}>{periodLabel}</Text>
          <AmountText colors={colors} paise={data.totalPaise} sign="plain" style={{ fontSize: 30, marginTop: 3 }} />
          <Text style={{ ...type.caption, color: colors.muted }}>Total spent · {data.slices.length} {data.slices.length === 1 ? 'category' : 'categories'}</Text>
          {(invested ?? 0) > 0 && <View style={{ alignSelf: 'flex-start', marginTop: 8 }}><StatusChip tone="investment" colors={colors}
            icon={<TrendingUp size={14} color={palette.investmentText} />} label={formatInvestment(invested!) + ' invested, not counted'} /></View>}
          {top && <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9, marginTop: 12, paddingTop: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }}>
            <CategoryIcon icon={icons.get(top.category.toLowerCase())} label={categoryLabel(top.category)} color={top.color} size={40} />
            <View style={{ flex: 1 }}><Text style={{ ...type.caption, color: colors.muted }}>Largest category</Text><Text style={{ color: colors.text, fontSize: 15, fontWeight: '500' }}>{categoryLabel(top.category)}</Text></View>
            <View style={{ alignItems: 'flex-end' }}><AmountText colors={colors} paise={top.totalPaise} sign="plain" /><Text style={{ ...type.caption, color: colors.muted }}>{pct(top.percentTenths)}</Text></View>
          </View>}
        </Card>
        {data.isEmpty ? <EmptyBlock title={`No spending in ${periodLabel}`} text="Add expenses and they will be grouped by category here." colors={colors} /> : <>
          <Text style={{ fontSize: 16, fontWeight: '500', color: colors.text, marginTop: 20, marginBottom: 9 }}>Spending by category</Text>
          <CategoryPieChart slices={data.slices} total={data.totalPaise} selected={selected} onSelect={setSelected} colors={colors} icons={icons} onDrill={(category) => {
            if (period === 'custom') {
              if (customRange) onDrill(category, { from: localYmd(new Date(customRange.start)), to: localYmd(new Date(Date.parse(customRange.end) - 1)) });
            } else {
              const month = period === 'this' ? currentMonth() : previousMonth(currentMonth());
              const interval = monthRange(month);
              onDrill(category, { from: localYmd(new Date(interval.start)), to: localYmd(new Date(Date.parse(interval.end) - 1)) });
            }
          }} />
        </>}
      </>}
  </View>;
}
