import { AtSign, Banknote, CalendarClock, CalendarDays, CircleCheck, Link, Phone, Receipt, Smartphone, UserPlus, Users } from 'lucide-react-native';
import { CATEGORY_ICON_MAP, ChevronRight } from '../../icons';
import { PayeeAvatar } from '../components/PayeeAvatar';
import { WhatsAppIcon } from '../ui/WhatsAppIcon';
import { AmountText, cardSurface, DetailsCard, IconTile, PillButton, SectionLabel as Section, SheetEditButton, SheetHero, StatusChip } from '../ui/display';
import { balancesWithMe, expenseDebts } from '../services/splitBalances';
import { friendExpenseEffect } from '../ui/splitDisplay';
import type { CategoryView } from '../services/categoryService';
import { categoryLabel, toTitleCase } from '../utils/format';
import { memo, useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { palette, radius } from '../../theme';
import { Button, Chip, Input, Labeled, SearchField, Sheet, formatPaise, type Colors } from '../ui/common';
import { hapticLight, hapticSuccess } from '../ui/haptics';
import { ChangeText } from '../ui/motion';
import { showToast } from '../ui/Toast';
import { Reveal } from './ProfileView';
import { AddPerson, SPLIT_LOCAL_NOTE, SplitSheet } from './SplitEditor';
import { SettleSheet, type SettleTarget } from './SettleSheet';
import { getServiceDb } from '../services/transactionService';
import { SELF, SplitError } from '../services/splitMath';
import {
  addGroupMember, archiveGroup, createContact, createGroup, deleteContact, deleteGroup, deleteSplitExpense, listSplitExpenses, recordSettlement, removeGroupMember, renameGroup, unarchiveGroup,
  updateContact, updateSplitExpense, type Contact, type SplitExpense, type SplitGroup,
} from '../services/splitService';
import { balanceWord, buildFriendDetail, buildGroupDetail, loadOverview, type GroupRow, type Ledger, type Overview } from '../services/splitOverview';
import type { ExpectedPayment } from '../services/expectedPaymentService';
import { outstandingPaise } from '../services/expectedPaymentService';

const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });
const messageOf = (e: unknown, fallback: string) => (e instanceof SplitError || e instanceof Error ? e.message : fallback);

export interface SplitData { overview: Overview; ledger: Ledger; allGroups: SplitGroup[]; allContacts: Contact[] }

/** Reads the whole split picture for the People tab. Reloads when `refreshKey` changes (any save elsewhere in the app). */
export function useSplitData(scope: string | null, refreshKey: number) {
  const [data, setData] = useState<SplitData | null>(null);
  const reload = useCallback(async () => { setData(await loadOverview(getServiceDb(), scope)); }, [scope]);
  useEffect(() => { void reload().catch(() => undefined); }, [reload, refreshKey]);
  return { data, reload };
}

/** What the settle-up sheet needs about a person: balance, what the reminder is for, and their phone / UPI ID (kept on the device). */
function settleTarget(data: SplitData, id: string, balancePaise: number, opts: { groupId?: string | null; context?: string } = {}): SettleTarget {
  const c = data.allContacts.find((x) => x.id === id);
  return { id, label: data.overview.labels.get(id) ?? c?.name ?? 'Removed person', name: c?.name, balancePaise, groupId: opts.groupId, context: opts.context, phone: c?.phone ?? null, upiId: c?.upi_id ?? null };
}

// ------------------------------------------------------------------------------------------------------- small pieces
/** "You're owed Rs X" / "You owe Rs X" / "You're all settled up", with the two parts underneath when both exist. */
export function BalanceCard({ netPaise, owedPaise, owePaise, colors }: { netPaise: number; owedPaise: number; owePaise: number; colors: Colors }) {
  const tone = netPaise > 0 ? palette.incomeText : colors.text;
  const headline = netPaise > 0 ? `You're owed ${formatPaise(netPaise)}` : netPaise < 0 ? `You owe ${formatPaise(-netPaise)}` : "You're all settled up";
  return <View accessible accessibilityLabel={headline} style={[cardSurface(colors), { padding: 16 }]}>
    <ChangeText value={headline} style={{ color: tone, fontSize: 24, fontWeight: '700', fontVariant: ['tabular-nums'] }} numberOfLines={1} adjustsFontSizeToFit />
    {owedPaise > 0 && owePaise > 0 ? <Text style={{ color: colors.muted, marginTop: 4 }}>{formatPaise(owedPaise)} owed to you · {formatPaise(owePaise)} you owe</Text> : null}
  </View>;
}

function BalanceText({ balancePaise, colors, settledLabel = 'Settled' }: { balancePaise: number; colors: Colors; settledLabel?: string }) {
  const word = balanceWord(balancePaise);
  return <StatusChip colors={colors} tone={word === 'you_owe' ? 'neutral' : 'success'} emphasized
    label={word === 'settled' ? settledLabel : (word === 'owes_you' ? 'Owes you ' : 'You owe ') + formatPaise(Math.abs(balancePaise))}
    icon={word === 'settled' ? <CircleCheck size={13} color={palette.incomeText} /> : undefined} />;
}

