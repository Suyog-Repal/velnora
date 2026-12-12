import { memo } from 'react';
import { Text, View } from 'react-native';
import { Check, Clock } from 'lucide-react-native';
import { isDarkScheme, palette } from '../../theme';
import type { Colors } from '../ui/common';
import type { CellState } from './displayModel';
export const CalendarCell = memo(function CalendarCell({ state, colors, selected, label, size = 36 }: {
  state: CellState; colors: Colors; selected?: boolean; label?: string; size?: number;
}) {
  const success = state === 'done' || state === 'partial';
  const color = success ? palette.incomeText : state === 'pending' ? palette.amber : state === 'failed' ? palette.expenseText : state === 'extra' ? palette.report : colors.muted;
  const bg = state === 'done' ? palette.calendarGreenFill : state === 'pending' ? palette.warningBg : state === 'failed' ? palette.dangerBg : state === 'extra' ? palette.emeraldSoft : 'transparent';
  const ring = state === 'partial' ? palette.incomeText : state === 'upcoming' ? palette.calendarRing : state === 'not_recorded' ? colors.muted : 'transparent';
  const badge = ['done', 'pending', 'failed', 'extra'].includes(state ?? '');
  return <View style={{ width: size + 6, height: size + 6, alignItems: 'center', justifyContent: 'center', borderRadius: (size + 6) / 2, borderWidth: selected ? 2 : 0, borderColor: palette.purpleFill }}>
    <View style={{ width: size, height: size, borderRadius: size / 2, backgroundColor: bg, borderWidth: ring === 'transparent' ? 0 : 1.5, borderColor: ring, borderStyle: state === 'not_recorded' ? 'dashed' : 'solid', alignItems: 'center', justifyContent: 'center' }}>
      <Text allowFontScaling={false} style={{ fontSize: size < 30 ? 10 : 14, fontWeight: success ? '500' : '400', color: success ? color : state === 'not_recorded' ? colors.muted : colors.text }}>{label}</Text>
      {badge && <View style={{ position: 'absolute', right: -3, top: -3, width: 15, height: 15, borderRadius: 8, backgroundColor: color, borderColor: colors.card, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' }}>
        {state === 'done' ? <Check size={10} color={isDarkScheme() ? palette.darkCanvas : palette.onNavy} /> :
          state === 'pending' ? <Clock size={10} color={colors.card} /> :
            <Text allowFontScaling={false} style={{ fontSize: 10, color: colors.card }}>{state === 'extra' ? '+' : '!'}</Text>}
      </View>}
    </View>
  </View>;
});
