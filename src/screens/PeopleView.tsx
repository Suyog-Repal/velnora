import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Keyboard, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { palette, radius, tint } from '../../theme';
import { typo } from '../../typography';
import { ArrowDownUp } from 'lucide-react-native';
import { ArrowDownLeft, ArrowUpRight, Check } from '../../icons';
import { Button, CategoryIcon, Chip, EmptyBlock, Initial, Input, Labeled, SearchField, Segmented, Sheet, currencySymbol, formatPaise, type Colors, readableOn } from '../ui/common';
import { DateField } from '../ui/CalendarDatePicker';
import { Reveal, Tap } from './ProfileView';
import { PayeeRow } from '../components/PayeeRow';
import { toTitleCase } from '../utils/format';
import { SummaryCard, SummaryVisibility } from '../components/SummaryCard';
import { transactionCount } from '../components/summaryCardModel';
import { PayeeDetailSheet } from './PayeeDetailSheet';
import { useProgressiveCount } from '../ui/perf';
import { aggregatePeople, payeeDisplayKey, totalsOf, type PersonAggregate } from '../services/peopleService';
import {
  createExpected, deleteExpected, expectedBadge, isOverdue, listExpected, markSettled, outstandingPaise, recordPayment, recordPaymentWithTransaction, summarizeExpected, updateExpected,
  type ExpectedDirection, type ExpectedPayment,
} from '../services/expectedPaymentService';
import { getServiceDb, syncPendingTransactions } from '../services/transactionService';
import { SplitPeople } from './SplitPeople';
import { useExpectedReminder } from './ExpectedReminder';
import { payables } from '../services/expectedPayables';
import type { SplitGroup } from '../services/splitService';
import type { CategoryView } from '../services/categoryService';
import type { Session, TransactionEntity } from '../db/types';

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const fmtDue = (d: string) => fmtDate(`${d}T12:00:00`);

const payeeSortOptions = [
  ['count', 'Most transactions'],
  ['recent', 'Recent'],
  ['name', 'Name A to Z'],
  ['amount', 'Highest amount'],
] as const;
type PayeeSort = (typeof payeeSortOptions)[number][0];

function ExpectedTotal({ label, value, sub, color, colors }: { label: string; value: string; sub: string; color: string; colors: Colors }) {
  return <View style={{ flex: 1, minWidth: '47%', backgroundColor: colors.card, borderColor: colors.border, borderWidth: 1, borderRadius: radius.lg, padding: 14 }}>
    <Text style={{ color: colors.muted, ...typo.caption }}>{label}</Text>
    <Text style={{ color, ...typo.amountMd, marginTop: 10 }} numberOfLines={1} adjustsFontSizeToFit>{value}</Text>
    <Text style={{ ...typo.caption, color: colors.muted, marginTop: 2 }} numberOfLines={1}>{sub}</Text>
  </View>;
}

