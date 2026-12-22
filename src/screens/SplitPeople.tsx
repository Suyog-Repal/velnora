import { Archive, Tag, Trash2, UserRound, AtSign, Banknote, CalendarClock, CalendarDays, CircleCheck, Link, Phone, Receipt, Share2, Smartphone, UserPlus, Users } from 'lucide-react-native';
import { CATEGORY_ICON_MAP, ChevronRight } from '../../icons';
import { PayeeAvatar } from '../components/PayeeAvatar';
import { WhatsAppIcon } from '../ui/WhatsAppIcon';
import { AmountText, cardSurface, DetailsCard, IconTile, PillButton, SectionLabel as Section, SheetEditButton, SheetHero, StatusChip } from '../ui/display';
import { balancesWithMe, expenseDebts, netBalances } from '../services/splitBalances';
import { friendExpenseEffect } from '../ui/splitDisplay';
import type { CategoryView } from '../services/categoryService';
import { categoryLabel, toTitleCase } from '../utils/format';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type Svg from 'react-native-svg';
import { Alert, Keyboard, Pressable, Share, StyleSheet, Text, View } from 'react-native';
import { Contact as DeviceContact, requestPermissionsAsync as requestDeviceContactsPermission } from 'expo-contacts';
import { palette, radius } from '../../theme';
import { Button, Chip, Input, Labeled, SearchField, Sheet, formatPaise, type Colors } from '../ui/common';
import { hapticLight, hapticSuccess } from '../ui/haptics';
import { ChangeText } from '../ui/motion';
import { validGroupDraft, validPersonName } from '../ui/formModel';
import { FormField, DeviceNote } from '../ui/formFields';
import { showToast } from '../ui/Toast';
import { Reveal } from './ProfileView';
import { AddPerson, PersonChip, SPLIT_LOCAL_NOTE, SplitSheet } from './SplitEditor';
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
import { deletePlannedGroupExpense, listPlannedGroupExpenses, markPlannedGroupExpensePaid, type PlannedGroupExpense } from '../services/plannedGroupExpense';
import { splitShareMessage } from '../services/splitShare';
import { computeShares, type ShareInput } from '../services/splitMath';
import { PlannedGroupSheet } from './PlannedGroupSheet';
import { SplitShareImage, shareSplitImage } from '../ui/SplitShareImage';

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