const Row = memo(function Row({ label, caption, balancePaise, colors, onPress, last, group, phone, rowId, onOpen }: {
  label: string; caption?: string; balancePaise: number; colors: Colors; onPress?: () => void; last?: boolean; group?: boolean; phone?: boolean; rowId?: string; onOpen?: (id: string) => void;
}) {
  const name = toTitleCase(label);
  const activate = onOpen && rowId ? () => onOpen(rowId) : onPress;
  return <Pressable onPress={activate} disabled={!activate} accessibilityRole={activate ? 'button' : undefined}
    style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', minHeight: 56, paddingVertical: 7, gap: 8, borderBottomWidth: last ? 0 : StyleSheet.hairlineWidth, borderBottomColor: colors.border, opacity: pressed ? 0.7 : 1 })}>
    {group ? <IconTile color={palette.report}><Users size={19} color={palette.report} /></IconTile>
      : <PayeeAvatar name={name} size={42} dark={colors.canvas === palette.darkCanvas} />}
    <View style={{ flex: 1, minWidth: 0 }}>
      <Text numberOfLines={1} style={{ color: colors.text, fontWeight: '500', fontSize: 15 }}>{name}</Text>
      {caption && <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
        {phone && <Phone size={11} color={colors.muted} />}
        <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 12, flexShrink: 1 }}>{caption}</Text>
      </View>}
    </View>
    <View style={{ alignItems: 'flex-end', maxWidth: '47%' }}><BalanceText balancePaise={balancePaise} colors={colors} /></View>
  </Pressable>;
});

const Card = ({ children, colors, style }: { children: React.ReactNode; colors: Colors; style?: object }) =>
  <View style={[cardSurface(colors), { paddingHorizontal: 12, overflow: 'hidden' }, style]}>{children}</View>;

function CategoryArt({ name, categories, size }: { name: string; categories: CategoryView[]; size: number }) {
  const category = categories.find((entry) => entry.name.toLowerCase() === name.toLowerCase());
  const key = category?.icon?.split(/[-_\s]+/).map((value) => value.charAt(0).toUpperCase() + value.slice(1)).join('') ?? '';
  const Icon = CATEGORY_ICON_MAP[key] ?? CATEGORY_ICON_MAP.Tag;
  const color = category?.color ?? palette.report;
  return <IconTile color={color} size={size}><Icon color={color} size={size > 40 ? 23 : 17} /></IconTile>;
}

