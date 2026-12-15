import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Keyboard, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { palette, radius, tint } from '../../theme';
import { ArrowDownLeft, ArrowDownUp, ArrowUpRight, CalendarDays, Info, Search, NotebookPen, ArrowLeftRight, X } from 'lucide-react-native';
import { Check } from '../../icons';
import { EmptyBlock, Input, Labeled, SearchField, Segmented, Sheet, currencySymbol, formatPaise, type Colors } from '../ui/common';
import { DatePickerModal } from '../ui/CalendarDatePicker';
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
import { PersonChip } from './SplitEditor';
import { validExpectedDraft } from '../ui/formModel';
import { FormField } from '../ui/formFields';
import { showToast } from '../ui/Toast';
import { localYmd } from '../services/dateUtils';
import { listContacts } from '../services/splitService';
import type { Contact } from '../services/splitService';
import { dialCodeForPhone, normalizeContactPhone, phoneVisibleOnEdit, phoneVisibleOnNew, resolveExpectedPhone, saveExpectedPhone } from '../services/expectedPhone';
import { PhoneField } from '../ui/PhoneField';
import { PaymentAppChooser } from '../ui/PaymentAppChooser';
import { parseMoneyToPaise } from '../services/splitDraft';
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
      onOpenExpected={openExpected} onAddExpected={addExpectedForPayee} onPhoneSaved={onChanged} />}
    <ExpectedForm state={form} people={people} history={expected} scope={scope} colors={colors} onClose={() => setForm(null)} onSaved={async () => { setForm(null); await changed(); }} />
    <ExpectedDetail item={detail} scope={scope} colors={colors} onClose={() => setDetailId(null)} onChanged={changed} onPhoneSaved={onChanged} onEdit={(e) => { setDetailId(null); setForm({ edit: e }); }} />
  </View></SummaryVisibility>;
}

function ExpectedChoice({ label, active, tonal, icon, colors, onPress }: {
  label: string; active?: boolean; tonal?: boolean; icon?: React.ReactNode; colors: Colors; onPress: () => void;
}) {
  const foreground = active ? tonal ? palette.report : palette.onNavy : colors.muted;
  return <Pressable accessibilityRole="button" accessibilityState={{ selected: !!active }} onPress={onPress}
    style={{ minHeight: 44, justifyContent: 'center' }}>
    <View style={{ minHeight: 34, flexDirection: 'row', alignItems: 'center', gap: 6, borderRadius: radius.pill,
      paddingHorizontal: 12, paddingVertical: 5, borderWidth: StyleSheet.hairlineWidth,
      borderColor: active ? palette.purpleFill : colors.border,
      backgroundColor: active ? tonal ? tint(palette.report, 0.12) : palette.purpleFill : colors.card }}>
      {icon ?? (active && tonal ? <Check size={13} color={foreground} /> : null)}
      <Text style={{ color: foreground, fontSize: 13, fontWeight: active ? '500' : '400', flexShrink: 1 }}>{label}</Text>
    </View>
  </Pressable>;
}

