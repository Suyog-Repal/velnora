import { memo, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { ArrowDownLeft, ArrowUpRight, CircleCheck } from 'lucide-react-native';
import { palette } from '../../theme';
import { PayeeAvatar } from '../components/PayeeAvatar';
import { isOverdue, outstandingPaise, type ExpectedPayment, type summarizeExpected } from '../services/expectedPaymentService';
import { payables } from '../services/expectedPayables';
import { EmptyBlock, type Colors } from '../ui/common';
import { AmountText, cardSurface, IconTile, PillButton, SectionLabel, StatusChip } from '../ui/display';
import { dueDisplay } from '../ui/displayModel';
import { useReduceMotion } from '../ui/motion';
import { toTitleCase } from '../utils/format';

const options = [['all', 'All'], ['pending', 'Pending'], ['receive', 'To receive'], ['pay', 'To pay'], ['overdue', 'Overdue'], ['settled', 'Settled']] as const;
type Filter = (typeof options)[number][0];

export function ExpectedTab({ expected, summary, initialFilter, colors, onAdd, onOpen }: {
  expected: ExpectedPayment[]; summary: ReturnType<typeof summarizeExpected>; initialFilter?: 'pay'; colors: Colors;
  onAdd: () => void; onOpen: (item: ExpectedPayment) => void;
}) {
  const [filter, setFilter] = useState<Filter>(initialFilter ?? 'pending');
  const [positions, setPositions] = useState<Partial<Record<Filter, number>>>({});
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const reduce = useReduceMotion();
  const left = positions[filter];
  useEffect(() => { if (left != null) scroll.current?.scrollTo({ x: Math.max(0, left - 8), animated: !reduce }); }, [left, reduce]);

  const [pending, settled] = useMemo(() => {
    const matching = filter === 'pay' ? payables(expected) : expected.filter((item) => {
      switch (filter) {
        case 'all': return true;
        case 'pending': return item.status === 'pending';
        case 'receive': return item.status === 'pending' && item.direction === 'receive';
        case 'settled': return item.status === 'settled';
        case 'overdue': return isOverdue(item);
      }
    });
    return [matching.filter((item) => item.status === 'pending'), matching.filter((item) => item.status === 'settled')];
  }, [expected, filter]);
  return <View>
    <View style={[cardSurface(colors), { padding: 12, gap: 8 }]}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
        <Text style={{ color: colors.text, fontSize: 15, fontWeight: '500' }}>Expected payments</Text>
        <PillButton label="+ Add" onPress={onAdd} colors={colors} />
      </View>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {(['receive', 'pay'] as const).map((kind) => {
          const receive = kind === 'receive';
          const { outstandingPaise: amount, count, people } = summary[kind];
          const color = receive ? palette.incomeText : colors.muted;
          return <View key={kind} style={{ flex: 1, minWidth: 0, borderRadius: 14, backgroundColor: colors.canvas2 ?? colors.canvas, padding: 10, gap: 4 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5 }}>
              <IconTile size={26} color={color}>{receive ? <ArrowDownLeft size={15} color={color} /> : <ArrowUpRight size={15} color={color} />}</IconTile>
              <Text style={{ color: colors.muted, fontSize: 12, flexShrink: 1 }}>{receive ? 'To receive' : 'To pay'}</Text>
            </View>
            <AmountText paise={receive ? amount : -amount} colors={colors} style={{ fontSize: 18 }} />
            <Text style={{ color: colors.muted, fontSize: 11 }}>{count ? count + ' pending · ' + people + (people === 1 ? ' person' : ' people') : 'Nothing pending'}</Text>
          </View>;
        })}
      </View>
    </View>
    <ScrollView ref={scroll} horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 6 }} style={{ marginTop: 10 }}>
      {options.map(([value, label]) => <Pressable key={value} onPress={() => setFilter(value)} accessibilityRole="tab" accessibilityState={{ selected: value === filter }}
        onLayout={({ nativeEvent }) => { const { x } = nativeEvent.layout; setPositions((current) => current[value] === x ? current : { ...current, [value]: x }); }}
        style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 13, borderRadius: 99, borderWidth: StyleSheet.hairlineWidth, borderColor: value === filter ? palette.purpleFill : colors.border, backgroundColor: value === filter ? palette.purpleFill : colors.card }}>
        <Text style={{ color: value === filter ? palette.onNavy : colors.text, fontSize: 13, fontWeight: '500' }}>{label}</Text>
      </Pressable>)}
    </ScrollView>
    {!!pending.length && <ExpectedSection items={pending} label="Pending" colors={colors} onOpen={onOpen} />}
    {!!settled.length && <ExpectedSection items={settled} label="Settled" colors={colors} onOpen={onOpen} />}
    {!pending.length && !settled.length && <EmptyBlock title="No matching expected payments" text="Expected payments will appear here when they match this filter." colors={colors} />}
  </View>;
}

const ExpectedSection = memo(function ExpectedSection({ items, label, colors, onOpen }: { items: ExpectedPayment[]; label: string; colors: Colors; onOpen: (item: ExpectedPayment) => void }) {
  return <><SectionLabel colors={colors}>{label} · {items.length}</SectionLabel>
    <View style={[cardSurface(colors), { paddingHorizontal: 12 }]}>
      {items.map((item, index) => <ExpectedRow key={item.id} item={item} divider={index > 0} colors={colors} onOpen={onOpen} />)}
    </View></>;
});

const ExpectedRow = memo(function ExpectedRow({ item, divider, colors, onOpen }: { item: ExpectedPayment; divider: boolean; colors: Colors; onOpen: (item: ExpectedPayment) => void }) {
  const settled = item.status === 'settled';
  const receive = item.direction === 'receive';
  const name = toTitleCase(item.person);
  const amount = settled ? item.amount_paise : outstandingPaise(item);
  const { label, tone } = dueDisplay(item.due_date);
  const action = settled ? (receive ? 'Paid you' : 'You paid') : (receive ? 'Will pay you' : 'You will pay');
  return <Pressable onPress={() => onOpen(item)} accessibilityRole="button"
    style={{ minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: 9, paddingVertical: 8, borderColor: colors.border, borderTopWidth: divider ? StyleSheet.hairlineWidth : 0 }}>
    {settled ? <IconTile color={palette.incomeText} circle><CircleCheck size={19} color={palette.incomeText} /></IconTile>
      : <PayeeAvatar name={name} size={42} dark={colors.canvas === palette.darkCanvas} />}
    <View style={{ flex: 1, minWidth: 0 }}>
      <Text numberOfLines={1} style={{ color: settled ? colors.muted : colors.text, fontSize: 15, fontWeight: '500' }}>{name}</Text>
      <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 12 }}>{item.note ? item.note + ' · ' : ''}{action}</Text>
    </View>
    <View style={{ alignItems: 'flex-end', maxWidth: '46%' }}>
      <AmountText paise={receive ? amount : -amount} colors={colors} muted={settled} />
      {settled ? <Text style={{ color: colors.muted, fontSize: 11 }}>Settled{item.settled_at ? ' ' + new Date(item.settled_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' }) : ''}</Text>
        : <StatusChip label={label} tone={tone} colors={colors} />}
    </View>
  </Pressable>;
});