export function PeopleView({ transactions, categories, session, colors, refreshKey, onOpenTx, onRetryTx, onChanged, onAddTransaction, onAddSplit, initialTab = 'people', initialFilter, initialExpectedId }: {
  transactions: TransactionEntity[]; categories: CategoryView[]; session: Session | null; colors: Colors; refreshKey: number;
  onOpenTx: (tx: TransactionEntity) => void; onRetryTx: (tx: TransactionEntity) => void; onChanged: () => void; onAddTransaction: () => void;
  /** Opens the Add sheet with the split switched on (and the group chosen, if one is given). */
  onAddSplit: (group: SplitGroup | null) => void;
  /** Home "Expected Payment" shortcut opens the existing Expected section directly. */
  initialTab?: 'people' | 'expected';
  /** Home "You'll pay" card: Expected opens showing what you will pay, with the tapped item's sheet open. */
  initialFilter?: 'pay'; initialExpectedId?: string;
}) {
  const scope = session?.user.id ?? null;
  // Friends and Groups are the split ledger; Payees is the earlier list of names found on transactions; Expected is unchanged.
  const [tab, setTab] = useState<'friends' | 'groups' | 'payees' | 'expected'>(initialTab === 'expected' ? 'expected' : 'friends');
  const [expected, setExpected] = useState<ExpectedPayment[]>([]);
  const [personKey, setPersonKey] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<PayeeSort>('count');
  const [sortOpen, setSortOpen] = useState(false);
  const [form, setForm] = useState<{ edit?: ExpectedPayment; person?: string; direction?: ExpectedDirection } | null>(null);
  const [detailId, setDetailId] = useState<string | null>(initialExpectedId ?? null);
  // Applies to the first look only: after switching sub-tabs, Expected starts on Pending as usual.
  const [startFilter, setStartFilter] = useState(initialFilter);

  const load = useCallback(async () => { setExpected(await listExpected(getServiceDb(), scope)); }, [scope]);
  useEffect(() => { void load(); }, [load, refreshKey]);
  const changed = async () => { await load(); onChanged(); if (session) void syncPendingTransactions(session).catch(() => undefined); };

  const people = useMemo(() => aggregatePeople(transactions), [transactions]);
  const all = useMemo(() => totalsOf(transactions), [transactions]);
  const q = payeeDisplayKey(query);
  const shown = useMemo(() => {
    const matches = q ? people.filter((p) => p.key.includes(q)) : people;
    if (sort === 'count') return matches;
    const byName = (a: PersonAggregate, b: PersonAggregate) => a.key.localeCompare(b.key);
    return [...matches].sort((a, b) => {
      if (sort === 'recent') return b.lastAt.localeCompare(a.lastAt) || byName(a, b);
      if (sort === 'amount') return (b.incomingPaise + b.outgoingPaise) - (a.incomingPaise + a.outgoingPaise) || byName(a, b);
      return byName(a, b);
    });
  }, [people, q, sort]);
  // First rows paint immediately; the rest follow in small chunks (restarts on a new search).
  const limit = useProgressiveCount(shown.length, `${q}|${people.length}|${sort}`);
  const person = people.find((p) => p.key === personKey) ?? null;
  const detail = expected.find((e) => e.id === detailId) ?? null;
  const summary = useMemo(() => summarizeExpected(expected), [expected]);
  const activeSort = payeeSortOptions.find(([value]) => value === sort)?.[1] ?? payeeSortOptions[0][1];
  const closePayee = useCallback(() => setPersonKey(null), []);
  const openExpected = useCallback((item: ExpectedPayment) => setDetailId(item.id), []);
  const addExpectedForPayee = useCallback((name: string) => setForm({ person: name }), []);

  return <SummaryVisibility><View>
    <View style={{ marginBottom: 14 }}><Segmented fitContent colors={colors} value={tab} onChange={(next) => { setStartFilter(undefined); setTab(next); }} badges={{ expected: expectedBadge(summary) }} options={[['friends', 'Friends'], ['groups', 'Groups'], ['payees', 'Payees'], ['expected', 'Expected']] as const} /></View>

    {tab === 'friends' || tab === 'groups' ? <SplitPeople tab={tab} scope={scope} colors={colors} refreshKey={refreshKey} onChanged={onChanged} expected={expected} onGoExpected={() => setTab('expected')}
      onOpenExpected={(e) => { setTab('expected'); setDetailId(e.id); }} onAddSplit={onAddSplit} /> : null}
    {tab === 'payees' ? <View style={{ paddingBottom: 16 }}>
      <SummaryCard totals={all} caption={`${people.length} ${people.length === 1 ? 'person' : 'people'} · ${transactionCount(all.count)}`} colors={colors} showEye />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12 }}>
        <View style={{ flex: 1 }}><SearchField colors={colors} value={query} onChangeText={setQuery} placeholder="Search payees" pill /></View>
        <Pressable onPress={() => { Keyboard.dismiss(); setSortOpen(true); }} accessibilityRole="button" accessibilityLabel={`Sort: ${activeSort.toLowerCase()}`}
          style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.card, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border }}>
          <ArrowDownUp size={19} color={colors.text} />
        </Pressable>
      </View>
      {people.length === 0 ? <View><EmptyBlock title="No payees yet" text="People appear here from the merchants and names on your transactions." colors={colors} /><Pressable onPress={onAddTransaction}><Text style={{ color: palette.accentText, fontWeight: '700', textAlign: 'center' }}>Add transaction</Text></Pressable></View>
        : shown.length === 0 ? <EmptyBlock title="No match" text="No one matches that search." colors={colors} />
        : <View removeClippedSubviews style={{ backgroundColor: colors.card, borderColor: colors.border, borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.lg, paddingHorizontal: 14, marginTop: 12, overflow: 'hidden' }}>
          {shown.slice(0, limit).map((p, i) => <PayeeRow key={p.key} payee={p} divider={i < limit - 1} colors={colors} onOpen={setPersonKey} />)}
        </View>}
    </View> : null}
    {tab === 'expected' ? <ExpectedTab expected={expected} summary={summary} initialFilter={startFilter} colors={colors} onAdd={() => setForm({})} onOpen={(e) => setDetailId(e.id)} /> : null}

    <Sheet visible={sortOpen} onClose={() => setSortOpen(false)} title="Sort payees" colors={colors}>
      {payeeSortOptions.map(([value, label]) => <Pressable key={value} accessibilityRole="radio" accessibilityState={{ checked: sort === value }}
        onPress={() => { setSort(value); setSortOpen(false); }}
        style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', borderBottomColor: colors.border, borderBottomWidth: StyleSheet.hairlineWidth }}>
        <Text style={{ color: sort === value ? palette.report : colors.text, fontSize: 15 }}>{label}</Text>
        {sort === value && <Check size={18} color={palette.report} />}
      </Pressable>)}
    </Sheet>
    {person && <PayeeDetailSheet key={person.key} payee={person} transactions={transactions} categories={categories} expected={expected} scope={scope} colors={colors}
      onClose={closePayee} onOpenTx={onOpenTx} onRetryTx={onRetryTx}
      onOpenExpected={openExpected} onAddExpected={addExpectedForPayee} />}
    <ExpectedForm state={form} people={people} scope={scope} colors={colors} onClose={() => setForm(null)} onSaved={async () => { setForm(null); await changed(); }} />
    <ExpectedDetail item={detail} scope={scope} colors={colors} onClose={() => setDetailId(null)} onChanged={changed} onEdit={(e) => { setDetailId(null); setForm({ edit: e }); }} />
  </View></SummaryVisibility>;
}

