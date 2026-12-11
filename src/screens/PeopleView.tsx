import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Keyboard, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { palette, radius } from '../../theme';
import { ArrowDownUp, CalendarDays, NotebookPen, ArrowLeftRight } from 'lucide-react-native';
import { Check } from '../../icons';
import { Chip, EmptyBlock, Input, Labeled, SearchField, Segmented, Sheet, currencySymbol, formatPaise, type Colors } from '../ui/common';
import { DateField } from '../ui/CalendarDatePicker';
import { PayeeRow } from '../components/PayeeRow';
import { toTitleCase } from '../utils/format';
import { SummaryCard, SummaryVisibility } from '../components/SummaryCard';
import { transactionCount } from '../components/summaryCardModel';
import { ExpectedTab } from './ExpectedTab';
import { PayeeAvatar } from '../components/PayeeAvatar';
import { AmountText, cardSurface, DetailsCard, PillButton, SectionLabel, SheetEditButton, SheetHero, StatusChip } from '../ui/display';
import { dueDisplay } from '../ui/displayModel';
import { SwitchRow } from '../ui/rows';
import { PayeeDetailSheet } from './PayeeDetailSheet';
import { useProgressiveCount } from '../ui/perf';
import { aggregatePeople, payeeDisplayKey, totalsOf, type PersonAggregate } from '../services/peopleService';
import {
  createExpected, deleteExpected, expectedBadge, listExpected, markSettled, outstandingPaise, recordPayment, recordPaymentWithTransaction, summarizeExpected, updateExpected,
  type ExpectedDirection, type ExpectedPayment,
} from '../services/expectedPaymentService';
import { getServiceDb, syncPendingTransactions } from '../services/transactionService';
import { SplitPeople } from './SplitPeople';
import { useExpectedReminder } from './ExpectedReminder';
import type { SplitGroup } from '../services/splitService';
import type { CategoryView } from '../services/categoryService';
import type { Session, TransactionEntity } from '../db/types';

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