const Row = memo(function Row({ label, caption, balancePaise, colors, onPress, last, group, phone, rowId, onOpen, avatarSize = 42 }: {
  label: string; caption?: string; balancePaise: number; colors: Colors; onPress?: () => void; last?: boolean; group?: boolean; phone?: boolean; rowId?: string; avatarSize?: number; onOpen?: (id: string) => void;
}) {
  const name = toTitleCase(label);
  const activate = onOpen && rowId ? () => onOpen(rowId) : onPress;
  return <Pressable onPress={activate} disabled={!activate} accessibilityRole={activate ? 'button' : undefined}
    style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', minHeight: 56, paddingVertical: 7, gap: 8, borderBottomWidth: last ? 0 : StyleSheet.hairlineWidth, borderBottomColor: colors.border, opacity: pressed ? 0.7 : 1 })}>
    {group ? <IconTile color={palette.report}><Users size={19} color={palette.report} /></IconTile>
      : <PayeeAvatar name={name} size={avatarSize} dark={colors.canvas === palette.darkCanvas} />}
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
  const [pickingContact, setPickingContact] = useState(false);
  const [pickerError, setPickerError] = useState('');
  useEffect(() => { if (visible) { setName(edit?.name ?? ''); setPhone(edit?.phone ?? ''); setUpi(edit?.upi_id ?? ''); setError(''); setBusy(false); setPickingContact(false); setPickerError(''); } }, [visible, edit?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const chooseFromContacts = async () => {
    if (pickingContact) return;
    setPickingContact(true); setPickerError(''); Keyboard.dismiss();
    try {
      const permission = await requestDeviceContactsPermission();
      if (!permission.granted) { setPickerError('Contacts access was not allowed. You can still enter a friend manually.'); return; }
      const selected = await DeviceContact.presentPicker();
      if (!selected) return;
      const [selectedName, numbers] = await Promise.all([selected.getFullName(), selected.getPhones()]);
      if (!selectedName.trim()) { setPickerError('That contact has no name. Enter a name manually.'); return; }
      const mobile = numbers.find((number) => number.label?.toLowerCase() === 'mobile') ?? numbers[0];
      setName(selectedName.trim()); setPhone(mobile?.number ?? ''); setError('');
    } catch { setPickerError('Could not open contacts. You can still enter a friend manually.'); }
    finally { setPickingContact(false); }
  };
  const save = async () => {
    setBusy(true); setError('');
    try {
      const db = getServiceDb();
      if (edit) await updateContact(db, scope, edit.id, { name, phone, upiId: upi }); else await createContact(db, scope, { name, phone, upiId: upi });
      hapticSuccess(); onSaved(); onClose();
    } catch (e) { setError(messageOf(e, 'Could not save.')); } finally { setBusy(false); }
  };
  const errorField = /phone/i.test(error) ? 'phone' : /upi/i.test(error) ? 'upi' : 'name';
  const showError = (field: string) => error && errorField === field ?
    <Text style={{ color: palette.expenseText, fontSize: 12, marginTop: -8, marginBottom: 8 }} accessibilityLiveRegion="polite">{error}</Text> : null;
  const title = edit ? 'Edit friend' : 'Add friend';
  return <Sheet visible={visible} onClose={onClose} title={title} handlesOnly colors={colors}
    footer={<PillButton kind="filled" height={50} label={edit ? 'Save changes' : 'Add friend'} colors={colors} onPress={() => void save()} disabled={busy || pickingContact || !validPersonName(name)} />}>
    <SheetHero title={title} titleSize={20} colors={colors} art={name.trim() ?
      <PayeeAvatar name={toTitleCase(name)} size={60} dark={colors.canvas === palette.darkCanvas} /> :
      <IconTile color={colors.muted} size={60} circle><UserPlus size={25} color={colors.muted} /></IconTile>} />
    {!edit && <Pressable accessibilityRole="button" accessibilityLabel="Choose from contacts" accessibilityState={{ disabled: pickingContact }}
      disabled={pickingContact} onPress={() => void chooseFromContacts()}
      style={({ pressed }) => ({ minHeight: 48, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border,
        backgroundColor: colors.card, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 9,
        marginBottom: 14, opacity: pickingContact ? 0.5 : pressed ? 0.75 : 1 })}>
      <UserRound size={18} color={palette.report} />
      <Text style={{ color: palette.report, fontSize: 14, fontWeight: '600' }}>{pickingContact ? 'Opening contacts…' : 'Choose from contacts'}</Text>
    </Pressable>}
    {!!pickerError && <Text style={{ color: palette.expenseText, fontSize: 12, marginBottom: 10 }} accessibilityLiveRegion="polite">{pickerError}</Text>}
    <FormField label="Name" colors={colors} icon={<UserRound size={17} color={colors.muted} />} value={name} onChangeText={(text) => { setName(text); setError(''); }} placeholder="For example, Rohan" autoFocus={visible && !edit} autoCapitalize="words" maxLength={80} />
    {showError('name')}
    <FormField label="Phone · optional" colors={colors} icon={<Phone size={17} color={colors.muted} />} value={phone} onChangeText={(text) => { setPhone(text); setError(''); }} placeholder="+91 98765 43210" keyboardType="phone-pad" maxLength={20} />
    {showError('phone')}
    <FormField label="UPI ID · optional" colors={colors} icon={<AtSign size={17} color={colors.muted} />} value={upi} onChangeText={(text) => { setUpi(text); setError(''); }} placeholder="name@bank" autoCapitalize="none" autoCorrect={false} maxLength={80} />
    {showError('upi')}
    <DeviceNote colors={colors} icon={<Smartphone size={14} color={colors.muted} />}>Contact details stay on this device.</DeviceNote>
  </Sheet>;
}

// ------------------------------------------------------------------------------------------------------ expense detail
function ExpenseSheet({ expense, labels, groups, categories, scope, colors, onClose, onChanged }: { expense: SplitExpense | null; labels: Map<string, string>; groups: SplitGroup[]; categories: CategoryView[]; scope: string | null; colors: Colors; onClose: () => void; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  const shareRef = useRef<Svg | null>(null);
  useEffect(() => { setEditing(false); }, [expense?.id]);
  if (!expense) return null;
  const name = (id: string) => toTitleCase(labels.get(id)) || 'Removed person';
  const linked = !!expense.transaction_id;
  const payers = expense.rows.filter((r) => r.paidPaise > 0);
  const debts = balancesWithMe(expenseDebts(expense.rows));
  const shareText = splitShareMessage({
    title: toTitleCase(expense.title), totalPaise: expense.total_paise, date: fmtDate(expense.expense_date),
    groupName: groups.find((g) => g.id === expense.group_id)?.name,
    payerId: payers[0]?.party ?? SELF, payerIds: payers.map((p) => p.party), rows: expense.rows, nameOf: name, money: formatPaise,
  });
  const shareExpense = () => void shareSplitImage(shareRef.current).catch(() => Share.share({ message: shareText }).catch(() => Alert.alert('Could not share', 'Try again.')));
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
      <PillButton label="Share split" icon={<Share2 size={16} color={palette.report} />} colors={colors} onPress={shareExpense} />
      <SplitShareImage register={(node) => { shareRef.current = node; }} data={{
        title: toTitleCase(expense.title).slice(0, 27), total: formatPaise(expense.total_paise), date: fmtDate(expense.expense_date),
        category: categoryLabel(expense.category), group: groups.find((g) => g.id === expense.group_id)?.name,
        planned: false, payer: payers.map((p) => p.party === SELF ? 'you' : name(p.party)).join(' and '),
        rows: expense.rows.map((r) => ({ name: name(r.party).slice(0, 28), amount: formatPaise(r.sharePaise) })),
      }} />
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
  const payers = expense.rows.filter((row) => row.paidPaise > 0).map((row) => toTitleCase(labels.get(row.party)) || 'Removed person');
  const effect = friendId ? friendExpenseEffect(expense.rows, friendId) : netBalances([{ id: expense.id, groupId: expense.group_id, rows: expense.rows }], []).get(SELF) ?? 0;
  return <Pressable onPress={() => onOpen(expense)} accessibilityRole="button"
    style={{ flexDirection: 'row', alignItems: 'center', minHeight: 58, gap: 8, paddingVertical: 8, borderBottomWidth: last ? 0 : StyleSheet.hairlineWidth, borderBottomColor: colors.border }}>
    <CategoryArt name={expense.category} categories={categories} size={40} />
    <View style={{ flex: 1, minWidth: 0 }}>
      <Text numberOfLines={1} style={{ color: colors.text, fontWeight: '500', fontSize: 15 }}>{toTitleCase(expense.title)}</Text>
      <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 12 }}>{fmtDate(expense.expense_date)}{payers.length ? ' · ' + payers.join(' and ') + ' paid' : ''}</Text>
    </View>
    <View style={{ alignItems: 'flex-end' }}>
      <AmountText paise={effect} colors={colors} />
      <Text style={{ color: colors.muted, fontSize: 11 }}>of {formatPaise(expense.total_paise)}</Text>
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
  const [search, setSearch] = useState('');
  const [extra, setExtra] = useState<Contact[]>([]);
  useEffect(() => { if (visible) { setName(''); setPicked([]); setError(''); setBusy(false); setExtra([]); setSearch(''); } }, [visible]);
  const all = [...friends, ...extra.filter((c) => !friends.some((f) => f.id === c.id))];
  const toggle = (id: string) => { setPicked((p) => (p.includes(id) ? p.filter((x) => x !== id) : [...p, id])); setError(''); };
  const save = async () => {
    setBusy(true); setError('');
    try {
      if (picked.length === 0) throw new SplitError('Add at least one friend to the group.');
      await createGroup(getServiceDb(), scope, { name, memberIds: picked });
      hapticSuccess(); onCreated(); onClose();
    } catch (e) { setError(messageOf(e, 'Could not create the group.')); } finally { setBusy(false); }
  };
  return <Sheet visible={visible} onClose={onClose} title="New group" handlesOnly colors={colors}
    footer={<PillButton kind="filled" height={50} label="Create group" colors={colors} onPress={() => void save()} disabled={busy || !validGroupDraft(name, picked.length)} />}>
    <Text style={{ color: colors.text, fontSize: 20, fontWeight: '500' }}>New group</Text>
    <View style={{ alignSelf: 'center', marginVertical: 14 }}><IconTile color={palette.report} size={56}><Users size={24} color={palette.report} /></IconTile></View>
    <FormField label="Group name" colors={colors} icon={<Tag size={17} color={colors.muted} />} value={name} onChangeText={(text) => { setName(text); setError(''); }} placeholder="For example, Goa trip" autoFocus={visible} autoCapitalize="words" maxLength={80} />
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
      <Section colors={colors}>Members</Section><Text style={{ color: colors.muted, fontSize: 12 }}>{picked.length ? (picked.length + 1) + ' selected' : 'Just you'}</Text>
    </View>
    {all.length > 6 && <FormField label="Find a friend" colors={colors} value={search} onChangeText={setSearch} placeholder="Search friends" />}
    <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
      <PersonChip label="You" active locked onPress={() => undefined} colors={colors} />
      {all.filter((contact) => toTitleCase(contact.name).toLowerCase().includes(search.trim().toLowerCase())).map((contact) =>
        <PersonChip key={contact.id} label={toTitleCase(contact.name)} active={picked.includes(contact.id)} onPress={() => toggle(contact.id)} colors={colors} />)}
      <AddPerson colors={colors} onAdd={async (n, phone) => { const contact = await createContact(getServiceDb(), scope, { name: n, phone }); setExtra((list) => [...list, contact]); setPicked((list) => [...list, contact.id]); setSearch(''); onCreated(); }} />
    </View>
    {!!error && <Text style={{ color: palette.expenseText, fontSize: 12 }} accessibilityLiveRegion="polite">{error}</Text>}
    <DeviceNote colors={colors} icon={<Smartphone size={14} color={colors.muted} />}>You're always in the group. Splits stay on this device for now.</DeviceNote>
  </Sheet>;
}

// -------------------------------------------------------------------------------------------------------- group sheet
function GroupSheet({ groupId, data, categories, scope, colors, onClose, onChanged, onSettle, onAddExpense, onPlanExpense, onOpenExpense }: {
  groupId: string | null; data: SplitData; categories: CategoryView[]; scope: string | null; colors: Colors; onClose: () => void; onChanged: () => void;
  onSettle: (t: SettleTarget) => void; onAddExpense: (g: SplitGroup) => void; onPlanExpense: (g: SplitGroup) => void; onOpenExpense: (e: SplitExpense) => void;
}) {
  const [expenses, setExpenses] = useState<SplitExpense[]>([]);
  const [plans, setPlans] = useState<PlannedGroupExpense[]>([]);
  const planShareRefs = useRef<Record<string, Svg | null>>({});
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
  useEffect(() => {
    if (!groupId) return;
    let live = true;
    void listPlannedGroupExpenses(getServiceDb(), scope, groupId).then((rows) => { if (live) setPlans(rows); }).catch(() => undefined);
    return () => { live = false; };
  }, [groupId, scope, data]);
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
  return <Sheet visible onClose={onClose} title={toTitleCase(group.name)} handlesOnly headerAction={rename} colors={colors} footer={archived ? undefined : <View style={{ flexDirection: 'row', gap: 8 }}>
    <PillButton grow label="Plan payment" colors={colors} icon={<CalendarClock size={16} color={palette.report} />} onPress={() => onPlanExpense(group)} />
    <PillButton grow kind="filled" label="Add paid expense" colors={colors} onPress={() => onAddExpense(group)} />
  </View>}>
    <SheetHero title={toTitleCase(group.name)} titleLines={2} colors={colors} art={<IconTile size={56} color={palette.report}><Users size={24} color={palette.report} /></IconTile>}
      caption={(group.memberIds.length + 1) + (group.memberIds.length ? ' members' : ' member') + (archived ? ' · archived' : '')} />
    {renaming ? <View style={{ marginBottom: 12 }}>
      <Input purple colors={colors} value={newName} onChangeText={setNewName} autoCapitalize="words" maxLength={80} accessibilityLabel="Group name" />
      <View style={{ flexDirection: 'row', gap: 10, marginTop: 8 }}>
        <View style={{ flex: 1 }}><Button purple title="Cancel" kind="ghost" onPress={() => setRenaming(false)} /></View>
        <View style={{ flex: 1 }}><Button purple title="Save name" onPress={() => { void renameGroup(getServiceDb(), scope, group.id, newName).then(() => { setRenaming(false); onChanged(); }).catch(fail('Could not rename')); }} /></View>
      </View>
    </View> : null}
    <Card colors={colors} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 12 }}>
      <IconTile color={detail.settled ? palette.income : palette.report}><CircleCheck size={21} color={detail.settled ? palette.incomeText : palette.report} /></IconTile>
      <View style={{ flex: 1 }}><Text style={{ fontSize: 17, fontWeight: '500', color: detail.netPaise > 0 ? palette.incomeText : colors.text }}>
        {detail.settled ? "You're all settled up" : detail.netPaise === 0 ? 'Net balance is zero' : (detail.netPaise > 0 ? "You're owed " : 'You owe ') + formatPaise(Math.abs(detail.netPaise))}
      </Text>{!detail.settled && <Text style={{ fontSize: 12, color: colors.muted }}>Across {group.memberIds.length + 1} members</Text>}</View>
    </Card>

    <Reveal index={1}><View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
      <Section colors={colors}>Members · {group.memberIds.length + 1}</Section>
      {!archived && <PillButton label={manage ? 'Done' : 'Manage'} colors={colors} onPress={() => setManage((value) => !value)} icon={<Users size={15} color={palette.report} />} />}
    </View>
    <Card colors={colors}>
      <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 52, borderBottomWidth: detail.members.length ? 1 : 0, borderBottomColor: colors.border }}>
        <PayeeAvatar name="You" initials="YO" chip="selected" size={38} dark={colors.canvas === palette.darkCanvas} /><Text style={{ color: colors.text, marginLeft: 10, fontWeight: '600' }}>You</Text>
      </View>
      {detail.members.map((m, i) => <View key={m.id} style={{ flexDirection: 'row', alignItems: 'center' }}>
        <View style={{ flex: 1 }}><Row label={toTitleCase(m.label)} avatarSize={38} caption={manage ? 'Remove from group' : undefined} balancePaise={m.balancePaise} colors={colors} last={i === detail.members.length - 1}
          onPress={manage || archived ? undefined : () => onSettle(settleTarget(data, m.id, m.balancePaise, { groupId: group.id, context: group.name }))} /></View>
        {manage ? <Pressable onPress={() => { void removeGroupMember(getServiceDb(), scope, group.id, m.id).then(onChanged).catch(fail('Cannot remove yet')); }} hitSlop={8} accessibilityRole="button" accessibilityLabel={`Remove ${toTitleCase(m.label)}`} style={{ minHeight: 44, justifyContent: 'center' }}><Text style={{ color: palette.expenseText, fontWeight: '700', paddingLeft: 8 }}>Remove</Text></Pressable> : null}
      </View>)}
    </Card>
    </Reveal>
    {manage && !archived ? <View style={{ marginTop: 10 }}>
      {nonMembers.length ? <><Text style={{ color: colors.muted, fontSize: 12, marginBottom: 6 }}>Add a friend to this group</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>{nonMembers.map((f) => <Chip color={palette.purpleFill} key={f.contact.id} label={`+ ${toTitleCase(f.label)}`} active={false} colors={colors} onPress={() => { void addGroupMember(getServiceDb(), scope, group.id, f.contact.id).then(onChanged).catch(fail('Could not add')); }} />)}</View></> : null}
      <AddPerson colors={colors} onAdd={async (n, p) => { const c = await createContact(getServiceDb(), scope, { name: n, phone: p }); await addGroupMember(getServiceDb(), scope, group.id, c.id); onChanged(); }} />
    </View> : null}

    {!!plans.length && <Reveal index={2}>
      <Section colors={colors}>Planned payments</Section>
      <Card colors={colors}>{plans.map((plan, i) => {
        const participants = JSON.parse(plan.participants_json) as ShareInput[];
        const rows = computeShares(plan.mode, plan.total_paise, participants);
        const shareText = splitShareMessage({
          title: toTitleCase(plan.title), totalPaise: plan.total_paise, date: fmtDate(plan.due_date),
          groupName: group.name, planned: true, payerId: plan.payer_id, rows,
          nameOf: (id) => toTitleCase(labels.get(id)) || 'Removed person', money: formatPaise,
        });
        const share = () => void shareSplitImage(planShareRefs.current[plan.id] ?? null).catch(() => Share.share({ message: shareText }).catch(fail('Could not share')));
        const paid = () => Alert.alert('Mark payment as paid?', `Confirm ${formatPaise(plan.total_paise)} was paid for ${plan.title}. This will add the expense and update balances.`, [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Mark paid', onPress: () => { void markPlannedGroupExpensePaid(getServiceDb(), scope, plan.id).then(() => { hapticSuccess(); onChanged(); }).catch(fail('Could not mark paid')); } },
        ]);
        const remove = () => Alert.alert('Remove planned payment?', plan.title, [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Remove', style: 'destructive', onPress: () => { void deletePlannedGroupExpense(getServiceDb(), scope, plan.id).then(onChanged).catch(fail('Could not remove')); } },
        ]);
        return <View key={plan.id} style={{ paddingVertical: 12, borderBottomWidth: i === plans.length - 1 ? 0 : StyleSheet.hairlineWidth, borderBottomColor: colors.border }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
            <IconTile color={palette.report} size={38}><CalendarClock size={18} color={palette.report} /></IconTile>
            <View style={{ flex: 1 }}><Text style={{ color: colors.text, fontWeight: '600' }}>{toTitleCase(plan.title)}</Text>
              <Text style={{ color: colors.muted, fontSize: 12 }}>Planned for {fmtDate(plan.due_date)} · {plan.payer_id === SELF ? 'You' : toTitleCase(labels.get(plan.payer_id))} will pay</Text></View>
            <Text style={{ color: colors.text, fontWeight: '700' }}>{formatPaise(plan.total_paise)}</Text>
          </View>
          <View style={{ marginTop: 10, paddingTop: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }}>
            {rows.map((row) => <View key={row.party} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 3 }}>
              <Text style={{ color: colors.muted, fontSize: 12 }}>{row.party === SELF ? 'You' : toTitleCase(labels.get(row.party)) || 'Removed person'}</Text>
              <Text style={{ color: colors.text, fontSize: 12, fontWeight: '600' }}>{formatPaise(row.sharePaise)}</Text>
            </View>)}
          </View>
          <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
            <PillButton grow kind="filled" label="Mark paid" colors={colors} onPress={paid} />
            <PillButton grow label="Share" icon={<Share2 size={15} color={palette.report} />} colors={colors} onPress={share} />
            <PillButton label="Remove" kind="quiet" colors={colors} onPress={remove} />
          </View>
          <SplitShareImage register={(node) => { planShareRefs.current[plan.id] = node; }} data={{
            title: toTitleCase(plan.title).slice(0, 27), total: formatPaise(plan.total_paise), date: fmtDate(plan.due_date),
            category: categoryLabel(plan.category), group: group.name, planned: true,
            payer: plan.payer_id === SELF ? 'you' : toTitleCase(labels.get(plan.payer_id)) || 'Removed person',
            rows: rows.map((r) => ({ name: (r.party === SELF ? 'You' : toTitleCase(labels.get(r.party)) || 'Removed person').slice(0, 28), amount: formatPaise(r.sharePaise) })),
          }} />
        </View>;
      })}</Card>
      <Text style={{ color: colors.muted, fontSize: 12, marginTop: 6 }}>Planned payments do not affect balances until marked paid.</Text>
    </Reveal>}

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

    <Reveal index={3}><View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
      <Section colors={colors}>Recent expenses</Section>
      {!showAll && expenses.length > 5 && <PillButton label="See all" colors={colors} onPress={() => setShowAll(true)} />}
    </View>
    {expenses.length === 0 ? <Card colors={colors} style={{ paddingVertical: 14, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <Receipt size={21} color={colors.muted} /><View><Text style={{ color: colors.text, fontSize: 14, fontWeight: '500' }}>No expenses yet</Text>
      {!archived && <Text style={{ color: colors.muted, fontSize: 12 }}>Add the first one below</Text>}</View>
    </Card> : <ExpenseRows expenses={showAll ? expenses : expenses.slice(0, 5)} labels={labels} categories={categories} colors={colors} onOpen={onOpenExpense} />}</Reveal>
    <View style={{ flexDirection: 'row', justifyContent: 'center', flexWrap: 'wrap', gap: 12, marginTop: 12 }}>
      <Pressable disabled={!archived && !detail.settled} accessibilityRole="button" accessibilityState={{ disabled: !archived && !detail.settled }} onPress={toggleArchive} style={{ minHeight: 44, flexDirection: 'row', gap: 6, alignItems: 'center', opacity: archived || detail.settled ? 1 : 0.4 }}>
        <Archive size={15} color={palette.report} /><Text style={{ color: palette.report, fontSize: 13, fontWeight: '500' }}>{archived ? 'Unarchive group' : 'Archive group'}</Text>
      </Pressable>
      <Pressable disabled={!detail.settled} accessibilityRole="button" accessibilityState={{ disabled: !detail.settled }} onPress={confirmDelete} style={{ minHeight: 44, flexDirection: 'row', gap: 6, alignItems: 'center', opacity: detail.settled ? 1 : 0.4 }}>
        <Trash2 size={15} color={palette.expenseText} /><Text style={{ color: palette.expenseText, fontSize: 13, fontWeight: '500' }}>Delete group</Text>
      </Pressable>
    </View>
    <Text style={{ color: detail.settled ? colors.muted : colors.text, fontSize: 12, textAlign: 'center' }}>A group can be archived or deleted once everyone is settled up.</Text>
    <DeviceNote colors={colors} icon={<Smartphone size={14} color={colors.muted} />}>Splits stay on this device for now.</DeviceNote>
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
  const [planGroup, setPlanGroup] = useState<SplitGroup | null>(null);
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
      onAddExpense={(g) => { setGroupId(null); onAddSplit(g); }} onPlanExpense={(g) => { setGroupId(null); setPlanGroup(g); }} onOpenExpense={setExpense} /> : null}
    <PlannedGroupSheet group={planGroup} scope={scope} categories={categories} colors={colors} onClose={() => { setGroupId(planGroup?.id ?? null); setPlanGroup(null); }} onSaved={() => void changed()} />
    <SettleSheet visible={!!settle} onClose={() => setSettle(null)} scope={scope} target={settle} colors={colors} onDone={() => void changed()} />
    <ExpenseSheet expense={expense} labels={o.labels} groups={data.allGroups} categories={categories} scope={scope} colors={colors} onClose={() => setExpense(null)} onChanged={() => void changed()} />
  </View>;
}

function GroupListRow({ g, colors, last, onOpen }: { g: GroupRow; colors: Colors; last: boolean; onOpen: (id: string) => void }) {
  return <Row group label={g.group.name} caption={`${g.memberCount} ${g.memberCount === 1 ? 'member' : 'members'}${g.group.archived_at ? ' · archived' : ''}`} balancePaise={g.netPaise} colors={colors} last={last} rowId={g.group.id} onOpen={onOpen} />;
}