function ExpectedTab({ expected, summary, initialFilter, colors, onAdd, onOpen }: { expected: ExpectedPayment[]; summary: ReturnType<typeof summarizeExpected>; initialFilter?: 'pay'; colors: Colors; onAdd: () => void; onOpen: (e: ExpectedPayment) => void }) {
  const [filter, setFilter] = useState<'pending' | 'pay' | 'overdue' | 'settled' | 'all'>(initialFilter ?? 'pending');
  // "To pay" lists in the same order as the Home card: overdue first, then by due date.
  const items = filter === 'pay' ? payables(expected) : expected.filter((e) => filter === 'all' || (filter === 'pending' && e.status === 'pending') || (filter === 'settled' && e.status === 'settled') || (filter === 'overdue' && isOverdue(e)));
  return <View>
    <Reveal index={0}><View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
      <ExpectedTotal label="To receive" value={formatPaise(summary.receive.outstandingPaise)} sub={`${summary.receive.count} pending · ${summary.receive.people} ${summary.receive.people === 1 ? 'person' : 'people'}`} color={palette.accentText} colors={colors} />
      <ExpectedTotal label="To pay" value={formatPaise(summary.pay.outstandingPaise)} sub={`${summary.pay.count} pending · ${summary.pay.people} ${summary.pay.people === 1 ? 'person' : 'people'}`} color={palette.expenseText} colors={colors} />
    </View></Reveal>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 10 }}>
      <Chip label="Pending" active={filter === 'pending'} onPress={() => setFilter('pending')} colors={colors} />
      <Chip label="To pay" active={filter === 'pay'} onPress={() => setFilter('pay')} colors={colors} color={palette.danger} />
      <Chip label={`Overdue${summary.overdueCount ? ` (${summary.overdueCount})` : ''}`} active={filter === 'overdue'} onPress={() => setFilter('overdue')} colors={colors} color={palette.danger} />
      <Chip label="Settled" active={filter === 'settled'} onPress={() => setFilter('settled')} colors={colors} />
      <Chip label="All" active={filter === 'all'} onPress={() => setFilter('all')} colors={colors} />
    </ScrollView>
    <Button title="Add expected payment" onPress={onAdd} />
    {items.length === 0 ? <EmptyBlock title={filter === 'settled' ? 'Nothing settled yet' : filter === 'overdue' ? 'Nothing overdue' : filter === 'pay' ? 'Nothing to pay' : 'No expected payments'} text="Track money someone will pay you (or that you will pay), with a reason. It settles automatically when the matching payment arrives." colors={colors} />
      : items.map((e, i) => {
        const over = isOverdue(e); const recv = e.direction === 'receive'; const pct = Math.min(100, Math.floor((e.paid_paise * 100) / e.amount_paise));
        return <Reveal key={e.id} index={Math.min(i, 8) + 1}><Tap onPress={() => onOpen(e)} label={toTitleCase(e.person)} style={{ backgroundColor: colors.card, borderColor: over ? `${palette.danger}88` : colors.border, borderWidth: 1, borderRadius: 16, padding: 14, marginTop: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Initial label={toTitleCase(e.person)} color={recv ? palette.emerald : palette.danger} size={36} />
            <View style={{ flex: 1, marginHorizontal: 10 }}>
              <Text numberOfLines={1} style={{ color: colors.text, fontWeight: '700' }}>{toTitleCase(e.person)}</Text>
              <Text numberOfLines={1} style={{ ...typo.caption, color: colors.muted }}>{recv ? 'Will pay you' : 'You will pay'}{e.note ? ` · ${e.note}` : ''}</Text>
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <Text style={{ color: e.status === 'settled' ? colors.muted : recv ? palette.accentText : palette.expenseText, fontWeight: '700', fontVariant: ['tabular-nums'] }}>{formatPaise(e.status === 'settled' ? e.amount_paise : outstandingPaise(e))}</Text>
              <Text style={{ color: over ? palette.expenseText : colors.muted, ...typo.caption, fontWeight: over ? '700' : '500' }}>{e.status === 'settled' ? `Settled ${e.settled_at ? fmtDate(e.settled_at) : ''}` : over ? `Overdue · ${fmtDue(e.due_date!)}` : e.due_date ? `Due ${fmtDue(e.due_date)}` : 'No due date'}</Text>
            </View>
          </View>
          {e.status === 'pending' && e.paid_paise > 0 ? <View style={{ marginTop: 10 }}><View style={{ height: 6, borderRadius: 3, backgroundColor: tint(palette.emerald, 0.18), overflow: 'hidden' }}><View style={{ width: `${pct}%`, height: 6, backgroundColor: palette.emerald }} /></View><Text style={{ color: colors.muted, fontSize: 12, marginTop: 4, fontVariant: ['tabular-nums'] }}>{formatPaise(e.paid_paise)} of {formatPaise(e.amount_paise)} paid</Text></View> : null}
        </Tap></Reveal>;
      })}
  </View>;
}

function ExpectedForm({ state, people, scope, colors, onClose, onSaved }: {
  state: { edit?: ExpectedPayment; person?: string; direction?: ExpectedDirection } | null; people: PersonAggregate[]; scope: string | null; colors: Colors; onClose: () => void; onSaved: () => void;
}) {
  const [direction, setDirection] = useState<ExpectedDirection>('receive');
  const [person, setPerson] = useState(''); const [amount, setAmount] = useState(''); const [note, setNote] = useState(''); const [due, setDue] = useState('');
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const open = state !== null; const edit = state?.edit;
  useEffect(() => {
    if (!state) return;
    setError('');
    setDirection(edit?.direction ?? state.direction ?? 'receive'); setPerson(edit?.person ?? state.person ?? ''); setAmount(edit ? String(edit.amount_paise / 100) : '');
    setNote(edit?.note ?? ''); setDue(edit?.due_date ?? '');
  }, [state, edit]);
  const save = async () => {
    setError(''); setBusy(true);
    try {
      const rupees = Number(amount);
      if (!Number.isFinite(rupees) || rupees <= 0) throw new Error('Enter an amount greater than zero.');
      const db = getServiceDb(); const amountPaise = Math.round(rupees * 100);
      if (edit) await updateExpected(db, scope, edit.id, { person, amountPaise, note, dueDate: due.trim() || null });
      else await createExpected(db, scope, { person, amountPaise, note, dueDate: due.trim() || null, direction });
      onSaved();
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save.'); } finally { setBusy(false); }
  };
  return <Sheet visible={open} onClose={onClose} title={edit ? 'Edit expected payment' : 'New expected payment'} colors={colors}>
    {!edit ? <Labeled label="WHO PAYS WHOM" colors={colors}><View style={{ flexDirection: 'row' }}>
      <Chip label="They will pay me" active={direction === 'receive'} onPress={() => setDirection('receive')} colors={colors} color={palette.emerald} />
      <Chip label="I will pay them" active={direction === 'pay'} onPress={() => setDirection('pay')} colors={colors} color={palette.danger} /></View></Labeled> : null}
    <Labeled label="PERSON" colors={colors}>
      <Input colors={colors} value={person} onChangeText={setPerson} placeholder="Name" maxLength={80} />
      {!edit && people.length ? <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 8 }}>{people.slice(0, 8).map((p) => <Chip key={p.key} label={p.name} active={payeeDisplayKey(person) === p.key} onPress={() => setPerson(p.rawName)} colors={colors} />)}</ScrollView> : null}
    </Labeled>
    <Labeled label={`AMOUNT (${currencySymbol()})`} colors={colors}><Input colors={colors} value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="0.00" /></Labeled>
    <Labeled label="REASON / NOTE (OPTIONAL)" colors={colors}><Input colors={colors} value={note} onChangeText={setNote} placeholder="e.g. Dinner split, loan, rent share" maxLength={200} /></Labeled>
    <Labeled label="EXPECTED BY (OPTIONAL)" colors={colors} hint="Tap to pick a date. Leave empty if there's no date.">
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View style={{ flex: 1 }}><DateField value={due || null} onChange={(ymd) => setDue(ymd)} colors={colors} title="Expected by" placeholder="Select date (optional)" /></View>
        {due ? <Pressable onPress={() => setDue('')} hitSlop={8} accessibilityRole="button" accessibilityLabel="Clear date" style={{ padding: 6 }}><Text style={{ color: colors.muted, fontSize: 20, lineHeight: 20 }}>×</Text></Pressable> : null}
      </View>
    </Labeled>
    {error ? <Text style={{ color: palette.expenseText, marginBottom: 8 }}>{error}</Text> : null}
    <Button title={edit ? 'Save changes' : 'Add'} onPress={() => void save()} busy={busy} />
  </Sheet>;
}