// ------------------------------------------------------------------------------------------------------ friend form
function FriendForm({ visible, edit, scope, colors, onClose, onSaved }: { visible: boolean; edit: Contact | null; scope: string | null; colors: Colors; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(''); const [phone, setPhone] = useState(''); const [upi, setUpi] = useState(''); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  useEffect(() => { if (visible) { setName(edit?.name ?? ''); setPhone(edit?.phone ?? ''); setUpi(edit?.upi_id ?? ''); setError(''); setBusy(false); } }, [visible, edit?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const save = async () => {
    setBusy(true); setError('');
    try {
      const db = getServiceDb();
      if (edit) await updateContact(db, scope, edit.id, { name, phone, upiId: upi }); else await createContact(db, scope, { name, phone, upiId: upi });
      hapticSuccess(); onSaved(); onClose();
    } catch (e) { setError(messageOf(e, 'Could not save.')); } finally { setBusy(false); }
  };
  return <Sheet visible={visible} onClose={onClose} title={edit ? 'Edit friend' : 'Add a friend'} colors={colors} footer={<>
    {error ? <Text style={{ color: palette.expenseText, marginBottom: 8 }} accessibilityLiveRegion="polite">{error}</Text> : null}
    <Button purple title={edit ? 'Save changes' : 'Add friend'} onPress={() => void save()} busy={busy} />
  </>}>
    <Labeled sentence label="Name" colors={colors}><Input purple colors={colors} value={name} onChangeText={(t) => { setName(t); setError(''); }} placeholder="e.g. Rohan" autoCapitalize="words" maxLength={80} accessibilityLabel="Name" /></Labeled>
    <Labeled sentence label="Phone (optional)" colors={colors} hint="Used only to open a WhatsApp chat when you remind them. Stays on this device.">
      <Input purple colors={colors} value={phone} onChangeText={(t) => { setPhone(t); setError(''); }} placeholder="+91 98765 43210" keyboardType="phone-pad" maxLength={20} accessibilityLabel="Phone number" />
    </Labeled>
    <Labeled sentence label="Their upi id (optional)" colors={colors} hint="For paying them back. Stays on this device.">
      <Input purple colors={colors} value={upi} onChangeText={(t) => { setUpi(t); setError(''); }} placeholder="name@bank" autoCapitalize="none" autoCorrect={false} maxLength={80} accessibilityLabel="UPI ID" />
    </Labeled>
    <Text style={{ color: colors.muted, fontSize: 12 }}>Friends are just entries in your own ledger. They do not need Velnora. {SPLIT_LOCAL_NOTE}</Text>
  </Sheet>;
}

// ------------------------------------------------------------------------------------------------------ expense detail
function ExpenseSheet({ expense, labels, categories, scope, colors, onClose, onChanged }: { expense: SplitExpense | null; labels: Map<string, string>; categories: CategoryView[]; scope: string | null; colors: Colors; onClose: () => void; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  useEffect(() => { setEditing(false); }, [expense?.id]);
  if (!expense) return null;
  const name = (id: string) => toTitleCase(labels.get(id)) || 'Removed person';
  const linked = !!expense.transaction_id;
  const payers = expense.rows.filter((r) => r.paidPaise > 0);
  const debts = balancesWithMe(expenseDebts(expense.rows));
  const remove = () => Alert.alert(linked ? 'Remove split?' : 'Delete expense?',
    linked ? 'The split is removed and the payment counts in full in your spending again. Payments you recorded stay.' : 'This removes the expense and changes everyone\'s balance. Payments you recorded stay.', [
      { text: 'Cancel', style: 'cancel' },
      { text: linked ? 'Remove' : 'Delete', style: 'destructive', onPress: () => { void deleteSplitExpense(getServiceDb(), scope, expense.id).then(() => { onChanged(); onClose(); }); } },
    ]);
  return <>
    <Sheet visible={!editing} onClose={onClose} title={toTitleCase(expense.title)} handlesOnly colors={colors}>
      <SheetHero colors={colors} title={toTitleCase(expense.title)} art={<CategoryArt name={expense.category} categories={categories} size={56} />}
        amount={<AmountText paise={expense.total_paise} sign="plain" colors={colors} style={{ fontSize: 32 }} />}
        chips={<><StatusChip colors={colors} label={fmtDate(expense.expense_date)} icon={<CalendarDays size={13} color={colors.muted} />} />
          <StatusChip colors={colors} label={categoryLabel(expense.category)} />
          {!!payers.length && <StatusChip tone="accent" colors={colors} label={'Paid by ' + payers.map((payer) => payer.party === SELF ? 'you' : name(payer.party)).join(' and ')} />}</>} />
      <Section colors={colors}>Who owes what</Section>
      <Card colors={colors} style={{ paddingTop: 11 }}>
        <View accessibilityLabel="Proportional shares" style={{ flexDirection: 'row', height: 10, gap: 3, marginBottom: 5 }}>
          {expense.rows.filter((row) => row.sharePaise > 0).map((row) => <View key={row.party} style={{ flex: row.sharePaise, borderRadius: 5, backgroundColor: row.party === SELF ? palette.purpleFill : palette.income }} />)}
        </View>
        {expense.rows.map((r, i) => {
          const mine = r.party === SELF;
          const effect = debts.get(r.party) ?? 0;
          return <View key={r.party} style={{ flexDirection: 'row', alignItems: 'center', minHeight: 54, borderBottomWidth: i === expense.rows.length - 1 ? 0 : StyleSheet.hairlineWidth, borderBottomColor: colors.border }}>
            <PayeeAvatar name={name(r.party)} size={38} dark={colors.canvas === palette.darkCanvas} />
            <View style={{ flex: 1, marginHorizontal: 9 }}>
              <Text style={{ color: colors.text, fontWeight: '500' }}>{name(r.party)}</Text>
              {r.paidPaise > 0 ? <Text style={{ color: colors.muted, fontSize: 12 }}>Paid {formatPaise(r.paidPaise)}</Text>
                : effect !== 0 && <Text style={{ color: colors.muted, fontSize: 12 }}>{effect > 0 ? 'Owes you' : 'You owe'}</Text>}
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <AmountText paise={r.sharePaise} sign="plain" colors={colors} style={{ fontSize: 15, color: effect > 0 ? palette.incomeText : colors.text }} />
              <Text style={{ color: colors.muted, fontSize: 12 }}>{mine ? 'Your share' : 'Their share'}</Text>
            </View>
          </View>;
        })}
      </Card>
      {expense.note && <Text style={{ color: colors.muted, marginTop: 12 }}>{expense.note}</Text>}
      {linked && <View style={[cardSurface(colors), { flexDirection: 'row', gap: 8, alignItems: 'center', padding: 12, marginTop: 12 }]}>
        <Link size={16} color={palette.report} />
        <Text style={{ color: colors.muted, flex: 1, fontSize: 12 }}>Linked to your payment. Change its amount, date or category from Transactions and the split follows.</Text>
      </View>}
      {!linked && <PillButton label="Edit split" colors={colors} onPress={() => setEditing(true)} />}
      <PillButton label={linked ? 'Remove split' : 'Delete expense'} kind="quiet" colors={colors} onPress={remove} />
    </Sheet>
    {!linked ? <SplitSheet visible={editing} onClose={() => setEditing(false)} scope={scope} title={expense.transaction_id ? toTitleCase(expense.title) : expense.title} totalPaise={expense.total_paise} existing={expense} lockPayer={false} colors={colors}
      onSubmit={async (input) => {
        await updateSplitExpense(getServiceDb(), scope, expense.id, { ...input, title: expense.title, category: expense.category, expenseDate: expense.expense_date, totalPaise: expense.total_paise, note: expense.note });
        setEditing(false); onChanged(); onClose();
      }} /> : null}
  </>;
}

const ExpenseRows = memo(function ExpenseRows({ expenses, labels, categories, friendId, colors, onOpen }: {
  expenses: SplitExpense[]; labels: Map<string, string>; categories: CategoryView[]; friendId?: string; colors: Colors; onOpen: (e: SplitExpense) => void;
}) {
  if (!expenses.length) return <Text style={{ color: colors.muted, paddingVertical: 14 }}>No expenses yet.</Text>;
  return <Card colors={colors}>{expenses.map((expense, index) => <ExpenseRow key={expense.id} expense={expense} labels={labels}
    categories={categories} friendId={friendId} colors={colors} onOpen={onOpen} last={index === expenses.length - 1} />)}</Card>;
});

const ExpenseRow = memo(function ExpenseRow({ expense, labels, categories, friendId, colors, onOpen, last }: {
  expense: SplitExpense; labels: Map<string, string>; categories: CategoryView[]; friendId?: string; colors: Colors;
  onOpen: (e: SplitExpense) => void; last: boolean;
}) {
  const mine = expense.rows.find((row) => row.party === SELF)?.sharePaise ?? 0;
  const payers = expense.rows.filter((row) => row.paidPaise > 0).map((row) => toTitleCase(labels.get(row.party)) || 'Removed person');
  const effect = friendId ? friendExpenseEffect(expense.rows, friendId) : expense.total_paise;
  return <Pressable onPress={() => onOpen(expense)} accessibilityRole="button"
    style={{ flexDirection: 'row', alignItems: 'center', minHeight: 58, gap: 8, paddingVertical: 8, borderBottomWidth: last ? 0 : StyleSheet.hairlineWidth, borderBottomColor: colors.border }}>
    <CategoryArt name={expense.category} categories={categories} size={40} />
    <View style={{ flex: 1, minWidth: 0 }}>
      <Text numberOfLines={1} style={{ color: colors.text, fontWeight: '500', fontSize: 15 }}>{toTitleCase(expense.title)}</Text>
      <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 12 }}>{fmtDate(expense.expense_date)}{payers.length ? ' · ' + payers.join(' and ') + ' paid' : ''}</Text>
    </View>
    <View style={{ alignItems: 'flex-end' }}>
      <AmountText paise={effect} sign={friendId ? 'signed' : 'plain'} colors={colors} />
      <Text style={{ color: colors.muted, fontSize: 11 }}>{friendId ? 'of ' + formatPaise(expense.total_paise) : 'Your share ' + formatPaise(mine)}</Text>
    </View>
  </Pressable>;
});

// ------------------------------------------------------------------------------------------------------- friend sheet
function FriendSheet({ friendId, data, categories, expected, scope, colors, onClose, onChanged, onEdit, onSettle, onOpenExpense, onOpenExpected }: {
  friendId: string | null; data: SplitData; categories: CategoryView[]; expected: ExpectedPayment[]; scope: string | null; colors: Colors; onClose: () => void; onChanged: () => void;
  onEdit: (c: Contact) => void; onSettle: (t: SettleTarget) => void; onOpenExpense: (e: SplitExpense) => void; onOpenExpected: (e: ExpectedPayment) => void;
}) {
  const [expenses, setExpenses] = useState<SplitExpense[]>([]);
  const friend = data.overview.friends.find((f) => f.contact.id === friendId) ?? null;
  useEffect(() => {
    if (!friendId) return;
    let live = true;
    void listSplitExpenses(getServiceDb(), scope, { limit: 500 }).then((all) => { if (live) setExpenses(all.filter((e) => e.rows.some((r) => r.party === friendId)).slice(0, 12)); }).catch(() => undefined);
    return () => { live = false; };
  }, [friendId, scope, data]);
  if (!friend) return null;
  const detail = buildFriendDetail(friend.contact.id, data.allGroups, data.ledger);
  const pending = expected.filter((e) => e.status === 'pending' && e.person_key === friend.contact.name_key);
  const confirmDelete = () => Alert.alert('Delete friend?', `${toTitleCase(friend.label)} is removed from your friends. Past expenses keep their name.`, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: () => { void deleteContact(getServiceDb(), scope, friend.contact.id).then(() => { onChanged(); onClose(); }).catch((e) => Alert.alert('Cannot delete yet', messageOf(e, 'Could not delete.'))); } },
  ]);
  const name = toTitleCase(friend.label);
  const target = settleTarget(data, friend.contact.id, friend.balancePaise, { context: detail.scopes.length === 1 ? detail.scopes[0].groupName ?? undefined : undefined });
  const edit = <SheetEditButton label="Edit friend" onPress={() => onEdit(friend.contact)} />;
  return <Sheet visible onClose={onClose} title={name} handlesOnly headerAction={edit} colors={colors}>
    <SheetHero title={name} colors={colors} art={<PayeeAvatar name={name} size={60} dark={colors.canvas === palette.darkCanvas} />}
      chips={<BalanceText balancePaise={friend.balancePaise} colors={colors} settledLabel="All settled up" />} />
    <DetailsCard colors={colors} rows={[
      ...(friend.contact.phone ? [{ label: 'Phone', value: friend.contact.phone, icon: <Phone size={15} color={colors.muted} /> }] : []),
      ...(friend.contact.upi_id ? [{ label: 'UPI ID', value: friend.contact.upi_id, icon: <AtSign size={15} color={colors.muted} /> }] : []),
    ]} footer={<View style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Smartphone size={15} color={colors.muted} /><Text style={{ color: colors.muted, flex: 1, fontSize: 12 }}>Contact details stay on this device</Text>
    </View>} />
    <View style={{ flexDirection: 'row', gap: 8, marginTop: 12 }}>
      <PillButton grow kind="filled" label="Record payment" icon={<Banknote size={16} color={palette.onNavy} />} colors={colors} onPress={() => onSettle({ ...target, intent: 'payment' })} />
      <PillButton grow label="Remind" icon={<WhatsAppIcon size={16} color={palette.report} />} colors={colors} disabled={friend.balancePaise <= 0} onPress={() => onSettle({ ...target, intent: 'remind' })} />
    </View>
    {detail.scopes.length > 1 || (detail.scopes[0] && detail.scopes[0].groupId) ? <Reveal index={1}>
      <Section colors={colors}>Where it adds up</Section>
      <Card colors={colors}>{detail.scopes.map((s, i) => <View key={s.groupId ?? 'none'} style={{ flexDirection: 'row', alignItems: 'center', minHeight: 48, borderBottomWidth: i === detail.scopes.length - 1 ? 0 : 1, borderBottomColor: colors.border }}>
        <Text style={{ color: colors.text, flex: 1 }} numberOfLines={1}>{s.groupName ? toTitleCase(s.groupName) : 'Outside groups'}</Text>
        <BalanceText balancePaise={s.balancePaise} colors={colors} />
      </View>)}</Card>
    </Reveal> : null}

    {pending.length ? <Reveal index={2}>
      <Section colors={colors}>Expected payments</Section>
      <Card colors={colors}>{pending.map((e, i) => <Pressable key={e.id} onPress={() => { onClose(); onOpenExpected(e); }} accessibilityRole="button" accessibilityLabel={`Expected payment ${formatPaise(outstandingPaise(e))}`}
        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', minHeight: 52, borderBottomWidth: i === pending.length - 1 ? 0 : 1, borderBottomColor: colors.border, opacity: pressed ? 0.7 : 1 })}>
        <Text style={{ color: colors.text, flex: 1 }} numberOfLines={1}>{e.direction === 'receive' ? 'Will pay you' : 'You will pay'}{e.note ? ` · ${e.note}` : ''}</Text>
        <AmountText paise={e.direction === 'receive' ? outstandingPaise(e) : -outstandingPaise(e)} colors={colors} />
      </Pressable>)}</Card>
      <Text style={{ color: colors.muted, fontSize: 12, marginTop: 6 }}>Expected payments are tracked separately and do not change the split balance above.</Text>
    </Reveal> : null}

    <Reveal index={3}>
      <Section colors={colors}>Shared expenses</Section>
      <ExpenseRows expenses={expenses} labels={data.overview.labels} categories={categories} friendId={friend.contact.id} colors={colors} onOpen={onOpenExpense} />
    </Reveal>

    <PillButton kind="quiet" label="Delete friend" onPress={confirmDelete} colors={colors} />
  </Sheet>;
}

