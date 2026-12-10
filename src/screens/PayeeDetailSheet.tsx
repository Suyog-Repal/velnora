import { memo, useCallback, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { CalendarClock, CircleCheck } from 'lucide-react-native';
import { ChevronDown } from '../../icons';
import { palette, radius, tint } from '../../theme';
import { PayeeAvatar } from '../components/PayeeAvatar';
import { SummaryCard } from '../components/SummaryCard';
import { netCaption, transactionCount } from '../components/summaryCardModel';
import { TransactionRow } from '../components/TransactionRow';
import { rowModel, timeOfDay } from '../components/transactionRowModel';
import type { TransactionEntity } from '../db/types';
import type { CategoryView } from '../services/categoryService';
import { isOverdue, outstandingPaise, type ExpectedPayment } from '../services/expectedPaymentService';
import { normalizeMerchantKey } from '../services/merchantAliasService';
import { personTransactions, totalsOf, type PersonAggregate } from '../services/peopleService';
import { EmptyBlock, Sheet, formatPaise, readableOn, type Colors } from '../ui/common';
import { useAnimateNext } from '../ui/rows';
import { toTitleCase } from '../utils/format';
import { useExpectedReminder } from './ExpectedReminder';

const dateFormat = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const periods = [['all', 'All time'], ['month', 'This month']] as const;
const directions = [['all', 'All'], ['income', 'Incoming'], ['expense', 'Outgoing']] as const;

export const PayeeDetailSheet = memo(function PayeeDetailSheet({
  payee, transactions, categories, expected, scope, colors, onClose, onOpenTx, onRetryTx, onOpenExpected, onAddExpected,
}: {
  payee: PersonAggregate; transactions: TransactionEntity[]; categories: CategoryView[]; expected: ExpectedPayment[];
  scope: string | null; colors: Colors; onClose: () => void; onOpenTx: (tx: TransactionEntity) => void;
  onRetryTx: (tx: TransactionEntity) => void; onOpenExpected: (item: ExpectedPayment) => void; onAddExpected: (name: string) => void;
}) {
  const [period, setPeriod] = useState<'all' | 'month'>('all');
  const [direction, setDirection] = useState<'all' | 'income' | 'expense'>('all');
  const all = useMemo(() => personTransactions(transactions, payee.key), [transactions, payee.key]);
  const inPeriod = useMemo(() => {
    if (period === 'all') return all;
    const now = new Date();
    return all.filter((tx) => {
      const date = new Date(tx.transaction_date);
      return date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth();
    });
  }, [all, period]);
  const totals = useMemo(() => totalsOf(inPeriod), [inPeriod]);
  const list = useMemo(() => direction === 'all' ? inPeriod : inPeriod.filter((tx) => tx.direction === direction), [inPeriod, direction]);
  const categoriesByName = useMemo(() => new Map(categories.map((category) => [category.name.toLowerCase(), category])), [categories]);
  const items = useMemo(() => {
    const key = normalizeMerchantKey(payee.rawName);
    return key ? expected.filter((item) => item.person_key === key) : [];
  }, [expected, payee.rawName]);
  const name = toTitleCase(payee.name);
  const since = new Date(all[all.length - 1]?.transaction_date ?? payee.lastAt);
  const addExpected = useCallback(() => onAddExpected(payee.rawName), [onAddExpected, payee.rawName]);

  return <Sheet visible onClose={onClose} title={name} handlesOnly colors={colors}>
    <View style={styles.identity}>
      <PayeeAvatar name={name} size={60} dark={colors.canvas === palette.darkCanvas} />
      <Text accessibilityRole="header" style={[styles.name, { color: colors.text }]}>{name}</Text>
      <Text style={{ color: colors.muted, fontSize: 12, textAlign: 'center' }}>
        {transactionCount(payee.count)}{Number.isNaN(since.getTime()) ? '' : ` · Since ${dateFormat.format(since)}`}
      </Text>
    </View>
    <View accessibilityRole="tablist" style={[styles.periodTrack, { backgroundColor: tint(palette.report, 0.15) }]}>
      {periods.map(([value, label]) => <Pressable key={value} onPress={() => setPeriod(value)} accessibilityRole="tab" accessibilityState={{ selected: period === value }}
        style={[styles.period, period === value && { backgroundColor: colors.card }]}>
        <Text style={{ color: period === value ? palette.report : colors.muted, fontSize: 13, fontWeight: '500' }}>{label}</Text>
      </Pressable>)}
    </View>
    <SummaryCard totals={totals} caption={netCaption(totals.netPaise)} colors={colors} />

    <Text accessibilityRole="header" style={[styles.section, { color: colors.muted }]}>Expected payments</Text>
    <ExpectedPayments items={items} scope={scope} colors={colors} onOpen={onOpenExpected} onAdd={addExpected} />

    <Text accessibilityRole="header" style={[styles.section, { color: colors.muted }]}>History</Text>
    <View style={styles.filters}>
      {directions.map(([value, label]) => {
        const active = direction === value;
        return <Pressable key={value} onPress={() => setDirection(value)} accessibilityRole="button" accessibilityState={{ selected: active }}
          style={[styles.chip, { backgroundColor: active ? palette.report : colors.card, borderColor: active ? palette.report : colors.border }]}>
          <Text style={{ color: active ? readableOn(palette.report) : colors.text, fontSize: 13, fontWeight: '500' }}>{label}</Text>
        </Pressable>;
      })}
    </View>
    {list.length === 0 ? <EmptyBlock title="No transactions" text="Nothing matches this filter." colors={colors} />
      : <View style={[styles.history, { backgroundColor: colors.card, borderColor: colors.border }]}>
        {list.map((tx, index) => <HistoryRow key={tx.id} tx={tx} category={categoriesByName.get(tx.category.toLowerCase())} divider={index < list.length - 1}
          colors={colors} onOpen={onOpenTx} onRetry={onRetryTx} />)}
      </View>}
  </Sheet>;
});

const HistoryRow = memo(function HistoryRow({ tx, category, divider, colors, onOpen, onRetry }: {
  tx: TransactionEntity; category?: CategoryView; divider: boolean; colors: Colors; onOpen: (tx: TransactionEntity) => void; onRetry: (tx: TransactionEntity) => void;
}) {
  const model = rowModel(tx);
  const date = new Date(tx.transaction_date);
  const hasDate = !Number.isNaN(date.getTime());
  const time = hasDate && (date.getHours() !== 0 || date.getMinutes() !== 0) ? timeOfDay(tx.transaction_date) : '';
  const metadata = [hasDate && dateFormat.format(date), time].filter(Boolean).join(' · ');
  const description = tx.description?.trim() ?? '';
  const automaticName = normalizeMerchantKey(tx.counterparty);
  const entry = normalizeMerchantKey(description);
  const generated = !entry || entry === automaticName || entry === 'cash expense'
    || /^(detected from|imported from (pdf )?statement)\s/i.test(description)
    || ['paid to', 'received from', 'payment to', 'payment from'].some((prefix) => entry === `${prefix} ${automaticName}`);
  const note = generated ? '' : description;
  return <TransactionRow {...model} name={note || model.category} when={time} metadata={metadata} variant="compact" divider={divider} colors={colors}
    categoryColor={category?.color ?? colors.muted} categoryIcon={category?.icon} needsReview={tx.verification_status === 'needs_review'}
    hasLocation={tx.location_lat != null && tx.location_lng != null} hasReceipt={!!(tx.receipt_local_path || tx.receipt_remote_id)}
    onPress={() => onOpen(tx)} onRetry={model.sync === 'failed' ? () => onRetry(tx) : undefined} />;
});

const ExpectedPayments = memo(function ExpectedPayments({ items, scope, colors, onOpen, onAdd }: {
  items: ExpectedPayment[]; scope: string | null; colors: Colors; onOpen: (item: ExpectedPayment) => void; onAdd: () => void;
}) {
  const [expanded, setExpanded] = useState(false);
  const animateNext = useAnimateNext(200);
  const pending = items.filter((item) => item.status === 'pending');
  const settled = items.filter((item) => item.status === 'settled');
  return <View style={[styles.card, { backgroundColor: colors.card, borderColor: colors.border }]}>
    <View style={styles.expectedRow}>
      <ExpectedIcon large />
      <Text style={[styles.expectedText, { color: pending.length ? colors.text : colors.muted }]}>
        {pending.length ? `Pending · ${pending.length}` : settled.length ? 'Nothing pending with this payee' : 'Nothing expected from or to this payee'}
      </Text>
      <Pressable onPress={onAdd} accessibilityRole="button" accessibilityLabel="Add expected payment" style={styles.addTarget}>
        <Text style={[styles.addPill, { backgroundColor: tint(palette.report, 0.15), color: palette.report }]}>+ Add</Text>
      </Pressable>
    </View>
    {pending.map((item) => <PendingPayment key={item.id} item={item} scope={scope} colors={colors} onOpen={onOpen} />)}
    {settled.length > 0 && <>
      <Pressable onPress={() => { animateNext(); setExpanded((value) => !value); }} accessibilityRole="button" accessibilityState={{ expanded }}
        style={[styles.expectedRow, styles.divided, { borderColor: colors.border }]}>
        <ExpectedIcon settled large />
        <View style={styles.expectedText}>
          <Text style={{ color: colors.text, fontSize: 14, fontWeight: '500' }}>Settled · {settled.length}</Text>
          <Text style={{ color: colors.muted, fontSize: 12 }}>{formatPaise(settled.reduce((sum, item) => sum + item.amount_paise, 0))} in total</Text>
        </View>
        <ChevronDown size={18} color={colors.muted} style={{ transform: [{ rotate: expanded ? '180deg' : '0deg' }] }} />
      </Pressable>
      {expanded && settled.map((item) => <Pressable key={item.id} onPress={() => onOpen(item)} accessibilityRole="button"
        style={[styles.expectedRow, styles.divided, { borderColor: colors.border }]}>
        <ExpectedIcon settled />
        <View style={styles.expectedText}>
          <Text style={{ color: colors.text, fontSize: 13, fontWeight: '500' }}>{toTitleCase(item.note || item.person)}</Text>
          <Text style={{ color: colors.muted, fontSize: 12 }}>Settled</Text>
        </View>
        <Text style={{ color: colors.muted, fontSize: 13 }}>{formatPaise(item.amount_paise)}</Text>
      </Pressable>)}
    </>}
  </View>;
});

const PendingPayment = memo(function PendingPayment({ item, scope, colors, onOpen }: {
  item: ExpectedPayment; scope: string | null; colors: Colors; onOpen: (item: ExpectedPayment) => void;
}) {
  const reminder = useExpectedReminder(item, scope, colors, true);
  const due = item.due_date ? `${isOverdue(item) ? 'Overdue' : 'Due'} · ${dateFormat.format(new Date(`${item.due_date}T12:00:00`))}` : 'No due date';
  return <View style={[styles.divided, { borderColor: colors.border }]}>
    <Pressable onPress={() => onOpen(item)} accessibilityRole="button" style={styles.expectedRow}>
      <ExpectedIcon large />
      <View style={styles.expectedText}>
        <Text style={{ color: colors.text, fontSize: 14, fontWeight: '500' }}>{toTitleCase(item.note || item.person)}</Text>
        <Text style={{ color: colors.muted, fontSize: 12 }}>{due}</Text>
      </View>
      <Text style={{ color: item.direction === 'receive' ? palette.incomeText : colors.text, fontSize: 14, fontWeight: '500' }}>{formatPaise(outstandingPaise(item))}</Text>
    </Pressable>
    {reminder.actions && <View style={{ paddingHorizontal: 58 }}>{reminder.actions}</View>}
  </View>;
});

function ExpectedIcon({ settled = false, large = false }: { settled?: boolean; large?: boolean }) {
  const Icon = settled ? CircleCheck : CalendarClock;
  const size = large ? 38 : 26;
  const color = settled ? palette.incomeText : palette.report;
  return <View style={{ width: size, height: size, borderRadius: large ? 12 : 8, backgroundColor: tint(color, 0.15), alignItems: 'center', justifyContent: 'center' }}>
    <Icon color={color} size={large ? 19 : 14} />
  </View>;
}

const styles = StyleSheet.create({
  identity: { alignItems: 'center', paddingHorizontal: 12, gap: 6, marginBottom: 16 },
  name: { fontSize: 19, fontWeight: '500', textAlign: 'center' },
  section: { fontSize: 13, fontWeight: '500', marginTop: 18, marginBottom: 8 },
  periodTrack: { flexDirection: 'row', padding: 3, gap: 3, borderRadius: radius.pill, marginBottom: 12 },
  period: { flex: 1, minHeight: 44, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center' },
  filters: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 8 },
  chip: { minHeight: 44, paddingHorizontal: 14, borderRadius: radius.pill, borderWidth: StyleSheet.hairlineWidth, justifyContent: 'center' },
  history: { borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: 14, overflow: 'hidden' },
  card: { borderRadius: radius.lg, borderWidth: StyleSheet.hairlineWidth },
  expectedRow: { minHeight: 44, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, paddingVertical: 6, gap: 10 },
  expectedText: { flex: 1, minWidth: 0, fontSize: 13 },
  divided: { borderTopWidth: StyleSheet.hairlineWidth },
  addTarget: { minHeight: 44, minWidth: 44, justifyContent: 'center' },
  addPill: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: radius.pill, fontSize: 13, fontWeight: '500', overflow: 'hidden' },
});
