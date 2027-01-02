import { memo, useState, type ComponentType, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View, type TextStyle } from 'react-native';
import { Pencil } from '../../icons';
import { palette, radius, tint } from '../../theme';
import { type } from '../../typography';
import { amountDisplay, compactAmount } from './displayModel';
import type { Colors } from './common';

export const AmountText = memo(function AmountText({ paise, colors, sign, muted, style, fit }: {
  paise: number; colors: Colors; sign?: 'signed' | 'plain'; muted?: boolean; style?: TextStyle; fit?: boolean;
}) {
  const [width, setWidth] = useState(0);
  const [measurement, setMeasurement] = useState<{ value: string; width: number } | null>(null);
  const [compactMeasure, setCompactMeasure] = useState<{ value: string; width: number } | null>(null);
  const value = amountDisplay(paise, sign);
  const textStyle: TextStyle = {
    fontWeight: '500', fontVariant: ['tabular-nums'],
    color: muted ? colors.muted : value.tone === 'success' ? palette.incomeText : colors.text,
    ...style,
  };
  const compact = fit && width > 0 && measurement?.value === value.text && measurement.width * 0.8 > width;
  const display = compact ? compactAmount(paise, sign) : value.text;
  // Preserve the exact paise even when a compact amount is unusually long at large font scales.
  const compactWidth = compactMeasure?.value === display ? compactMeasure.width : 0;
  const compactScale = compact && compactWidth > 0 ? Math.min(1, (width - 1) / (compactWidth * 0.8)) : 1;
  const displayStyle = compactScale < 1 ? { ...textStyle, fontSize: Math.max(1, (textStyle.fontSize ?? 14) * compactScale) } : textStyle;
  const text = <Text numberOfLines={1} ellipsizeMode="clip" adjustsFontSizeToFit minimumFontScale={0.8}
    accessibilityLabel={value.text} style={displayStyle}>{Array.from(display).join('\u2060')}</Text>;
  if (!fit) return text;
  return <View onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
    {text}
    <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
      style={{ position: 'absolute', left: 0, width: 2000, opacity: 0, alignItems: 'flex-start' }}>
      <Text numberOfLines={1} style={textStyle} onLayout={(event) => {
        const measured = event.nativeEvent.layout.width;
        setMeasurement((old) => old?.value === value.text && old.width === measured ? old : { value: value.text, width: measured });
      }}>{value.text}</Text>
      {compact && <Text numberOfLines={1} style={textStyle} onLayout={(event) => {
        const measured = event.nativeEvent.layout.width;
        setCompactMeasure((old) => old?.value === display && old.width === measured ? old : { value: display, width: measured });
      }}>{display}</Text>}
    </View>
  </View>;
});

export const SectionLabel = memo(function SectionLabel({ children, colors }: { children: ReactNode; colors: Colors }) {
  return <Text accessibilityRole="header" style={{ color: colors.muted, fontSize: 13, fontWeight: '500', marginTop: 16, marginBottom: 8 }}>{children}</Text>;
});

export const StatusChip = memo(function StatusChip({ label, tone = 'neutral', icon, colors, onPress, emphasized }: {
  label: string; tone?: 'neutral' | 'success' | 'warning' | 'accent' | 'danger' | 'investment'; icon?: ReactNode; colors: Colors; onPress?: () => void; emphasized?: boolean;
}) {
  const color = { neutral: emphasized ? colors.text : colors.muted, success: palette.incomeText, warning: palette.amber, accent: palette.report, investment: palette.investmentText, danger: palette.expenseText }[tone];
  const background = { neutral: palette.neutralBg, success: palette.successBg, warning: palette.warningBg,
    accent: palette.emeraldSoft, investment: palette.infoBg, danger: palette.dangerBg }[tone];
  const chip = <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, maxWidth: '100%', backgroundColor: background, borderRadius: radius.pill, paddingHorizontal: 9, paddingVertical: 5 }}>{icon}<Text style={{ color, flexShrink: 1, fontWeight: '500', fontSize: 12 }}>{label}</Text></View>;
  return onPress ? <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress} style={{ minHeight: 44, minWidth: 44, justifyContent: 'center' }}>{chip}</Pressable> : chip;
});

export function cardSurface(colors: Colors) {
  return { backgroundColor: colors.card, borderColor: colors.border, borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.lg };
}

export const DetailsCard = memo(function DetailsCard({ rows, colors, footer }: { rows: readonly { label: string; value: ReactNode; icon?: ReactNode; id?: string }[]; colors: Colors; footer?: ReactNode }) {
  return <View style={[cardSurface(colors), { paddingHorizontal: 12 }]}>
    {rows.map(({ label, value, icon, id }, index) => <View key={id ?? label} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingVertical: 8, borderTopWidth: index ? StyleSheet.hairlineWidth : 0, borderColor: colors.border }}>
      {icon}<Text style={{ color: colors.muted, flex: 1, fontSize: 13 }}>{label}</Text>
      <Text selectable style={{ color: colors.text, flex: 1.55, textAlign: 'right', fontSize: 13 }}>{value}</Text>
    </View>)}
    {footer}
  </View>;
});