// ------------------------------------------------------------------------------------------------------- group create
function CreateGroupSheet({ visible, friends, scope, colors, onClose, onCreated }: { visible: boolean; friends: Contact[]; scope: string | null; colors: Colors; onClose: () => void; onCreated: () => void }) {
  const [name, setName] = useState(''); const [picked, setPicked] = useState<string[]>([]); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  const [extra, setExtra] = useState<Contact[]>([]);
  useEffect(() => { if (visible) { setName(''); setPicked([]); setError(''); setBusy(false); setExtra([]); } }, [visible]);
  const all = [...friends, ...extra.filter((c) => !friends.some((f) => f.id === c.id))];
  const toggle = (id: string) => { hapticLight(); setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id])); setError(''); };
  const save = async () => {
    setBusy(true); setError('');
    try {
      if (picked.length === 0) throw new SplitError('Add at least one friend to the group.');
      await createGroup(getServiceDb(), scope, { name, memberIds: picked });
      hapticSuccess(); onCreated(); onClose();
    } catch (e) { setError(messageOf(e, 'Could not create the group.')); } finally { setBusy(false); }
  };
  return <Sheet visible={visible} onClose={onClose} title="New group" colors={colors} footer={<>
    {error ? <Text style={{ color: palette.expenseText, marginBottom: 8 }} accessibilityLiveRegion="polite">{error}</Text> : null}
    <Button purple title="Create group" onPress={() => void save()} busy={busy} />
  </>}>
    <Labeled sentence label="Group name" colors={colors}><Input purple colors={colors} value={name} onChangeText={(t) => { setName(t); setError(''); }} placeholder="e.g. Goa trip" autoCapitalize="words" maxLength={80} accessibilityLabel="Group name" /></Labeled>
    <Section colors={colors}>Members</Section>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
      {all.map((c) => <Chip color={palette.purpleFill} key={c.id} label={toTitleCase(c.name)} active={picked.includes(c.id)} onPress={() => toggle(c.id)} colors={colors} />)}
    </View>
    <AddPerson colors={colors} onAdd={async (n, p) => { const c = await createContact(getServiceDb(), scope, { name: n, phone: p }); setExtra((x) => [...x, c]); setPicked((x) => [...x, c.id]); onCreated(); }} />
    <Text style={{ color: colors.muted, fontSize: 12, marginTop: 8 }}>You are always in the group. {SPLIT_LOCAL_NOTE}</Text>
  </Sheet>;
}