const payeeSortOptions = [
  ['count', 'Most transactions'],
  ['recent', 'Recent'],
  ['name', 'Name A to Z'],
  ['amount', 'Highest amount'],
] as const;
type PayeeSort = (typeof payeeSortOptions)[number][0];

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
    <View style={{ marginBottom: 14 }}><Segmented fitContent purple colors={colors} value={tab} onChange={(next) => { setStartFilter(undefined); setTab(next); }} badges={{ expected: expectedBadge(summary) }} options={[['friends', 'Friends'], ['groups', 'Groups'], ['payees', 'Payees'], ['expected', 'Expected']] as const} /></View>

    {tab === 'friends' || tab === 'groups' ? <SplitPeople categories={categories} tab={tab} scope={scope} colors={colors} refreshKey={refreshKey} onChanged={onChanged} expected={expected} onGoExpected={() => setTab('expected')}
      onOpenExpected={(e) => { setTab('expected'); setDetailId(e.id); }} onAddSplit={onAddSplit} /> : null}
    {tab === 'payees' ? <View style={{ paddingBottom: 16 }}>
      <SummaryCard totals={all} caption={`${people.length} ${people.length === 1 ? 'person' : 'people'} · ${transactionCount(all.count)}`} colors={colors} showEye />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 12 }}>
        <View style={{ flex: 1 }}><SearchField colors={colors} value={query} onChangeText={setQuery} placeholder="Search payees" pill purple /></View>
        <Pressable onPress={() => { Keyboard.dismiss(); setSortOpen(true); }} accessibilityRole="button" accessibilityLabel={`Sort: ${activeSort.toLowerCase()}`}
          style={{ width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.card, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border }}>
          <ArrowDownUp size={19} color={colors.text} />
        </Pressable>
      </View>
      {people.length === 0 ? <View><EmptyBlock title="No payees yet" text="People appear here from the merchants and names on your transactions." colors={colors} /><PillButton label="Add transaction" colors={colors} onPress={onAddTransaction} /></View>
        : shown.length === 0 ? <EmptyBlock title="No match" text="No one matches that search." colors={colors} />
        : <View removeClippedSubviews style={{ backgroundColor: colors.card, borderColor: colors.border, borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.lg, paddingHorizontal: 14, marginTop: 12, overflow: 'hidden' }}>
          {shown.slice(0, limit).map((p, i) => <PayeeRow key={p.key} payee={p} divider={i < limit - 1} colors={colors} onOpen={setPersonKey} />)}
        </View>}
    </View> : null}
    {tab === 'expected' ? <ExpectedTab expected={expected} summary={summary} initialFilter={startFilter} colors={colors} onAdd={() => setForm({})} onOpen={openExpected} /> : null}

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
    {!edit ? <Labeled sentence label="Who pays whom" colors={colors}><View style={{ flexDirection: 'row' }}>
      <Chip label="They will pay me" active={direction === 'receive'} onPress={() => setDirection('receive')} colors={colors} color={palette.purpleFill} />
      <Chip label="I will pay them" active={direction === 'pay'} onPress={() => setDirection('pay')} colors={colors} color={palette.purpleFill} /></View></Labeled> : null}
    <Labeled sentence label="Person" colors={colors}>
      <Input purple colors={colors} value={person} onChangeText={setPerson} placeholder="Name" maxLength={80} />
      {!edit && people.length ? <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginTop: 8 }}>{people.slice(0, 8).map((p) => <Chip key={p.key} label={p.name} color={palette.purpleFill} active={payeeDisplayKey(person) === p.key} onPress={() => setPerson(p.rawName)} colors={colors} />)}</ScrollView> : null}
    </Labeled>
    <Labeled sentence label={`Amount (${currencySymbol()})`} colors={colors}><Input purple colors={colors} value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="0.00" /></Labeled>
    <Labeled sentence label="Reason / note (optional)" colors={colors}><Input purple colors={colors} value={note} onChangeText={setNote} placeholder="e.g. Dinner split, loan, rent share" maxLength={200} /></Labeled>
    <Labeled sentence label="Expected by (optional)" colors={colors} hint="Tap to pick a date. Leave empty if there's no date.">
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View style={{ flex: 1 }}><DateField purple value={due || null} onChange={(ymd) => setDue(ymd)} colors={colors} title="Expected by" placeholder="Select date (optional)" /></View>
        {due ? <Pressable onPress={() => setDue('')} hitSlop={8} accessibilityRole="button" accessibilityLabel="Clear date" style={{ padding: 6 }}><Text style={{ color: colors.muted, fontSize: 20, lineHeight: 20 }}>×</Text></Pressable> : null}
      </View>
    </Labeled>
    {error ? <Text style={{ color: palette.expenseText, marginBottom: 8 }}>{error}</Text> : null}
    <PillButton label={edit ? 'Save changes' : 'Add'} kind="filled" colors={colors} onPress={() => void save()} disabled={busy} />
  </Sheet>;
}

