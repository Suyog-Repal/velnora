import { memo, useEffect, useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { ChevronLeft, ChevronRight } from '../../icons';
import { palette, radius } from '../../theme';
import { type } from '../../typography';
import { formatMinor } from '../ui/currency';
import { currentMonth } from '../services/budgetService';
import { getServiceDb } from '../services/transactionService';
import {
  buildDaily, buildMonthly, buildWeekly, hasActivity, loadPoints, monthLabel, niceScale, shiftMonth, totalsOf,
  type SeriesBucket, type SeriesView, type TxnPoint,
} from '../services/cashFlowSeries';
import type { Colors } from '../ui/common';
import { readableOn } from '../ui/common';

/** Day-wise / week-wise / month-wise income-vs-expense chart, drawn with plain Views (no chart dependency). */

const PLOT_HEIGHT = 150;
const VIEWS: { id: SeriesView; label: string }[] = [{ id: 'daily', label: 'Daily' }, { id: 'weekly', label: 'Weekly' }, { id: 'monthly', label: 'Monthly' }];

/** Axis labels only: compact, symbol-free (the currency is shown on every full amount). */
function compact(paise: number): string {
  const r = paise / 100;
  if (r >= 10_000_000) return `${+(r / 10_000_000).toFixed(1)}Cr`;
  if (r >= 100_000) return `${+(r / 100_000).toFixed(1)}L`;
  if (r >= 1000) return `${+(r / 1000).toFixed(1)}k`;
  return String(Math.round(r));
}

export const SpendingOverview = memo(function SpendingOverview({ scope, refreshKey, colors }: {
  scope: string | null;
  /** Changes whenever transactions are added / edited / deleted / synced, so the chart re-queries. */
  refreshKey: unknown;
  colors: Colors;
}) {
  const nowMonth = currentMonth();
  const [month, setMonth] = useState(nowMonth);
  const [view, setView] = useState<SeriesView>('daily');
  const [points, setPoints] = useState<TxnPoint[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);

  // Monthly view needs 6 months of history; daily/weekly need only the selected month. One query either way.
  const fromMonth = view === 'monthly' ? shiftMonth(month, -5) : month;
  useEffect(() => {
    let live = true;
    let db;
    try { db = getServiceDb(); } catch { return; }
    loadPoints(db, scope, fromMonth, month)
      .then((p) => { if (live) { setPoints(p); setFailed(false); } })
      .catch(() => { if (live) setFailed(true); });
    return () => { live = false; };
  }, [scope, fromMonth, month, refreshKey]);

  const buckets = useMemo<SeriesBucket[]>(() => {
    const p = points ?? [];
    return view === 'daily' ? buildDaily(p, month) : view === 'weekly' ? buildWeekly(p, month) : buildMonthly(p, month);
  }, [points, view, month]);

  // Header totals always describe the selected month, with the same rows the chart uses.
  const monthTotals = useMemo(() => {
    const p = (points ?? []).filter((x) => { const d = new Date(x.date); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` === month; });
    return totalsOf(buildDaily(p, month), p);
  }, [points, month]);

  // Default selection: the bucket holding today in the current month, otherwise the last bucket; reset on view/month change.
  useEffect(() => {
    const now = new Date();
    const today = month === nowMonth ? buckets.find((b) => b.from.d <= now.getDate() && b.to.d >= now.getDate()) : undefined;
    setSelected((today ?? buckets[buckets.length - 1])?.key ?? null);
  }, [view, month]); // eslint-disable-line react-hooks/exhaustive-deps

  const active = hasActivity(buckets);
  const current = buckets.find((b) => b.key === selected) ?? null;
  const net = monthTotals.netPaise;
  const canNext = month < nowMonth;
  const signed = (p: number) => `${p > 0 ? '+' : ''}${formatMinor(p)}`;
  const toneOf = (p: number) => (p > 0 ? palette.accentText : p < 0 ? palette.expenseText : colors.text);
  const flow = monthTotals.incomePaise + monthTotals.expensePaise;
  const incomeShare = flow > 0 ? monthTotals.incomePaise / flow : 0.5;
  const round = (enabled: boolean) => ({ pressed }: { pressed: boolean }) => ({
    width: 36, height: 36, borderRadius: 18, alignItems: 'center' as const, justifyContent: 'center' as const, borderWidth: 1, borderColor: colors.border,
    backgroundColor: pressed && enabled ? colors.canvas : colors.card, opacity: enabled ? 1 : 0.35,
  });

  return <View style={{ backgroundColor: colors.card, borderColor: colors.border, borderWidth: 1, borderRadius: radius.lg, padding: 16 }}>
    {/* Month and its net, with the month switcher on the right. */}
    <View style={{ flexDirection: 'row', alignItems: 'flex-start' }}>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ ...type.captionStrong, color: colors.muted }} accessibilityRole="header">{monthLabel(month)}</Text>
        <Text style={{ ...type.amountLg, color: toneOf(net), marginTop: 2 }} accessibilityLabel={`Net cash flow ${signed(net)}`} numberOfLines={1} adjustsFontSizeToFit>{signed(net)}</Text>
        <Text style={{ ...type.caption, color: colors.muted }}>Net cash flow</Text>
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <Pressable onPress={() => setMonth(shiftMonth(month, -1))} accessibilityRole="button" accessibilityLabel="Previous month" hitSlop={6} style={round(true)}>
          <ChevronLeft size={18} color={colors.text} strokeWidth={2.2} />
        </Pressable>
        <Pressable onPress={() => canNext && setMonth(shiftMonth(month, 1))} disabled={!canNext} accessibilityRole="button" accessibilityLabel="Next month" accessibilityState={{ disabled: !canNext }} hitSlop={6} style={round(canNext)}>
          <ChevronRight size={18} color={colors.text} strokeWidth={2.2} />
        </Pressable>
      </View>
    </View>

    {/* Income against expenses: the two totals and one bar showing how they compare. */}
    <View style={{ flexDirection: 'row', marginTop: 14 }}>
      <Total label="Income" value={formatMinor(monthTotals.incomePaise)} dot={palette.emerald} colors={colors} />
      <Total label="Expenses" value={formatMinor(monthTotals.expensePaise)} dot={palette.danger} colors={colors} alignEnd />
    </View>
    <View style={{ flexDirection: 'row', height: 6, borderRadius: 3, overflow: 'hidden', marginTop: 8, backgroundColor: colors.border }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {flow > 0 ? <>
        <View style={{ flex: incomeShare, backgroundColor: palette.emerald }} />
        <View style={{ width: 2 }} />
        <View style={{ flex: 1 - incomeShare, backgroundColor: palette.danger }} />
      </> : null}
    </View>

    <View accessibilityRole="tablist" style={{ flexDirection: 'row', backgroundColor: colors.canvas, borderRadius: radius.pill, padding: 3, marginTop: 16, borderWidth: 1, borderColor: colors.border }}>
      {VIEWS.map((v) => {
        const on = view === v.id;
        return <Pressable key={v.id} onPress={() => setView(v.id)} accessibilityRole="tab" accessibilityState={{ selected: on }}
          style={{ flex: 1, minHeight: 34, alignItems: 'center', justifyContent: 'center', borderRadius: 17, backgroundColor: on ? palette.emerald : 'transparent' }}>
          <Text style={{ ...type.chip, color: on ? readableOn(palette.emerald) : colors.muted }}>{v.label}</Text>
        </Pressable>;
      })}
    </View>

    {points === null && !failed ? <Text style={{ ...type.caption, color: colors.muted, textAlign: 'center', marginVertical: 40 }}>Loading…</Text>
      : failed ? <Text style={{ ...type.body, color: colors.muted, textAlign: 'center', marginVertical: 40 }}>Couldn't load your cash flow. Pull to refresh or reopen the app.</Text>
      : !active ? <View style={{ alignItems: 'center', paddingVertical: 36 }}>
          <Text style={{ ...type.cardTitle, color: colors.text }}>No transactions in {monthLabel(month)}</Text>
          <Text style={{ ...type.caption, color: colors.muted, marginTop: 4, textAlign: 'center' }}>Income and expenses you record will appear here day by day.</Text>
        </View>
      : <>
        <Legend colors={colors} />
        <Chart buckets={buckets} view={view} selected={selected} onSelect={setSelected} colors={colors} />
        {/* The tapped day, week or month in one line. Its payments are in Recent transactions below. */}
        {current ? <View style={{ flexDirection: 'row', alignItems: 'center', marginTop: 12, paddingVertical: 10, paddingHorizontal: 12, borderRadius: radius.md, backgroundColor: colors.canvas, borderWidth: 1, borderColor: colors.border }} accessibilityLiveRegion="polite"
          accessible accessibilityLabel={`${current.detail}. Income ${formatMinor(current.incomePaise)}. Expenses ${formatMinor(current.expensePaise)}. Net ${signed(current.netPaise)}.`}>
          <Text style={{ ...type.captionStrong, color: colors.text, flex: 1.3 }} numberOfLines={2}>{view === 'daily' ? current.detail.replace(/ \d{4}$/, '') : current.detail}</Text>
          <Detail label="In" value={formatMinor(current.incomePaise)} color={palette.accentText} colors={colors} />
          <Detail label="Out" value={formatMinor(current.expensePaise)} color={palette.expenseText} colors={colors} />
          <Detail label="Net" value={signed(current.netPaise)} color={toneOf(current.netPaise)} colors={colors} />
        </View> : null}
      </>}
  </View>;
});

function Total({ label, value, dot, colors, alignEnd }: { label: string; value: string; dot: string; colors: Colors; alignEnd?: boolean }) {
  return <View style={{ flex: 1, alignItems: alignEnd ? 'flex-end' : 'flex-start' }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <View style={{ width: 8, height: 8, borderRadius: 4, backgroundColor: dot }} />
      <Text style={{ ...type.caption, color: colors.muted }}>{label}</Text>
    </View>
    <Text style={{ ...type.amountMd, color: colors.text, marginTop: 2 }} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
  </View>;
}

function Detail({ label, value, color, colors }: { label: string; value: string; color: string; colors: Colors }) {
  return <View style={{ flex: 1, alignItems: 'flex-end' }}>
    <Text style={{ ...type.caption, color: colors.muted }}>{label}</Text>
    <Text style={{ ...type.captionStrong, color, fontVariant: ['tabular-nums'] }} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
  </View>;
}

function Legend({ colors }: { colors: Colors }) {
  return <View style={{ flexDirection: 'row', gap: 16, marginTop: 14, marginBottom: 6 }}>
    {[['Income', palette.emerald], ['Expenses', palette.danger]].map(([l, c]) => <View key={l} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <View style={{ width: 10, height: 10, borderRadius: 3, backgroundColor: c }} /><Text style={{ ...type.caption, color: colors.muted }}>{l}</Text>
    </View>)}
  </View>;
}

/** Every bucket of the period fits the card: no sideways scrolling. Bars are as wide as the space allows. */
function Chart({ buckets, view, selected, onSelect, colors }: { buckets: SeriesBucket[]; view: SeriesView; selected: string | null; onSelect: (key: string) => void; colors: Colors }) {
  // Measured, not estimated: the real plot width depends on screen padding, card padding and the axis column.
  const [width, setWidth] = useState(0);
  const max = Math.max(0, ...buckets.map((b) => Math.max(b.incomePaise, b.expensePaise)));
  const scale = niceScale(max, 3);
  const AXIS_W = 36;
  const colW = width > 0 && buckets.length ? width / buckets.length : 0;
  // Daily: the two bars fill the column (31 days on a phone leave about 9 dp each). Weekly/monthly: capped, with a gap.
  const gap = view === 'daily' ? 0.5 : 3;
  const barW = view === 'daily' ? Math.max(2, (colW - 1.5 - gap) / 2) : Math.max(4, Math.min(18, Math.floor((colW - 4 - gap) / 2)));
  const h = (v: number) => (v > 0 ? Math.max(3, Math.round((v / scale.max) * PLOT_HEIGHT)) : 0);
  // Daily labels: day 1 and every 5th day, so they never collide.
  const showLabel = (i: number) => view !== 'daily' || i === 0 || (i + 1) % 5 === 0;

  return <View style={{ flexDirection: 'row' }}>
    <View style={{ width: AXIS_W, height: PLOT_HEIGHT, marginTop: 6 }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      {scale.ticks.map((t) => <Text key={t} style={{ ...type.caption, color: colors.muted, position: 'absolute', right: 6, bottom: (t / scale.max) * PLOT_HEIGHT - 8, fontVariant: ['tabular-nums'] }}>{compact(t)}</Text>)}
    </View>
    <View style={{ flex: 1 }} onLayout={(e) => setWidth(Math.floor(e.nativeEvent.layout.width))}>
      <View style={{ height: PLOT_HEIGHT, marginTop: 6 }}>
        {scale.ticks.map((t) => <View key={t} style={{ position: 'absolute', left: 0, right: 0, bottom: (t / scale.max) * PLOT_HEIGHT, height: 1, backgroundColor: colors.border }} />)}
        {colW > 0 ? <View style={{ flexDirection: 'row', height: PLOT_HEIGHT }}>
          {buckets.map((b) => {
            const on = b.key === selected;
            const dim = selected !== null && !on;
            return <Pressable key={b.key} onPress={() => onSelect(b.key)} accessibilityRole="button" accessibilityState={{ selected: on }} hitSlop={{ top: 8, bottom: 24 }}
              accessibilityLabel={`${b.detail}. Income ${formatMinor(b.incomePaise)}. Expenses ${formatMinor(b.expensePaise)}.`}
              style={{ width: colW, height: PLOT_HEIGHT, flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'center', gap, backgroundColor: on ? `${palette.emerald}1F` : 'transparent', borderRadius: 4 }}>
              <View style={{ width: barW, height: h(b.incomePaise), backgroundColor: palette.emerald, opacity: dim ? 0.55 : 1, borderTopLeftRadius: 2, borderTopRightRadius: 2 }} />
              <View style={{ width: barW, height: h(b.expensePaise), backgroundColor: palette.danger, opacity: dim ? 0.55 : 1, borderTopLeftRadius: 2, borderTopRightRadius: 2 }} />
            </Pressable>;
          })}
        </View> : null}
      </View>
      <View style={{ flexDirection: 'row', marginTop: 4, height: 18 }}>
        {colW > 0 ? buckets.map((b, i) => <View key={b.key} style={{ width: colW, alignItems: 'center', overflow: 'visible' }}>
          {showLabel(i) || b.key === selected ? <Text numberOfLines={1} style={{ ...type.caption, width: 44, textAlign: 'center', color: b.key === selected ? colors.text : colors.muted, fontWeight: b.key === selected ? '700' : '400', fontVariant: ['tabular-nums'] }}>{b.label}</Text> : null}
        </View>) : null}
      </View>
    </View>
  </View>;
}