// -------------------------------------------------------------------------------------------------------- group sheet
function GroupSheet({ groupId, data, categories, scope, colors, onClose, onChanged, onSettle, onAddExpense, onOpenExpense }: {
  groupId: string | null; data: SplitData; categories: CategoryView[]; scope: string | null; colors: Colors; onClose: () => void; onChanged: () => void;
  onSettle: (t: SettleTarget) => void; onAddExpense: (g: SplitGroup) => void; onOpenExpense: (e: SplitExpense) => void;
}) {
  const [expenses, setExpenses] = useState<SplitExpense[]>([]);
  const [showAll, setShowAll] = useState(false);
  const [manage, setManage] = useState(false);
  const [showPlan, setShowPlan] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [newName, setNewName] = useState('');
  const group = data.allGroups.find((g) => g.id === groupId) ?? null;
  useEffect(() => { setShowAll(false); setManage(false); setShowPlan(false); setRenaming(false); }, [groupId]);
  useEffect(() => {
    if (!groupId) return;
    let live = true;
    void listSplitExpenses(getServiceDb(), scope, { groupId, limit: showAll ? 200 : 6 }).then((l) => { if (live) setExpenses(l); }).catch(() => undefined);
    return () => { live = false; };
  }, [groupId, scope, data, showAll]);
  const detail = useMemo(() => (group ? buildGroupDetail(group, data.overview.labels, data.ledger) : null), [group, data]);
  if (!group || !detail) return null;
  const archived = !!group.archived_at;
  const labels = data.overview.labels;
  const fail = (title: string) => (e: unknown) => Alert.alert(title, messageOf(e, 'Something went wrong.'));
  const nonMembers = data.overview.friends.filter((f) => !group.memberIds.includes(f.contact.id));

  const recordPlan = async (from: string, to: string, paise: number) => {
    try { await recordSettlement(getServiceDb(), scope, { from, to, amountPaise: paise, groupId: group.id }); hapticSuccess(); onChanged(); }
    catch (e) { fail('Could not record')(e); }
  };
  const confirmDelete = () => Alert.alert('Delete group?', `"${group.name}" and its expenses are removed. This only works once everyone is settled up.`, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: () => { void deleteGroup(getServiceDb(), scope, group.id).then(() => { onChanged(); onClose(); }).catch(fail('Cannot delete yet')); } },
  ]);
  const toggleArchive = () => {
    const run = archived ? unarchiveGroup(getServiceDb(), scope, group.id) : archiveGroup(getServiceDb(), scope, group.id);
    void run.then(() => { onChanged(); if (!archived) onClose(); }).catch(fail('Cannot archive yet'));
  };

  const rename = !archived && !renaming ? <SheetEditButton label="Rename group" onPress={() => { setNewName(group.name); setRenaming(true); }} /> : null;
  return <Sheet visible onClose={onClose} title={toTitleCase(group.name)} handlesOnly headerAction={rename} colors={colors} footer={archived ? undefined : <Button purple title="Add expense" onPress={() => onAddExpense(group)} />}>
    <SheetHero title={toTitleCase(group.name)} colors={colors} art={<IconTile size={56} color={palette.report}><Users size={24} color={palette.report} /></IconTile>}
      caption={(group.memberIds.length + 1) + (group.memberIds.length ? ' members' : ' member') + (archived ? ' · archived' : '')} />
    {renaming ? <View style={{ marginBottom: 12 }}>
      <Input purple colors={colors} value={newName} onChangeText={setNewName} autoCapitalize="words" maxLength={80} accessibilityLabel="Group name" />
      <View style={{ flexDirection: 'row', gap: 10, marginTop: 8 }}>
        <View style={{ flex: 1 }}><Button purple title="Cancel" kind="ghost" onPress={() => setRenaming(false)} /></View>
        <View style={{ flex: 1 }}><Button purple title="Save name" onPress={() => { void renameGroup(getServiceDb(), scope, group.id, newName).then(() => { setRenaming(false); onChanged(); }).catch(fail('Could not rename')); }} /></View>
      </View>
    </View> : null}
    <Reveal index={0}><BalanceCard netPaise={detail.netPaise} owedPaise={detail.owedToMePaise} owePaise={detail.iOwePaise} colors={colors} /></Reveal>

    <Reveal index={1}><Section colors={colors}>Members</Section>
    <Card colors={colors}>
      <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 52, borderBottomWidth: detail.members.length ? 1 : 0, borderBottomColor: colors.border }}>
        <PayeeAvatar name="You" size={32} dark={colors.canvas === palette.darkCanvas} /><Text style={{ color: colors.text, marginLeft: 10, fontWeight: '600' }}>You</Text>
      </View>
      {detail.members.map((m, i) => <View key={m.id} style={{ flexDirection: 'row', alignItems: 'center' }}>
        <View style={{ flex: 1 }}><Row label={toTitleCase(m.label)} caption={manage ? 'Remove from group' : undefined} balancePaise={m.balancePaise} colors={colors} last={i === detail.members.length - 1}
          onPress={manage || archived ? undefined : () => onSettle(settleTarget(data, m.id, m.balancePaise, { groupId: group.id, context: group.name }))} /></View>
        {manage ? <Pressable onPress={() => { void removeGroupMember(getServiceDb(), scope, group.id, m.id).then(onChanged).catch(fail('Cannot remove yet')); }} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Remove ${toTitleCase(m.label)}`} style={{ minHeight: 44, justifyContent: 'center' }}><Text style={{ color: palette.expenseText, fontWeight: '700', paddingLeft: 8 }}>Remove</Text></Pressable> : null}
      </View>)}
    </Card>
    {!archived ? <View style={{ marginTop: 10 }}><Button purple title={manage ? 'Done' : 'Manage members'} kind="ghost" onPress={() => setManage((v) => !v)} /></View> : null}</Reveal>
    {manage && !archived ? <View style={{ marginTop: 10 }}>
      {nonMembers.length ? <><Text style={{ color: colors.muted, fontSize: 12, marginBottom: 6 }}>Add a friend to this group</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>{nonMembers.map((f) => <Chip color={palette.purpleFill} key={f.contact.id} label={`+ ${toTitleCase(f.label)}`} active={false} colors={colors} onPress={() => { void addGroupMember(getServiceDb(), scope, group.id, f.contact.id).then(onChanged).catch(fail('Could not add')); }} />)}</View></> : null}
      <AddPerson colors={colors} onAdd={async (n, p) => { const c = await createContact(getServiceDb(), scope, { name: n, phone: p }); await addGroupMember(getServiceDb(), scope, group.id, c.id); onChanged(); }} />
    </View> : null}

    {detail.simplify.beforeCount > 0 ? <Reveal index={2}>
      <Section colors={colors}>Simplify debts</Section>
      <Card colors={colors} style={{ paddingVertical: 14 }}>
        <Text style={{ color: colors.text, fontWeight: '700', fontSize: 16 }} accessibilityLabel={`${detail.simplify.beforeCount} payments can become ${detail.simplify.afterCount}`}>
          {detail.simplify.beforeCount} {detail.simplify.beforeCount === 1 ? 'payment' : 'payments'}  →  {detail.simplify.afterCount}
        </Text>
        <Text style={{ color: colors.muted, marginTop: 4 }}>{detail.simplify.afterCount < detail.simplify.beforeCount ? `Everyone can settle with ${detail.simplify.afterCount} instead of ${detail.simplify.beforeCount}.` : 'Already as simple as it gets.'}</Text>
        {!archived ? <View style={{ marginTop: 10 }}><Button purple title={showPlan ? 'Hide payments' : 'Show the payments'} kind="ghost" onPress={() => setShowPlan((v) => !v)} /></View> : null}
        {showPlan ? detail.simplify.after.map((p, i) => <View key={`${p.from}-${p.to}-${i}`} style={{ flexDirection: 'row', alignItems: 'center', minHeight: 48, borderTopWidth: 1, borderTopColor: colors.border, marginTop: i === 0 ? 10 : 0 }}>
          <Text style={{ color: colors.text, flex: 1 }} numberOfLines={2}>{toTitleCase(labels.get(p.from)) || 'Removed person'} pays {toTitleCase(labels.get(p.to)) || 'Removed person'} <Text style={{ fontWeight: '700' }}>{formatPaise(p.paise)}</Text></Text>
          <Pressable onPress={() => void recordPlan(p.from, p.to, p.paise)} accessibilityRole="button" accessibilityLabel={`Record ${toTitleCase(labels.get(p.from))} pays ${toTitleCase(labels.get(p.to))} ${formatPaise(p.paise)}`} hitSlop={8}>
            <Text style={{ color: palette.report, fontWeight: '700', paddingLeft: 10 }}>Record</Text>
          </Pressable>
        </View>) : null}
      </Card>
    </Reveal> : null}

    <Reveal index={3}><Section colors={colors}>Recent expenses</Section>
    {expenses.length === 0 && !archived ? <Text style={{ color: colors.muted, fontSize: 13 }}>No expenses yet.</Text>
      : <ExpenseRows expenses={expenses} labels={labels} categories={categories} colors={colors} onOpen={onOpenExpense} />}
    {!showAll && expenses.length >= 6 ? <Pressable onPress={() => setShowAll(true)} accessibilityRole="button"><Text style={{ color: palette.report, fontWeight: '700', textAlign: 'center', paddingVertical: 12 }}>Show all expenses</Text></Pressable> : null}</Reveal>

    <View style={{ flexDirection: 'row', gap: 10, marginTop: 18 }}>
      <View style={{ flex: 1 }}><Button purple title={archived ? 'Unarchive' : 'Archive'} kind="ghost" onPress={toggleArchive} /></View>
      <View style={{ flex: 1 }}><Button purple title="Delete group" kind="danger" onPress={confirmDelete} /></View>
    </View>
    <Text style={{ color: colors.muted, fontSize: 12, marginTop: 10 }}>A group can be archived or deleted once everyone is settled up. {SPLIT_LOCAL_NOTE}</Text>
  </Sheet>;
}

// ----------------------------------------------------------------------------------------------------------- the tabs
export function SplitPeople({ tab, scope, colors, categories, refreshKey, onChanged, expected, onGoExpected, onOpenExpected, onAddSplit }: {
  tab: 'friends' | 'groups'; scope: string | null; colors: Colors; categories: CategoryView[]; refreshKey: number; onChanged: () => void;
  expected: ExpectedPayment[]; onGoExpected: () => void; onOpenExpected: (e: ExpectedPayment) => void;
  /** Opens the Add sheet with the split switched on (and a group chosen, when given). */
  onAddSplit: (group: SplitGroup | null) => void;
}) {
  const { data, reload } = useSplitData(scope, refreshKey);
  const [query, setQuery] = useState('');
  const [friendId, setFriendId] = useState<string | null>(null);
  const [groupId, setGroupId] = useState<string | null>(null);
  const [friendForm, setFriendForm] = useState<{ edit: Contact | null } | null>(null);
  const [newGroup, setNewGroup] = useState(false);
  const [settle, setSettle] = useState<SettleTarget | null>(null);
  const [expense, setExpense] = useState<SplitExpense | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const openFriend = useCallback((id: string) => setFriendId(id), []);
  const openGroup = useCallback((id: string) => setGroupId(id), []);
  const changed = useCallback(async () => { await reload(); onChanged(); }, [reload, onChanged]);

  const pendingExpected = useMemo(() => {
    let receive = 0; let pay = 0;
    for (const e of expected) if (e.status === 'pending') { if (e.direction === 'receive') receive += outstandingPaise(e); else pay += outstandingPaise(e); }
    return { receive, pay };
  }, [expected]);

  if (!data) return <View style={{ paddingVertical: 40 }}><Text style={{ color: colors.muted, textAlign: 'center' }}>Loading…</Text></View>;
  const o = data.overview;
  const q = query.trim().toLowerCase();
  const friends = q ? o.friends.filter((f) => toTitleCase(f.label).toLowerCase().includes(q)) : o.friends;
  const groupsTab = tab === 'groups';
  const net = groupsTab ? o.groupNetPaise : o.netPaise;
  const owed = groupsTab ? o.groupOwedToMePaise : o.owedToMePaise;
  const owe = groupsTab ? o.groupIOwePaise : o.iOwePaise;
  const settled = owed === 0 && owe === 0;
  const peopleCount = o.friends.filter((friend) => friend.balancePaise !== 0).length + o.removed.length;
  const headline = net > 0 ? "You're owed " + formatPaise(net) : net < 0 ? 'You owe ' + formatPaise(-net)
    : settled ? groupsTab ? 'All groups settled up' : "You're all settled up" : 'Net balance ' + formatPaise(0);
  return <View>
    <View style={[cardSurface(colors), { padding: 12, gap: 10, marginBottom: 10 }]}>
      <View style={{ flexDirection: 'row', gap: 9, alignItems: 'center' }}>
        <IconTile color={settled ? palette.incomeText : palette.report}>
          {settled ? <CircleCheck size={21} color={palette.incomeText} /> : <Banknote size={21} color={palette.report} />}
        </IconTile>
        <View style={{ flex: 1 }}>
          <Text style={{ color: net > 0 ? palette.incomeText : colors.text, fontSize: 17, fontWeight: '500' }}>{headline}</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            {settled || groupsTab ? <Smartphone size={12} color={colors.muted} /> : null}
            <Text style={{ flex: 1, color: colors.muted, fontSize: 12 }}>{settled || groupsTab ? 'Splits stay on this device for now' : peopleCount + (peopleCount === 1 ? ' person' : ' people')}</Text>
          </View>
        </View>
      </View>
      {groupsTab ? <PillButton kind="filled" colors={colors} label="+ New group" onPress={() => setNewGroup(true)} />
        : <View style={{ flexDirection: 'row', gap: 8 }}>
          <PillButton grow kind="filled" colors={colors} label="Split an expense" icon={<Receipt size={15} color={palette.onNavy} />} onPress={() => onAddSplit(null)} />
          <PillButton grow colors={colors} label="Add friend" icon={<UserPlus size={15} color={palette.report} />} onPress={() => setFriendForm({ edit: null })} />
        </View>}
    </View>
    {!groupsTab ? <>
      <Pressable accessibilityRole="button" onPress={onGoExpected} style={[cardSurface(colors), { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 58, padding: 9, marginBottom: 10 }]}>
        <IconTile size={38} color={palette.report}><CalendarClock size={17} color={palette.report} /></IconTile>
        <View style={{ flex: 1 }}>
          <Text style={{ color: colors.text, fontWeight: '500', fontSize: 14 }}>Expected payments</Text>
          <Text style={{ color: colors.muted, fontSize: 12 }}><AmountText paise={pendingExpected.receive} colors={colors} sign="plain" style={{ color: pendingExpected.receive > 0 ? palette.incomeText : colors.text }} /> to receive · {formatPaise(pendingExpected.pay)} to pay</Text>
        </View>
        <ChevronRight size={17} color={colors.muted} />
      </Pressable>
      <SearchField colors={colors} value={query} onChangeText={setQuery} placeholder="Search friends" pill purple />
      <Card colors={colors} style={{ marginTop: 10 }}>
        {friends.length ? friends.map((friend, index) => <Row key={friend.contact.id} label={friend.label}
          caption={friend.contact.phone ? 'Phone saved' : undefined} phone={!!friend.contact.phone} colors={colors}
          balancePaise={friend.balancePaise} last={index === friends.length - 1} rowId={friend.contact.id} onOpen={openFriend} />)
          : <Text style={{ color: colors.muted, paddingVertical: 16 }}>{q ? 'No friend matches that search.' : 'No friends yet.'}</Text>}
      </Card>
      {!!o.removed.length && <><Section colors={colors}>Removed friends with a balance</Section>
        <Card colors={colors}>{o.removed.map((row, index) => <Row key={row.id} label={row.label} caption="Removed friend" balancePaise={row.balancePaise} colors={colors} last={index === o.removed.length - 1}
          onPress={() => setSettle(settleTarget(data, row.id, row.balancePaise))} />)}</Card></>}
    </> : <>
      <Card colors={colors}>
        {o.groups.length ? o.groups.map((g, i) => <GroupListRow key={g.group.id} g={g} colors={colors} last={i === o.groups.length - 1} onOpen={openGroup} />)
          : <Text style={{ color: colors.muted, paddingVertical: 16 }}>No active groups.</Text>}
      </Card>
      {!!o.archivedGroups.length && <>
        <PillButton label={(showArchived ? 'Hide archived' : 'Show archived') + ' (' + o.archivedGroups.length + ')'} colors={colors} onPress={() => setShowArchived((v) => !v)} />
        {showArchived && <Card colors={colors}>{o.archivedGroups.map((g, i) => <GroupListRow key={g.group.id} g={g} colors={colors} last={i === o.archivedGroups.length - 1} onOpen={openGroup} />)}</Card>}
      </>}
    </>}

    <FriendForm visible={!!friendForm} edit={friendForm?.edit ?? null} scope={scope} colors={colors} onClose={() => setFriendForm(null)} onSaved={() => void changed()} />
    <CreateGroupSheet visible={newGroup} friends={o.friends.map((f) => f.contact)} scope={scope} colors={colors} onClose={() => setNewGroup(false)} onCreated={() => void changed()} />
    {friendId ? <FriendSheet friendId={friendId} data={data} categories={categories} expected={expected} scope={scope} colors={colors} onClose={() => setFriendId(null)} onChanged={() => void changed()}
      onEdit={(c) => { setFriendId(null); setFriendForm({ edit: c }); }} onSettle={setSettle} onOpenExpense={setExpense} onOpenExpected={onOpenExpected} /> : null}
    {groupId ? <GroupSheet groupId={groupId} data={data} categories={categories} scope={scope} colors={colors} onClose={() => setGroupId(null)} onChanged={() => void changed()} onSettle={setSettle}
      onAddExpense={(g) => { setGroupId(null); onAddSplit(g); }} onOpenExpense={setExpense} /> : null}
    <SettleSheet visible={!!settle} onClose={() => setSettle(null)} scope={scope} target={settle} colors={colors} onDone={() => void changed()} />
    <ExpenseSheet expense={expense} labels={o.labels} categories={categories} scope={scope} colors={colors} onClose={() => setExpense(null)} onChanged={() => void changed()} />
  </View>;
}

function GroupListRow({ g, colors, last, onOpen }: { g: GroupRow; colors: Colors; last: boolean; onOpen: (id: string) => void }) {
  return <Row group label={g.group.name} caption={`${g.memberCount} ${g.memberCount === 1 ? 'member' : 'members'}${g.group.archived_at ? ' · archived' : ''}`} balancePaise={g.netPaise} colors={colors} last={last} rowId={g.group.id} onOpen={onOpen} />;
}
