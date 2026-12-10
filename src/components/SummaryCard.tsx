import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, memo, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ArrowDownLeft, ArrowUpRight, Eye, EyeOff } from '../../icons';
import { palette, radius, tint } from '../../theme';
import type { Totals } from '../services/peopleService';
import type { Colors } from '../ui/common';
import { summaryAmount, transactionCount } from './summaryCardModel';

const storageKey = 'velnora.people.hideTotals.v1';
const Visibility = createContext({ hidden: true, toggle: () => {} });

export function SummaryVisibility({ children }: { children: ReactNode }) {
  const [hidden, setHidden] = useState<boolean | null>(null);
  useEffect(() => {
    let active = true;
    void AsyncStorage.getItem(storageKey).then((value) => {
      const previous: unknown = value ? JSON.parse(value) : [];
      if (active) setHidden(Array.isArray(previous) && previous.some((flag) => flag === 'received' || flag === 'paid'));
    }).catch(() => { if (active) setHidden(false); });
    return () => { active = false; };
  }, []);
  const state = useMemo(() => ({
    hidden: hidden ?? true,
    toggle: () => {
      if (hidden === null) return;
      setHidden(!hidden);
      void AsyncStorage.setItem(storageKey, JSON.stringify(hidden ? [] : ['received', 'paid'])).catch(() => {});
    },
  }), [hidden]);
  return <Visibility.Provider value={state}>{children}</Visibility.Provider>;
}

function Amount({ paise, kind, hidden, colors }: { paise: number; kind: 'net' | 'received' | 'paid'; hidden: boolean; colors: Colors }) {
  const { text, tone } = summaryAmount(paise, kind, hidden);
  return <Text accessibilityLabel={hidden ? 'Amount hidden' : undefined} numberOfLines={1} adjustsFontSizeToFit
    style={{ color: tone === 'income' ? palette.incomeText : colors.text, fontSize: kind === 'net' ? 26 : 17, fontWeight: '500', fontVariant: ['tabular-nums'] }}>{text}</Text>;
}

export const SummaryCard = memo(function SummaryCard({ totals, caption, colors, showEye = false }: {
  totals: Totals; caption: string; colors: Colors; showEye?: boolean;
}) {
  const { hidden, toggle } = useContext(Visibility);
  const EyeIcon = hidden ? EyeOff : Eye;
  return <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
    <View style={showEye ? { paddingRight: 44 } : undefined}>
      <Text style={{ color: colors.muted, fontSize: 12 }}>Net balance</Text>
      <Amount paise={totals.netPaise} kind="net" colors={colors} hidden={hidden} />
      <Text style={{ color: colors.muted, fontSize: 12 }}>{caption}</Text>
    </View>
    {showEye && <Pressable onPress={toggle} accessibilityRole="button" accessibilityLabel={hidden ? 'Show amounts' : 'Hide amounts'} style={styles.eyeTarget}>
      <View style={[styles.eye, { backgroundColor: colors.canvas2 ?? colors.canvas }]}><EyeIcon size={17} color={colors.muted} /></View>
    </Pressable>}
    <View style={styles.tiles}>
      <SummaryTile received paise={totals.incomingPaise} count={totals.incomingCount} colors={colors} hidden={hidden} />
      <SummaryTile paise={totals.outgoingPaise} count={totals.outgoingCount} colors={colors} hidden={hidden} />
    </View>
  </View>;
});

function SummaryTile({ received, paise, count, colors, hidden }: { received?: boolean; paise: number; count: number; colors: Colors; hidden: boolean }) {
  const Icon = received ? ArrowDownLeft : ArrowUpRight;
  return <View style={[styles.tile, { backgroundColor: colors.canvas2 ?? colors.canvas }]}>
    <View style={styles.tileHeader}>
      <View style={[styles.icon, { backgroundColor: received ? tint(palette.income, 0.16) : tint(colors.muted, 0.14) }]}>
        <Icon size={15} color={received ? palette.incomeText : colors.muted} />
      </View>
      <Text numberOfLines={1} style={{ fontSize: 12, color: colors.muted, flexShrink: 1 }}>{received ? 'Received' : 'Paid'}</Text>
    </View>
    <Amount paise={paise} kind={received ? 'received' : 'paid'} colors={colors} hidden={hidden} />
    <Text style={{ color: colors.muted, fontSize: 11 }}>{transactionCount(count)}</Text>
  </View>;
}

const styles = StyleSheet.create({
  card: { borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, padding: 14, gap: 12 },
  eyeTarget: { position: 'absolute', right: 9, top: 8, width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  eye: { width: 34, height: 34, borderRadius: 17, alignItems: 'center', justifyContent: 'center' },
  tiles: { flexDirection: 'row', gap: 8 },
  tile: { flex: 1, minWidth: 0, borderRadius: radius.md, paddingVertical: 10, paddingHorizontal: 12, gap: 3 },
  tileHeader: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  icon: { width: 26, height: 26, borderRadius: 8, alignItems: 'center', justifyContent: 'center' },
});