function ExpectedForm({ state, people, history, scope, colors: themeColors, onClose, onSaved }: {
  state: { edit?: ExpectedPayment; person?: string; direction?: ExpectedDirection } | null; people: PersonAggregate[]; history: ExpectedPayment[]; scope: string | null; colors: Colors; onClose: () => void; onSaved: () => void;
}) {
  const colors = themeColors.canvas === palette.darkCanvas ? themeColors : {
    ...themeColors, canvas: palette.purpleFormCanvas, border: palette.purpleFormBorder,
  };
  const [direction, setDirection] = useState<ExpectedDirection>('receive');
  const [person, setPerson] = useState(''); const [amount, setAmount] = useState(''); const [note, setNote] = useState(''); const [due, setDue] = useState('');
  const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const [friends, setFriends] = useState<string[]>([]);
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [phone, setPhone] = useState(''); const [dialCode, setDialCode] = useState('+91'); const [phoneError, setPhoneError] = useState(false);
  const [phoneEditing, setPhoneEditing] = useState(false);
  const [picker, setPicker] = useState(false);
  const [searching, setSearching] = useState(false);
  const open = state !== null; const edit = state?.edit;
  useEffect(() => {
    if (!state) return;
    setError(''); setPicker(false); setSearching(false);
    setDirection(edit?.direction ?? state.direction ?? 'receive'); setPerson(edit?.person ?? state.person ?? ''); setAmount(edit ? String(edit.amount_paise / 100) : '');
    setNote(edit?.note ?? ''); setDue(edit?.due_date ?? ''); setPhone(''); setDialCode('+91'); setPhoneError(false); setPhoneEditing(false);
  }, [state, edit]);
  useEffect(() => {
    if (!open) return;
    let live = true;
    setFriends([]); setContacts([]);
    try { void listContacts(getServiceDb(), scope).then((loaded) => { if (live) { setFriends(loaded.map((contact) => contact.name)); setContacts(loaded); } }).catch(() => undefined); }
    catch { /* Suggestions are optional while the local database is unavailable. */ }
    return () => { live = false; };
  }, [open, scope]);
  const resolvedPhone = resolveExpectedPhone(contacts, person);
  const personKey = payeeDisplayKey(person);
  useEffect(() => {
    setPhone(resolvedPhone.phone ?? ''); setDialCode(dialCodeForPhone(resolvedPhone.phone)); setPhoneError(false); setPhoneEditing(false);
  // A new person must never inherit a draft number from the previous person.
  }, [personKey, contacts]); // eslint-disable-line react-hooks/exhaustive-deps
  const suggestions = useMemo(() => {
    const names = new Map<string, string>();
    for (const name of [...friends, ...[...people].sort((a, b) => b.lastAt.localeCompare(a.lastAt)).map((payee) => payee.rawName)]) {
      const key = payeeDisplayKey(name);
      if (!names.has(key)) names.set(key, name);
    }
    return [...names.values()];
  }, [friends, people]);
  const reasons = useMemo(() => [...new Set([...history].sort((a, b) => b.created_at.localeCompare(a.created_at))
    .map((item) => item.note?.trim()).filter((value): value is string => !!value))].slice(0, 3), [history]);
  const save = async () => {
    setError('');
    const normalized = normalizeContactPhone(phone, dialCode);
    const phoneVisible = edit ? phoneVisibleOnEdit(person, resolvedPhone) : phoneVisibleOnNew(person, resolvedPhone);
    if (phoneVisible && !normalized.ok) { setPhoneError(true); return; }
    setBusy(true);
    try {
      const rupees = Number(amount);
      if (!Number.isFinite(rupees) || rupees <= 0) throw new Error('Enter an amount greater than zero.');
      const db = getServiceDb(); const amountPaise = Math.round(rupees * 100);
      if (edit) await updateExpected(db, scope, edit.id, { person, amountPaise, note, dueDate: due.trim() || null });
      else await createExpected(db, scope, { person, amountPaise, note, dueDate: due.trim() || null, direction });
      const current = resolvedPhone.phone ?? '';
      const changedPhone = edit ? phoneVisible && phone !== current : phoneVisible && normalized.ok && !!normalized.value;
      let phoneFailed = false;
      if (changedPhone) {
        try { await saveExpectedPhone(db, scope, person, phone, dialCode); }
        catch { phoneFailed = true; showToast("Couldn't save the phone number", 'warning'); }
      }
      onSaved();
      if (!phoneFailed) showToast('Saved');
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save.'); } finally { setBusy(false); }
  };
  const title = edit ? 'Edit expected payment' : 'New expected payment';
  const key = payeeDisplayKey(person);
  const selectedName = suggestions.find((name) => payeeDisplayKey(name) === key);
  const matches = (searching
    ? suggestions.filter((name) => payeeDisplayKey(name).includes(key))
    : selectedName ? [selectedName, ...suggestions.filter((name) => name !== selectedName)] : suggestions
  ).slice(0, 12);
  const newName = searching && !!key && !suggestions.some((name) => payeeDisplayKey(name) === key);
  const choosePerson = (name: string) => {
    setPerson(name.trim());
    setSearching(false);
    Keyboard.dismiss();
  };
  const quickDates = ([['Today', 0], ['Tomorrow', 1], ['In a week', 7]] as const).map(([label, offset]) => {
    const date = new Date(); date.setDate(date.getDate() + offset);
    return [label, localYmd(date)] as const;
  });
  const valid = validExpectedDraft(person, amount);
  const receiving = direction === 'receive';
  const directionColor = receiving ? palette.incomeText : colors.text;
  const directionTint = receiving ? tint(palette.income, 0.14) : tint(colors.muted, 0.12);
  const DirectionIcon = receiving ? ArrowDownLeft : ArrowUpRight;
  const dueLabel = due ? new Date(due + 'T12:00:00').toLocaleDateString('en-GB', {
    weekday: 'short', day: 'numeric', month: 'short',
  }) : '';
  const customDate = !!due && !quickDates.some(([, date]) => date === due);
  const label = edit ? 'Save changes' : 'Add expected payment';
  return <Sheet visible={open} onClose={onClose} title={title} compactHeader colors={colors}
    footer={<View style={{ gap: 8 }}>
      {!valid && <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
        <Info size={15} color={colors.muted} />
        <Text style={{ color: colors.muted, fontSize: 12, flexShrink: 1 }}>Choose a person and enter an amount</Text>
      </View>}
      <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy || !valid }} disabled={busy || !valid}
        onPress={() => void save()} style={({ pressed }) => ({ minHeight: 50, borderRadius: radius.pill, padding: 10,
          justifyContent: 'center', alignItems: 'center', opacity: pressed ? 0.8 : 1,
          backgroundColor: busy || !valid ? tint(palette.report, 0.14) : palette.purpleFill })}>
        <Text style={{ color: busy || !valid ? colors.muted : palette.onNavy, fontSize: 15, fontWeight: '500' }}>{label}</Text>
      </Pressable>
    </View>}>
    <View style={{ gap: 14 }}>
      {!edit && <Segmented purple colors={colors} value={direction} onChange={setDirection}
        options={[[ 'receive', 'They will pay me'], ['pay', 'I will pay them']] as const} />}
      <View style={{ gap: 7 }}>
        <FormField compact label={receiving ? 'From' : 'To'} colors={colors} value={person} highlighted={!!key && !searching}
          onChangeText={(name) => { setPerson(name); setSearching(true); setPhone(''); setPhoneError(false); }}
          icon={<Search size={17} color={colors.muted} />} placeholder="Search or type a name" maxLength={80}
          trailing={person ? <Pressable accessibilityRole="button" accessibilityLabel="Clear person" onPress={() => choosePerson('')}
            style={{ width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center', marginRight: -10 }}>
            <X size={17} color={colors.muted} />
          </Pressable> : undefined} />
        {!edit && (matches.length > 0 || newName) && <ScrollView horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false}>
          {newName && <ExpectedChoice label={'Add “' + toTitleCase(person) + '” as a new person'} colors={colors} onPress={() => choosePerson(person)} />}
          {matches.map((name) => <PersonChip tinted key={payeeDisplayKey(name)} label={toTitleCase(name)} active={key === payeeDisplayKey(name)}
            onPress={() => choosePerson(name)} colors={colors} />)}
        </ScrollView>}
      </View>
      {(edit ? phoneVisibleOnEdit(person, resolvedPhone) : phoneVisibleOnNew(person, resolvedPhone)) && <View style={{ gap: 5 }}>
        <PhoneField colors={colors} value={phone} onChangeText={(value) => { setPhone(value); setPhoneError(false); setPhoneEditing(true); }}
          dialCode={dialCode} onDialCode={setDialCode} error={phoneError} saved={!!edit && !!resolvedPhone.phone && !phoneEditing && phone === resolvedPhone.phone}
          onEdit={() => setPhoneEditing(true)} />
        {!phoneError && (edit ? !resolvedPhone.phone : true) && <Text style={{ color: colors.muted, fontSize: 12, marginLeft: 3 }}>
          {edit ? `No phone saved for ${person.trim().split(/\s+/)[0]}.` : `Saved to ${person.trim().split(/\s+/)[0]}'s contact on this phone.`}
        </Text>}
      </View>}
      <FormField compact label="Amount" amount colors={colors} tone={directionColor}
        value={amount} onChangeText={setAmount} keyboardType="decimal-pad" placeholder="0"
        trailing={<View style={{ flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 5, borderRadius: radius.pill,
          paddingHorizontal: 9, paddingVertical: 4, backgroundColor: directionTint }}>
          <DirectionIcon size={14} color={directionColor} />
          <Text style={{ color: directionColor, fontSize: 12, flexShrink: 1 }}>{receiving ? 'Coming to you' : 'Going out'}</Text>
        </View>} />
      <View style={{ gap: 4 }}>
        <FormField compact label="Reason · optional" colors={colors} value={note} onChangeText={setNote}
          icon={<NotebookPen size={17} color={colors.muted} />} placeholder="For example, Dinner split or rent share" maxLength={200} />
        {!edit && reasons.length > 0 && <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 7 }}>
          {reasons.map((reason) => <ExpectedChoice key={reason} label={reason} active={note === reason} tonal colors={colors} onPress={() => setNote(reason)} />)}
        </View>}
      </View>
      <View style={{ gap: 3 }}>
        <Text style={{ color: colors.muted, fontSize: 13, fontWeight: '500', marginLeft: 3 }}>Expected by · optional</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 7 }}>
          <ExpectedChoice label="No date" active={!due} onPress={() => setDue('')} colors={colors} />
          {quickDates.map(([option, date]) => <ExpectedChoice key={date} label={option} active={due === date} onPress={() => setDue(date)} colors={colors} />)}
          <ExpectedChoice label={customDate ? dueLabel : 'Pick a date'} active={customDate} colors={colors}
            icon={<CalendarDays size={15} color={customDate ? palette.onNavy : colors.muted} />}
            onPress={() => { Keyboard.dismiss(); setPicker(true); }} />
        </View>
      </View>
      {valid && <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: directionTint, borderRadius: 14, padding: 11 }}>
        <DirectionIcon size={17} color={directionColor} />
        <Text style={{ color: directionColor, flex: 1, fontSize: 13, fontWeight: '500' }} accessibilityLiveRegion="polite">
          {receiving ? toTitleCase(person) + ' will pay you' : 'You will pay ' + toTitleCase(person)} {formatPaise(Math.round(Number(amount) * 100))}
          {dueLabel ? ' · Due ' + dueLabel : ''}
        </Text>
      </View>}
      {!!error && <Text style={{ color: palette.expenseText, fontSize: 12 }} accessibilityLiveRegion="polite">{error}</Text>}
    </View>
    <DatePickerModal visible={open && picker} value={due || null} colors={colors} purple title="Expected by"
      onCancel={() => setPicker(false)} onConfirm={(date) => { setDue(date); setPicker(false); }} />
  </Sheet>;
}