export const SheetHero = memo(function SheetHero({ title, art, amount, caption, chips, colors, titleSize = 19, titleLines }: {
  title: string; art?: ReactNode; amount?: ReactNode; caption?: string; chips?: ReactNode; colors: Colors; titleSize?: number; titleLines?: number;
}) {
  return <View style={{ alignItems: 'center', gap: 6, marginBottom: 16 }}>
    {art}<Text accessibilityRole="header" numberOfLines={titleLines} style={{ color: colors.text, fontSize: titleSize, fontWeight: '500', textAlign: 'center' }}>{title}</Text>
    {amount}{caption && <Text style={{ color: colors.muted, fontSize: 13, textAlign: 'center' }}>{caption}</Text>}
    {chips && <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', alignItems: 'center', gap: 6 }}>{chips}</View>}
  </View>;
});

/** Home Quick access shortcut: a round tinted icon with its name underneath. */
/** Rows of four equal columns; further shortcuts wrap to the next row from the left. */
export function ShortcutGrid({ children }: { children: ReactNode }) {
  return <View style={shortcut.grid}>{children}</View>;
}

/** One cell of a ShortcutGrid: icon on top, name below (a name of several words may take two lines). */
export const RoundShortcut = memo(function RoundShortcut({ label, accessibilityLabel, icon: Icon, color, colors, onPress, badge }: {
  label: string; accessibilityLabel?: string; icon: ComponentType<{ color: string; size: number; strokeWidth: number }>; color: string; colors: Colors; onPress: () => void;
  /** Small dot on the icon: something here needs attention (also say so in accessibilityLabel). */
  badge?: boolean;
}) {
  const oneWord = !label.includes(' ');
  return <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label} android_ripple={{ color: tint(color, 0.14), borderless: false }}
    style={({ pressed }) => [shortcut.tile, { opacity: pressed ? 0.88 : 1, transform: [{ scale: pressed ? 0.97 : 1 }] }]}>
    <View style={[shortcut.icon, { backgroundColor: tint(color, 0.16) }]}><Icon color={color} size={20} strokeWidth={2} />
      {badge ? <View style={[shortcut.badge, { borderColor: colors.canvas }]} /> : null}</View>
    <Text style={[type.captionStrong, { color: colors.text, textAlign: 'center' }]} numberOfLines={oneWord ? 1 : 2} adjustsFontSizeToFit={oneWord} minimumFontScale={0.8} maxFontSizeMultiplier={1.2}>{label}</Text>
  </Pressable>;
});
const shortcut = StyleSheet.create({
  grid: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-start', rowGap: 8 },
  // A hair under 25%, so rounding can never push the fourth tile to the next row. Spacing is the padding, not a column gap.
  tile: { width: '24.99%', minHeight: 80, borderRadius: radius.lg, paddingVertical: 6, paddingHorizontal: 2, alignItems: 'center', justifyContent: 'flex-start', gap: 9, overflow: 'hidden' },
  icon: { width: 54, height: 54, borderRadius: 27, alignItems: 'center', justifyContent: 'center' },
  badge: { position: 'absolute', top: 1, right: 1, width: 13, height: 13, borderRadius: 7, borderWidth: 2, backgroundColor: palette.danger },
});

export const QuickActionTile = memo(function QuickActionTile({ label, icon, onPress, colors, highlighted }: {
  label: string; icon: ReactNode; onPress: () => void; colors: Colors; highlighted?: boolean;
}) {
  return <Pressable accessibilityRole="button" onPress={onPress} style={[cardSurface(colors), { flex: 1, minWidth: 44, minHeight: 62, padding: 5, justifyContent: 'center', alignItems: 'center', gap: 5 }, highlighted && { backgroundColor: tint(palette.report, 0.14) }]}>
    {icon}<Text style={{ color: highlighted ? palette.report : colors.text, fontSize: 12, fontWeight: '500', textAlign: 'center' }}>{label}</Text>
  </Pressable>;
});

export const PillButton = memo(function PillButton({ label, onPress, colors, kind = 'tonal', icon, disabled, grow, height = 44, accessibilityLabel }: {
  label: string; onPress: () => void; colors: Colors; accessibilityLabel?: string; kind?: 'filled' | 'tonal' | 'quiet' | 'green' | 'whatsapp';
  icon?: ReactNode; disabled?: boolean; grow?: boolean; height?: number;
}) {
  const color = kind === 'filled' || kind === 'whatsapp' ? palette.onNavy : kind === 'quiet' ? palette.expenseText : kind === 'green' ? palette.incomeText : palette.report;
  const backgroundColor = disabled ? colors.canvas2 ?? colors.canvas : kind === 'filled' ? palette.purpleFill : kind === 'whatsapp' ? palette.emeraldDeep : kind === 'green' ? tint(palette.income, 0.13) : kind === 'tonal' ? palette.emeraldSoft : undefined;
  return <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel ?? label} accessibilityState={{ disabled: !!disabled }} onPress={onPress} disabled={disabled}
    style={({ pressed }) => ({ flex: grow ? 1 : undefined, minHeight: height, minWidth: 44, borderRadius: radius.pill, paddingHorizontal: 10, backgroundColor, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 5, opacity: disabled ? 0.5 : pressed ? 0.75 : 1 })}>
    {icon}<Text style={{ color: disabled ? colors.muted : color, fontSize: height >= 48 ? 15 : 13, fontWeight: '500', flexShrink: 1, textAlign: 'center' }}>{label}</Text>
  </Pressable>;
});

export const IconTile = memo(function IconTile({ children, color, size = 42, circle }: { children: ReactNode; color: string; size?: number; circle?: boolean }) {
  return <View style={{ width: size, height: size, borderRadius: circle ? size / 2 : radius.md, alignItems: 'center', justifyContent: 'center', backgroundColor: tint(color, 0.15) }}>{children}</View>;
});

export const SheetEditButton = memo(function SheetEditButton({ label, onPress }: { label: string; onPress: () => void }) {
  return <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label}
    style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
    <IconTile size={38} color={palette.report} circle><Pencil size={17} color={palette.report} /></IconTile>
  </Pressable>;
});
