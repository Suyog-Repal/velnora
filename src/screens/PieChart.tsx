import { memo } from 'react';
import { Pressable, Text, View } from 'react-native';
import Svg, { Circle, Path } from 'react-native-svg';
import { ChevronRight } from '../../icons';
import { palette, tint } from '../../theme';
import type { CategorySlice } from '../services/analyticsService';
import { CategoryIcon, Card, formatPaise, type Colors } from '../ui/common';
import { AmountText, PillButton } from '../ui/display';
import { toggleCategory } from '../ui/dashboardModel';
import { useAnimateNext } from '../ui/rows';
import { categoryLabel } from '../utils/format';

const radius = 84;
const fullTurn = 2 * Math.PI;
const point = (angle: number) => `${105 + radius * Math.cos(angle)} ${105 + radius * Math.sin(angle)}`;

export const pct = (tenths: number) => (tenths / 10).toFixed(1) + '%';

export const CategoryPieChart = memo(function CategoryPieChart({ slices, total, selected, onSelect, onDrill, colors, icons }: {
  slices: CategorySlice[]; total: number; selected: string | null; onSelect: (category: string | null) => void;
  onDrill: (category: string) => void; colors: Colors; icons?: Map<string, string | null>;
}) {
  const animate = useAnimateNext(200);
  const select = (category: string) => { animate(); onSelect(toggleCategory(selected, category)); };
  const active = slices.find((slice) => slice.category === selected);
  let offset = -Math.PI / 2;
  return <Card colors={colors}>
    <View style={{ alignItems: 'center' }}>
      <Svg width="100%" height={210} viewBox="0 0 210 210" accessibilityLabel={'Spending by category. ' + (active ? categoryLabel(active.category) + ' selected, ' + pct(active.percentTenths) : 'Total ' + formatPaise(total))}>
        {slices.map((slice) => {
          const sweep = (slice.totalPaise / total) * fullTurn;
          const start = offset;
          offset += sweep;
          const gap = Math.min(3 / radius, sweep * 0.35);
          const arc = sweep - gap;
          const stroke = { stroke: slice.color, strokeWidth: selected === slice.category ? 24 : 20, fill: 'none',
            opacity: selected && selected !== slice.category ? 0.3 : 1, onPress: () => select(slice.category) };
          return slices.length === 1
            ? <Circle key={slice.category} cx={105} cy={105} r={radius} {...stroke} />
            : <Path key={slice.category} d={`M${point(start)} A${radius} ${radius} 0 ${arc > Math.PI ? 1 : 0} 1 ${point(start + arc)}`}
                strokeLinecap="butt" {...stroke} />;
        })}
      </Svg>
      <View pointerEvents="none" style={{ position: 'absolute', top: 0, bottom: 0, left: 0, right: 0, alignItems: 'center', justifyContent: 'center' }}>
        <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 12, maxWidth: 142 }}>{active ? categoryLabel(active.category) : 'Total spent'}</Text>
        <AmountText colors={colors} paise={active?.totalPaise ?? total} sign="plain" style={{ fontSize: 26 }} />
        {active && <Text style={{ color: colors.muted, fontSize: 12 }}>{pct(active.percentTenths)} of spending</Text>}
      </View>
    </View>
    {slices.map((slice) => {
      const on = slice.category === selected;
      const name = categoryLabel(slice.category);
      return <View key={slice.category} style={{ borderRadius: 18, paddingHorizontal: 8, paddingBottom: on ? 8 : 0, backgroundColor: on ? tint(slice.color, 0.14) : undefined, opacity: selected && !on ? 0.7 : 1 }}>
        <Pressable onPress={() => select(slice.category)} accessibilityRole="button" accessibilityState={{ selected: on, expanded: on }}
          accessibilityLabel={name + ', ' + pct(slice.percentTenths) + ' of spending, ' + formatPaise(slice.totalPaise)} style={{ minHeight: 58, paddingVertical: 7 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
            <CategoryIcon icon={icons?.get(slice.category.toLowerCase())} label={name} color={slice.color} size={40} />
            <Text numberOfLines={1} style={{ flex: 1, color: colors.text, fontSize: 15, fontWeight: '500' }}>{name}</Text>
            <View style={{ alignItems: 'flex-end' }}>
              <AmountText colors={colors} paise={slice.totalPaise} sign="plain" style={{ fontSize: 15 }} />
              <Text style={{ color: colors.muted, fontSize: 12 }}>{pct(slice.percentTenths)}</Text>
            </View>
          </View>
          <View style={{ height: 6, borderRadius: 3, marginTop: 7, marginLeft: 49, overflow: 'hidden', backgroundColor: tint(slice.color, 0.16) }}>
            <View style={{ width: Math.min(100, slice.percentTenths / 10) + '%', height: 6, backgroundColor: slice.color, borderRadius: 3 }} />
          </View>
        </Pressable>
        {on && <PillButton colors={colors} label="View transactions" onPress={() => onDrill(slice.category)} icon={<ChevronRight color={palette.report} size={16} />} />}
      </View>;
    })}
  </Card>;
});