function ExpectedDetail({ item, scope, colors, onClose, onChanged, onPhoneSaved, onEdit }: { item: ExpectedPayment | null; scope: string | null; colors: Colors; onClose: () => void; onChanged: () => Promise<void>; onPhoneSaved: () => void; onEdit: (e: ExpectedPayment) => void }) {
  const [amount, setAmount] = useState(''); const [asTx, setAsTx] = useState(true); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const [paymentContacts, setPaymentContacts] = useState<Contact[]>([]);
  useEffect(() => { if (item) { setAmount(String(outstandingPaise(item) / 100)); setError(''); setAsTx(true); } }, [item?.id, item?.paid_paise]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!item) return;
    let live = true;
    void listContacts(getServiceDb(), scope).then((contacts) => { if (live) setPaymentContacts(contacts); }).catch(() => undefined);
    return () => { live = false; };
  }, [item?.id, scope]); // eslint-disable-line react-hooks/exhaustive-deps
  const reminder = useExpectedReminder(item, scope, colors, false, onPhoneSaved);
  if (!item) return null;
  const recv = item.direction === 'receive'; const left = outstandingPaise(item);
  const paymentContact = resolveExpectedPhone(paymentContacts, item.person);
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
    {!recv && !settled ? paymentContact.kind === 'ambiguous'
      ? <Text style={{ color: colors.muted, fontSize: 12 }}>Multiple friends have this name. Open the correct friend to pay them.</Text>
      : <PaymentAppChooser name={name} phone={paymentContact.phone}
        upiId={paymentContact.kind === 'one' ? paymentContact.contact.upi_id : null}
        amountPaise={parseMoneyToPaise(amount) ?? 0} note={item.note ?? undefined} colors={colors} /> : null}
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