function ExpectedDetail({ item, scope, colors, onClose, onChanged, onEdit }: { item: ExpectedPayment | null; scope: string | null; colors: Colors; onClose: () => void; onChanged: () => Promise<void>; onEdit: (e: ExpectedPayment) => void }) {
  const [amount, setAmount] = useState(''); const [asTx, setAsTx] = useState(true); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => { if (item) { setAmount(String(outstandingPaise(item) / 100)); setError(''); setAsTx(true); } }, [item?.id, item?.paid_paise]); // eslint-disable-line react-hooks/exhaustive-deps
  const reminder = useExpectedReminder(item, scope, colors);
  if (!item) return null;
  const recv = item.direction === 'receive'; const left = outstandingPaise(item); const over = isOverdue(item);
  const run = async (fn: () => Promise<unknown>) => { setError(''); setBusy(true); try { await fn(); await onChanged(); } catch (e) { setError(e instanceof Error ? e.message : 'Something went wrong.'); } finally { setBusy(false); } };
  const pay = () => run(async () => {
    const rupees = Number(amount); if (!Number.isFinite(rupees) || rupees <= 0) throw new Error('Enter an amount greater than zero.');
    const paise = Math.round(rupees * 100); const db = getServiceDb();
    if (asTx) await recordPaymentWithTransaction(db, scope, item.id, { amountPaise: paise }); else await recordPayment(db, scope, item.id, { amountPaise: paise });
  });
  return <><Sheet visible onClose={onClose} title={toTitleCase(item.person)} colors={colors}>
    <Text style={{ ...typo.amountLg, fontSize: 30, color: item.status === 'settled' ? colors.muted : recv ? palette.accentText : palette.expenseText, fontVariant: ['tabular-nums'] }}>{formatPaise(item.status === 'settled' ? item.amount_paise : left)}</Text>
    <Text style={{ color: colors.muted, marginBottom: 12 }}>{item.status === 'settled' ? `Settled${item.settled_at ? ` on ${fmtDate(item.settled_at)}` : ''}` : recv ? `still to receive from ${toTitleCase(item.person)}` : `still to pay to ${toTitleCase(item.person)}`}</Text>
    {item.note ? <View style={{ backgroundColor: colors.card, borderColor: colors.border, borderWidth: 1, borderRadius: 14, padding: 12, marginBottom: 12 }}><Text style={{ color: colors.muted, fontSize: 12, fontWeight: '600' }}>REASON</Text><Text style={{ color: colors.text, marginTop: 4 }}>{item.note}</Text></View> : null}
    <Text style={{ color: colors.muted, marginBottom: 4, fontVariant: ['tabular-nums'] }}>Total {formatPaise(item.amount_paise)} · paid {formatPaise(item.paid_paise)}</Text>
    <Text style={{ color: over ? palette.expenseText : colors.muted, fontWeight: over ? '700' : '500', marginBottom: 12 }}>{item.due_date ? `${over ? 'Overdue since' : 'Expected by'} ${fmtDue(item.due_date)}` : 'No due date'}</Text>

    {reminder.actions}
    {item.status === 'pending' ? <View style={{ marginBottom: 8 }}>
      <Labeled label={recv ? 'RECORD A PAYMENT RECEIVED' : 'RECORD A PAYMENT MADE'} colors={colors}><Input colors={colors} value={amount} onChangeText={setAmount} keyboardType="decimal-pad" /></Labeled>
      <Pressable onPress={() => setAsTx(!asTx)} accessibilityRole="checkbox" accessibilityState={{ checked: asTx }} style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 8 }}>
        <View style={{ width: 22, height: 22, borderRadius: 6, borderWidth: 2, borderColor: palette.emerald, backgroundColor: asTx ? palette.emerald : 'transparent', alignItems: 'center', justifyContent: 'center', marginRight: 10 }}>{asTx ? <Text style={{ color: readableOn(palette.emerald), fontWeight: '700' }}>✓</Text> : null}</View>
        <Text style={{ color: colors.text, flex: 1 }}>Also add it as an {recv ? 'income' : 'expense'} transaction</Text></Pressable>
      <Button title="Record payment" onPress={() => void pay()} busy={busy} />
      <Button title="Mark as fully paid" kind="ghost" onPress={() => void run(() => markSettled(getServiceDb(), scope, item.id))} disabled={busy} />
    </View> : null}
    {error ? <Text style={{ color: palette.expenseText, marginBottom: 8 }}>{error}</Text> : null}

    {item.payments.length ? <View style={{ marginTop: 8 }}><Text style={{ color: colors.muted, ...typo.label, marginBottom: 6 }}>PAYMENTS</Text>
      {item.payments.map((p, i) => <View key={i} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 8, borderBottomWidth: 1, borderBottomColor: colors.border }}>
        {recv ? <ArrowDownLeft size={16} color={palette.emerald} /> : <ArrowUpRight size={16} color={palette.danger} />}
        <Text style={{ flex: 1, color: colors.text, marginLeft: 8 }}>{fmtDate(p.at)}{p.transaction_id ? ' · linked to a transaction' : ' · recorded by hand'}</Text>
        <Text style={{ color: colors.text, fontWeight: '700', fontVariant: ['tabular-nums'] }}>{formatPaise(p.amount_paise)}</Text></View>)}</View> : null}

    <Button title="Edit" kind="ghost" onPress={() => onEdit(item)} />
    <Button title="Delete" kind="danger" onPress={() => Alert.alert('Delete this?', 'Linked transactions are not deleted.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: () => { void run(async () => { await deleteExpected(getServiceDb(), scope, item.id); onClose(); }); } }])} />
  </Sheet>{reminder.sheet}</>;
}
void CategoryIcon;