function ExpectedDetail({ item, scope, colors, onClose, onChanged, onEdit }: { item: ExpectedPayment | null; scope: string | null; colors: Colors; onClose: () => void; onChanged: () => Promise<void>; onEdit: (e: ExpectedPayment) => void }) {
  const [amount, setAmount] = useState(''); const [asTx, setAsTx] = useState(true); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => { if (item) { setAmount(String(outstandingPaise(item) / 100)); setError(''); setAsTx(true); } }, [item?.id, item?.paid_paise]); // eslint-disable-line react-hooks/exhaustive-deps
  const reminder = useExpectedReminder(item, scope, colors);
  if (!item) return null;
  const recv = item.direction === 'receive'; const left = outstandingPaise(item);
  const run = async (fn: () => Promise<unknown>) => { setError(''); setBusy(true); try { await fn(); await onChanged(); } catch (e) { setError(e instanceof Error ? e.message : 'Something went wrong.'); } finally { setBusy(false); } };
  const pay = () => run(async () => {
    const rupees = Number(amount); if (!Number.isFinite(rupees) || rupees <= 0) throw new Error('Enter an amount greater than zero.');
    const paise = Math.round(rupees * 100); const db = getServiceDb();
    if (asTx) await recordPaymentWithTransaction(db, scope, item.id, { amountPaise: paise }); else await recordPayment(db, scope, item.id, { amountPaise: paise });
  });
  const settled = item.status === 'settled';
  const name = toTitleCase(item.person);
  const due = dueDisplay(item.due_date);
  const percent = Math.min(100, (item.paid_paise / item.amount_paise) * 100);
  const visibleAmount = settled ? item.amount_paise : left;
  const edit = <SheetEditButton label="Edit expected payment" onPress={() => onEdit(item)} />;
  return <><Sheet visible onClose={onClose} title={name} colors={colors} handlesOnly headerAction={edit}>
    <SheetHero title={name} titleSize={17} colors={colors} art={<PayeeAvatar name={name} size={60} dark={colors.canvas === palette.darkCanvas} />}
      amount={<AmountText paise={recv ? visibleAmount : -visibleAmount} colors={colors} muted={settled} style={{ fontSize: 32 }} />}
      caption={settled ? 'Settled' : recv ? 'Still to receive' : 'Still to pay'}
      chips={settled ? <StatusChip label={item.settled_at ? 'Settled ' + fmtDate(item.settled_at) : 'Settled'} colors={colors} tone="success" /> : <StatusChip {...due} colors={colors} />} />
    <View style={[cardSurface(colors), { padding: 12, gap: 7, marginBottom: 10 }]}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={{ color: colors.muted, fontSize: 12 }}>Paid {formatPaise(item.paid_paise)}</Text>
        <Text style={{ color: colors.muted, fontSize: 12 }}>Total {formatPaise(item.amount_paise)}</Text>
      </View>
      <View style={{ height: 8, borderRadius: 4, backgroundColor: colors.border, overflow: 'hidden' }}><View style={{ height: 8, borderRadius: 4, width: `${percent}%`, backgroundColor: palette.income }} /></View>
    </View>
    <DetailsCard colors={colors} rows={[
      { label: 'Reason', value: item.note || '—', icon: <NotebookPen size={16} color={colors.muted} /> },
      { label: 'Expected by', value: item.due_date ? new Date(item.due_date + 'T12:00:00').toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' }) : 'No due date', icon: <CalendarDays size={16} color={colors.muted} /> },
      { label: 'Direction', value: recv ? 'Will pay you' : 'You will pay', icon: <ArrowLeftRight size={16} color={colors.muted} /> },
    ]} />
    {reminder.actions}
    {!settled && <>
      <SectionLabel colors={colors}>{recv ? 'Record a payment received' : 'Record a payment made'}</SectionLabel>
      <View style={[cardSurface(colors), { padding: 10, gap: 6 }]}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text style={{ color: colors.text, fontSize: 20, fontWeight: '500' }}>{currencySymbol()}</Text>
          <Input purple colors={colors} value={amount} onChangeText={setAmount} keyboardType="decimal-pad" accessibilityLabel="Payment amount" style={{ flex: 1, fontSize: 20 }} />
        </View>
        <SwitchRow purple last colors={colors} title={'Also add as an ' + (recv ? 'income' : 'expense') + ' transaction'} value={asTx} onValueChange={setAsTx} />
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <PillButton label="Record payment" kind="filled" grow height={46} colors={colors} disabled={busy} onPress={() => void pay()} />
          <PillButton label="Mark fully paid" grow height={46} colors={colors} disabled={busy} onPress={() => void run(() => markSettled(getServiceDb(), scope, item.id))} />
        </View>
      </View>
    </>}
    {error && <Text style={{ color: palette.expenseText, marginTop: 8 }} accessibilityLiveRegion="polite">{error}</Text>}
    {!!item.payments.length && <><SectionLabel colors={colors}>Payments</SectionLabel>
      <DetailsCard colors={colors} rows={item.payments.map((payment, index) => ({
        id: String(index),
        label: fmtDate(payment.at) + (payment.transaction_id ? ' · linked to a transaction' : ' · recorded by hand'),
        value: <AmountText paise={recv ? payment.amount_paise : -payment.amount_paise} colors={colors} />,
      }))} />
    </>}
    <PillButton label="Delete expected payment" kind="quiet" colors={colors} disabled={busy} onPress={() => Alert.alert('Delete this?', 'Linked transactions are not deleted.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: () => { void run(async () => { await deleteExpected(getServiceDb(), scope, item.id); onClose(); }); } },
    ])} />
  </Sheet>{reminder.sheet}</>;
}
