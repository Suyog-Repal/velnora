import { formatMinor as formatInvestment } from '../ui/currency';
import { CalendarDays, TrendingUp } from 'lucide-react-native';
import { categoryLabel } from '../utils/format';
import { AmountText, StatusChip } from '../ui/display';
import { useCallback, useEffect, useMemo, useState, useRef } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { SkeletonDashboard } from '../ui/motion';
import { palette } from '../../theme';
import { type } from '../../typography';
import { Button, Card, CategoryIcon, EmptyBlock, Segmented, type Colors } from '../ui/common';
import { DateRangeFields } from '../ui/CalendarDatePicker';
import { formatRange, localYmd, rangeToIsoInterval, validateRange } from '../services/dateUtils';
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
  const [error, setError] = useState('');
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
    if (!range) { setInvested(null); setData(null); setLoading(false); return; }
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
    } catch { setData(null); setLoadError('Your spending could not be loaded. Please try again.'); }
    finally { setLoading(false); }
  }, [period, customRange, scope]);
  useEffect(() => { void load(); }, [load, refreshKey]);

  const applyCustom = () => {
    const check = validateRange(from, to);
    if (!check.ok) { setError(check.error); return; }
    const interval = rangeToIsoInterval(from!, to!); // end date inclusive: [start of start day, start of the day after end day)
    if (!interval) { setError('Select valid dates.'); return; }
    setError(''); setCustomRange({ ...interval, label: formatRange(from, to) });
  };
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
    {period === 'custom' ? <Card colors={colors} style={{ marginTop: 14 }}>
      <Text style={{ ...type.cardTitle, color: colors.text, marginBottom: 12 }}>Custom date range</Text>
      <DateRangeFields purple from={from} to={to} colors={colors} onChange={(f, t) => { setFrom(f); setTo(t); setError(''); }} />
      {error ? <Text style={{ ...type.caption, color: palette.expenseText, marginTop: 6 }} accessibilityLiveRegion="polite">{error}</Text> : null}
      <Button purple title="Apply" onPress={applyCustom} disabled={!from || !to || (from > to)} />
    </Card> : null}

    {loading && !data ? <SkeletonDashboard cardColor={colors.card} borderColor={colors.border} />
      : loadError ? <View style={{ marginTop: 14 }}><EmptyBlock title="Couldn't load analytics" text={loadError} colors={colors} /><Button purple title="Try again" kind="ghost" onPress={() => void load()} /></View>
      : !data ? <EmptyBlock title="Pick a date range" text="Choose start and end dates to see where your money went." colors={colors} />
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
