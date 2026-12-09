/**
 * Investments > Calendar: plan dates and contributions by day. A dot is never a payment by itself: a plan date only
 * reads "Recorded" once its contribution was recorded.
 */
import { useMemo, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { palette, radius, space, tint } from '../../theme';
import { type } from '../../typography';
import { ChevronLeft, ChevronRight } from '../../icons';
import { formatPaise, readableOn, type Colors } from '../ui/common';
import { MONTH_NAMES, WEEKDAYS_SHORT, formatDisplayDate, monthCells, parseYmd, shiftMonth, toYmd, type Ymd } from '../services/dateUtils';
import { calendarMonth, dayTone, type InvestData } from './analytics';
import { DATE_STATUS_LABELS, type DateStatus } from './txnService';

type Tone = DateStatus | 'extra';
const TONE: Record<Tone, { color: (c: Colors) => string; filled: boolean; label: string }> = {
  done: { color: () => palette.emerald, filled: true, label: 'Recorded' },
  extra: { color: () => palette.emerald, filled: false, label: 'Extra contribution' },
  upcoming: { color: () => palette.accentText, filled: true, label: 'Upcoming' },
  pending: { color: () => palette.warning, filled: true, label: 'Pending' },
  failed: { color: () => palette.danger, filled: true, label: 'Failed' },
  cancelled: { color: (c) => c.muted, filled: false, label: 'Cancelled' },
  not_recorded: { color: (c) => c.muted, filled: true, label: 'Not recorded' },
};

export function InvestCalendar({ data, today, colors, onOpenPlan }: { data: InvestData; today: Ymd; colors: Colors; onOpenPlan: (planId: string) => void }) {
  const t = parseYmd(today)!;
  const [ym, setYm] = useState({ year: t.year, month0: t.month0 });
  const [picked, setPicked] = useState<Ymd | null>(today);
  const days = useMemo(() => calendarMonth(data, ym.year, ym.month0, today), [data, ym.year, ym.month0, today]);
  const cells = monthCells(ym.year, ym.month0);
  const move = (d: number) => { setYm((x) => shiftMonth(x.year, x.month0, d)); setPicked(null); };
  const day = picked ? days.get(picked) : undefined;
  const upcoming = [...days.entries()].sort(([a], [b]) => a.localeCompare(b))
    .flatMap(([date, entry]) => entry.scheduled.filter((event) => event.status === 'upcoming').map((event) => ({ date, event })));

  const nav = (Icon: typeof ChevronLeft, d: number, label: string) => <Pressable onPress={() => move(d)} accessibilityRole="button" accessibilityLabel={label}
    style={({ pressed }) => ({ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', opacity: pressed ? 0.6 : 1 })}><Icon color={colors.text} size={20} /></Pressable>;

  return <View>
    <View style={{ borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, padding: space.md }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: space.sm }}>
        {nav(ChevronLeft, -1, 'Previous month')}
        <Text style={{ color: colors.text, ...type.bodyStrong, flex: 1, textAlign: 'center' }}>{MONTH_NAMES[ym.month0]} {ym.year}</Text>
        {nav(ChevronRight, 1, 'Next month')}
      </View>
      <View style={{ flexDirection: 'row' }}>{WEEKDAYS_SHORT.map((w) => <Text key={w} style={{ flex: 1, textAlign: 'center', color: colors.muted, ...type.caption }}>{w}</Text>)}</View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 4 }}>
        {cells.map((n, i) => {
          if (n === null) return <View key={`e${i}`} style={{ width: `${100 / 7}%`, height: 48 }} />;
          const date = toYmd(ym.year, ym.month0, n);
          const d = days.get(date);
          const tone = d ? dayTone(d) : null;
          const on = picked === date;
          const st = tone ? TONE[tone] : null;
          const a11y = `${formatDisplayDate(date)}${d ? `: ${d.scheduled.map((e) => `${e.name} ${DATE_STATUS_LABELS[e.status]}`).join(', ')}${d.extraCount ? `, ${d.extraCount} extra contribution` : ''}` : ''}`;
          return <Pressable key={date} onPress={() => setPicked(date)} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={a11y}
            style={{ width: `${100 / 7}%`, height: 48, alignItems: 'center', justifyContent: 'center' }}>
            <View style={{ width: 36, height: 36, borderRadius: 18, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? palette.accentText : 'transparent', borderWidth: !on && date === today ? 1 : 0, borderColor: colors.border }}>
              <Text style={{ color: on ? readableOn(palette.accentText) : colors.text, ...type.captionStrong }}>{n}</Text>
            </View>
            {st ? <View style={{ position: 'absolute', bottom: 3, width: 7, height: 7, borderRadius: 4, borderWidth: 1.5, borderColor: st.color(colors), backgroundColor: st.filled ? st.color(colors) : 'transparent' }} /> : null}
          </Pressable>;
        })}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginTop: space.sm }}>
        {(['done', 'upcoming', 'not_recorded', 'pending', 'failed', 'extra'] as Tone[]).map((k) => <View key={k} style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
          <View style={{ width: 8, height: 8, borderRadius: 4, borderWidth: 1.5, borderColor: TONE[k].color(colors), backgroundColor: TONE[k].filled ? TONE[k].color(colors) : 'transparent' }} />
          <Text style={{ color: colors.muted, ...type.caption }}>{TONE[k].label}</Text>
        </View>)}
      </View>
    </View>

    <View style={{ marginTop: space.lg }}>
      <Text style={{ color: colors.text, ...type.heading }}>Upcoming</Text>
      <Text style={{ color: colors.muted, ...type.caption, marginTop: 4 }}>Planned contributions for {MONTH_NAMES[ym.month0]}</Text>
      {upcoming.length ? <View style={{ marginTop: space.md, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, overflow: 'hidden' }}>
        {upcoming.map(({ date, event }, index) => <Pressable key={date + event.planId} onPress={() => onOpenPlan(event.planId)}
          accessibilityRole="button" accessibilityLabel={event.name + ', ' + formatDisplayDate(date) + ', ' + formatPaise(event.amountPaise)}
          style={({ pressed }) => ({
            flexDirection: 'row', alignItems: 'center', gap: space.sm, padding: space.md, minHeight: 54,
            borderBottomWidth: index < upcoming.length - 1 ? 1 : 0, borderBottomColor: colors.border, opacity: pressed ? 0.65 : 1,
          })}>
          <Text style={{ color: palette.accentText, ...type.captionStrong, backgroundColor: tint(palette.accentText, 0.12), padding: 6, borderRadius: radius.sm }}>
            {parseYmd(date)!.day} {MONTH_NAMES[ym.month0].slice(0, 3)}
          </Text>
          <Text style={{ color: colors.text, ...type.bodyStrong, flex: 1 }} numberOfLines={2}>{event.name}</Text>
          <Text style={{ color: colors.text, ...type.amountSm }}>{formatPaise(event.amountPaise)}</Text>
        </Pressable>)}
      </View> : <Text style={{ color: colors.muted, ...type.body, marginTop: space.sm }}>No upcoming contributions this month.</Text>}
    </View>

    {picked ? <View style={{ marginTop: space.md }}>
      <Text style={{ color: colors.text, ...type.bodyStrong, marginBottom: space.sm }}>{formatDisplayDate(picked)}</Text>
      {!day ? <Text style={{ color: colors.muted, ...type.body }}>No plan dates or contributions.</Text> : <>
        {day.scheduled.map((e) => <Pressable key={e.planId} onPress={() => onOpenPlan(e.planId)} accessibilityRole="button" accessibilityLabel={`${e.name}, ${formatPaise(e.amountPaise)}, ${DATE_STATUS_LABELS[e.status]}. Open plan`}
          style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48, borderBottomWidth: 1, borderBottomColor: colors.border, opacity: pressed ? 0.7 : 1 })}>
          <View style={{ width: 8, height: 8, borderRadius: 4, borderWidth: 1.5, borderColor: TONE[e.status].color(colors), backgroundColor: TONE[e.status].filled ? TONE[e.status].color(colors) : 'transparent' }} />
          <Text style={{ color: colors.text, ...type.body, flex: 1 }} numberOfLines={1}>{e.name}</Text>
          <Text style={{ color: colors.muted, ...type.caption }}>{DATE_STATUS_LABELS[e.status]}</Text>
          <Text style={{ color: colors.text, ...type.bodyStrong }}>{formatPaise(e.amountPaise)}</Text>
        </Pressable>)}
        {day.extraCount ? <Text style={{ color: colors.text, ...type.body, paddingVertical: 10 }}>Extra contribution{day.extraCount === 1 ? '' : 's'}: {formatPaise(day.extraPaise)}</Text> : null}
        <Text style={{ color: colors.muted, ...type.caption, marginTop: 6 }}>Plan amounts are what the plan says, not what was paid. Open a plan to record a date.</Text>
      </>}
    </View> : null}
  </View>;
}
