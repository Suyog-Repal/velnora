import { PaymentAppLogo, hasPaymentAppLogo } from '../ui/PaymentAppLogo';
import { CreditCard, ArrowUpRight, RotateCcw, Undo2, Banknote, Landmark, Smartphone, Ellipsis, UserRound, MessageSquare, Info, MapPinOff, MapPin, Plus, ChevronDown, Trash2 } from 'lucide-react-native';
import { loadClassifications, reservedCategories, type Classification } from '../ui/transactionPresentation';
import { BankLogo } from '../ui/BankLogo';
import { BadgeCheck, CalendarClock, CloudCheck, CloudOff, NotebookPen, Tag, ArrowLeftRight } from 'lucide-react-native';
import { AmountText, DetailsCard, IconTile, PillButton, SheetEditButton, SheetHero, StatusChip } from '../ui/display';
import { sourceTag, timeOfDay } from '../components/transactionRowModel';
import { categoryLabel, toTitleCase } from '../utils/format';
import { useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { palette, radius, tint } from '../../theme';
import { CATEGORY_ICON_MAP } from '../../icons';
import { Button, Sheet, currencySymbol, formatPaise, type Colors } from '../ui/common';
import { LocationPicker } from './LocationPicker';
import { DateField } from '../ui/CalendarDatePicker';
import { TimeField } from '../ui/TimePicker';
import { notices, showToast } from '../ui/Toast';
import { buildMerchantPhone, type LocationInput } from '../services/transactionDetails';
import { formFromTransaction, planEdit, type EditFormState } from '../services/transactionEdit';
import { deleteTransaction, getServiceDb, getShownTransaction, hasSplit, rememberTransactionName, syncPendingTransactions, updateLedgerFields, updateTransactionDetailsDetailed } from '../services/transactionService';
import { SELF } from '../services/splitMath';
import { SplitReentryRequired, contactLabels, createSplitExpense, deleteSplitExpense, getSplitForTransaction, listContacts, updateSplitExpense, type SplitExpense, type SplitExpenseInput } from '../services/splitService';
import { SplitSheet } from './SplitEditor';
import { LedgerClassifyCard } from './LedgerClassifyCard';
import { AccountPicker } from '../ui/AccountPicker';
import { RecordCategoryPicker } from '../ui/RecordCategoryPicker';
import { linkedTransactionIds } from '../investments/txnService';
import { rememberCategory } from '../services/merchantAliasService';
import { samePayee } from '../services/payeeIdentity';
import { isGenericMerchant } from '../services/duplicateMatcher';
import { PayeeSuggestions, RenameChoice, useKnownPayees } from '../components/PayeeNameTools';
import { removeReceipt } from '../services/receiptService';
import { downloadReceipt, expoReceiptFs } from '../services/receiptFiles';
import { commitAttachmentChanges, ensureLocalFile, getAttachments, refreshRemoteAttachments, removeAttachmentsForTransaction, toDraft, type DraftAttachment } from '../services/attachmentService';
import { expoAttachmentApi, expoAttachmentFs } from '../services/attachmentFiles';
import { AttachmentSection, EMPTY_DRAFT, draftChanges, draftIsDirty, type AttachmentDraft } from '../components/AttachmentSection';
import { API_URL } from '../../auth';
import type { CategoryView } from '../services/categoryService';
import { KIND_LABELS, VERIFICATION_LABELS, sourceLabel } from '../services/ledgerRules';
import type { Direction, Session, TransactionEntity, TransactionKind } from '../db/types';

const PAYMENT_METHODS = ['UPI', 'Card', 'Cash', 'Net banking', 'Other'];
const DIAL_CODES = ['+91', '+1', '+44', '+971', '+65', '+61'];

export type TransactionSheetMode = 'view' | 'edit';

/**
 * An existing transaction. Opens as read-only Transaction Details; the pencil switches the SAME sheet to the edit form.
 * Saving updates the same transaction id and returns to Details; cancelling (Cancel, close, Android back) discards the
 * unsaved changes and returns to Details. New transactions never come here (they use the Add form).
 */
export function TransactionSheet({ tx, initialMode = 'view', session, categories, colors, onClose, onChanged, onRetry }: {
  tx: TransactionEntity | null; initialMode?: TransactionSheetMode; session: Session | null; categories: CategoryView[]; colors: Colors; onClose: () => void; onChanged: () => void; onRetry: (tx: TransactionEntity) => Promise<void>;
}) {
  const [classification, setClassification] = useState<Classification | undefined>(tx?.presentation_kind);
  const [current, setCurrent] = useState<TransactionEntity | null>(tx);
  const [mode, setMode] = useState<TransactionSheetMode>(initialMode);
  const [merchant, setMerchant] = useState('');
  /** A new name is for this transaction only until the person chooses to remember it. */
  const [rememberNew, setRememberNew] = useState(false);
  const [focusName, setFocusName] = useState(false);
  const knownPayees = useKnownPayees(mode === 'edit', tx?.user_id ?? null);
  const [amount, setAmount] = useState('');
  const [date, setDate] = useState('');
  const [time, setTime] = useState('');
  const [category, setCategory] = useState('');
  const [direction, setDirection] = useState<Direction>('expense');
  const [payment, setPayment] = useState<string | null>(null);
  const [dial, setDial] = useState('+91');
  const [dialOpen, setDialOpen] = useState(false);
  const [phone, setPhone] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [showMap, setShowMap] = useState(false);
  /** The stored attachments as last loaded; the draft is reset to this on cancel. */
  const [savedItems, setSavedItems] = useState<DraftAttachment[]>([]);
  const [attachDraft, setAttachDraft] = useState<AttachmentDraft>(EMPTY_DRAFT);
  const [attachLoading, setAttachLoading] = useState(false);
  const [kind, setKind] = useState<TransactionKind>('payment');
  /** Recorded as an investment: never split (one payment counted one way). */
  const [investLinked, setInvestLinked] = useState(false);
  const [bank, setBank] = useState('');
  const [last4, setLast4] = useState('');
  const [note, setNote] = useState('');
  /** Location change made in this edit, applied only by "Save changes": undefined = untouched, null = remove. */
  const [locDraft, setLocDraft] = useState<LocationInput | null | undefined>(undefined);
  const [markReviewed, setMarkReviewed] = useState(false);
  /** The split attached to this transaction (if any) and the names to show for it. */
  const [splitInfo, setSplitInfo] = useState<{ split: SplitExpense | null; names: Map<string, string> }>({ split: null, names: new Map() });
  const [splitMode, setSplitMode] = useState<null | 'create' | 'edit'>(null);
  /** Set when the amount of an Exact split changed: the person must enter the exact amounts again before anything is saved. */
  const [reentry, setReentry] = useState<SplitReentryRequired | null>(null);

  const loadSplit = async (txn: TransactionEntity) => {
    const db = getServiceDb();
    const split = await getSplitForTransaction(db, txn.user_id, txn.id).catch(() => null);
    const names = contactLabels(await listContacts(db, txn.user_id, { includeDeleted: true }).catch(() => []));
    names.set(SELF, 'You');
    setSplitInfo({ split, names });
  };

  /** Puts the saved values of `t` into the edit fields (prefill, and cancel): every unsaved change is dropped. */
  const fillForm = (t: TransactionEntity) => {
    const f = formFromTransaction(t, DIAL_CODES);
    setRememberNew(false); setMerchant(f.merchant); setAmount(f.amount); setDate(f.date); setTime(f.time);
    setDirection(f.direction); setCategory(f.category); setPayment(f.payment); setError('');
    setKind(f.kind); setBank(f.bank); setLast4(f.last4); setDial(f.dial); setPhone(f.phone);
    setNote(f.note); setLocDraft(undefined); setMarkReviewed(false);
  };

  const id = tx?.id;
  useEffect(() => {
    if (!tx) return;
    setCurrent(tx); setMode(initialMode); fillForm(tx);
    void loadAttachments(tx); void loadSplit(tx);
    void linkedTransactionIds(getServiceDb(), tx.user_id ?? null).then((ids) => setInvestLinked(ids.has(tx.id))).catch(() => setInvestLinked(false));
  }, [id]); // eslint-disable-line react-hooks/exhaustive-deps

  /**
   * Existing attachments: the ones on this device first (works offline), then anything added or removed on another device,
   * then cloud-only files are downloaded once into permanent storage. The old single receipt (earlier versions) is shown as
   * an attachment too, so nothing a person attached before disappears.
   */
  const loadAttachments = async (t: TransactionEntity) => {
    const db = getServiceDb();
    const api = expoAttachmentApi(API_URL);
    const legacy = (): DraftAttachment[] => (t.receipt_local_path || t.receipt_remote_id
      ? [{ key: `legacy-${t.id}`, source: 'legacy', type: 'photo', uri: t.receipt_local_path ?? null }] : []);
    const setUri = (key: string, uri: string) => {
      setSavedItems((list) => list.map((x) => (x.key === key ? { ...x, uri } : x)));
      setAttachDraft((d) => ({ ...d, items: d.items.map((x) => (x.key === key ? { ...x, uri } : x)) }));
    };
    const show = async () => {
      const saved = (await getAttachments(db, t.id)).map(toDraft);
      const items = [...legacy(), ...saved];
      setSavedItems(items);
      setAttachDraft((d) => (draftIsDirty(d) ? d : { items, removed: [] }));
      return saved;
    };
    setAttachDraft(EMPTY_DRAFT); setAttachLoading(true);
    try {
      let saved = await show();
      if (session && t.user_id === session.user.id) {
        if (await refreshRemoteAttachments(db, expoAttachmentFs, api, session, t.id).catch(() => false)) saved = await show();
        for (const item of saved.filter((x) => !x.uri && x.attachmentId)) {
          const path = await ensureLocalFile(db, expoAttachmentFs, api, session, item.attachmentId!).catch(() => null);
          if (path) setUri(item.key, path);
        }
        // Receipt added on another device by an earlier version: fetch it into private storage the first time.
        if (!t.receipt_local_path && t.receipt_remote_id) {
          void downloadReceipt(API_URL, session, t.id, t.receipt_remote_id).then((path) => {
            getServiceDb().runAsync('UPDATE transactions SET receipt_local_path = ? WHERE id = ?', path, t.id).catch(() => undefined); // device-private path, never synced
            setUri(`legacy-${t.id}`, path);
          }).catch(() => undefined);
        }
      }
    } finally {
      setAttachLoading(false);
    }
  };

  /** Re-reads the saved transaction (after a save or an immediately-applied change) so Details shows what is stored. */
  const refreshClassification = async (entry: TransactionEntity) => {
    const kinds = await loadClassifications(getServiceDb(), entry.user_id);
    setClassification(kinds.get(entry.id));
  };
  useEffect(() => {
    if (tx) void refreshClassification(tx).catch(() => undefined);
  }, [tx?.id]);

  const refresh = async (): Promise<TransactionEntity | null> => {
    if (!current) return null;
    const fresh = await getShownTransaction(current.id).catch(() => null);
    if (fresh) setCurrent(fresh);
    return fresh;
  };

  const typeCats = useMemo(() => categories.filter((c) => c.type === direction).sort((a, b) => Number(b.name.toLowerCase() === category.toLowerCase()) - Number(a.name.toLowerCase() === category.toLowerCase())), [categories, direction, category]);
  const phoneCheck = buildMerchantPhone(phone, dial);
  const t = current;
  if (!tx || !t) return null;

  const startEdit = (name = false) => { setFocusName(name); fillForm(t); setAttachDraft({ items: savedItems, removed: [] }); setMode('edit'); };
  /** Cancel: nothing unsaved is kept; back to Details. */
  const cancelEdit = () => { fillForm(t); setAttachDraft({ items: savedItems, removed: [] }); setShowMap(false); setMode('view'); };
  const backToDetails = async () => {
    const fresh = await refresh();
    if (fresh) { await loadAttachments(fresh); await loadSplit(fresh); }
    setMode('view');
  };

  // Switching type moves the amount between income and expense totals; keep the category valid for the new type.
  const chooseDirection = (d: Direction) => {
    setDirection(d); setError('');
    const valid = categories.filter((c) => c.type === d);
    if (!valid.some((c) => c.name.toLowerCase() === category.toLowerCase())) setCategory(valid[0]?.name ?? (d === 'income' ? 'Other Income' : 'Other Expenses'));
  };

  /** Returns null on success, otherwise the message to show. `override` is the re-entered Exact split (see SplitReentryRequired). */
  const save = async (override?: SplitExpenseInput): Promise<string | null> => {
    setError('');
    const cat = categories.find((c) => c.type === direction && c.name.toLowerCase() === category.toLowerCase()) ?? categories.find((c) => c.name.toLowerCase() === category.toLowerCase());
    const form: EditFormState = {
      direction, merchant, amount, date, time, category, categoryId: cat && !cat.isCustom ? null : cat?.id ?? null,
      payment, phone, dial, note, kind, bank, last4, location: locDraft, markReviewed,
    };
    // Only what changed is written; the stored timestamp keeps its exact instant unless the date or time was changed.
    const planned = planEdit(t, form);
    if (!planned.ok) { setError(planned.error); return planned.error; }
    const attachmentsDirty = draftIsDirty(attachDraft);
    const newName = planned.plan.details?.counterparty;
    const remembering = rememberNew && newName !== undefined && !samePayee(newName, t.counterparty);
    if (remembering) {
      // Remembered as an alias: the transaction itself keeps the bank's name.
      delete planned.plan.details!.counterparty;
      if (!Object.keys(planned.plan.details!).length) planned.plan.details = null;
    }
    if (!planned.changed && !attachmentsDirty) { setShowMap(false); setMode('view'); return null; } // nothing to save
    setBusy(true);
    try {
      // Same transaction id: an update, never a new record. Synced by the existing engine.
      if (planned.plan.details) {
        const r = await updateTransactionDetailsDetailed(t.id, planned.plan.details, session, override);
        if (r.splitPlan.kind === 'resplit') showToast(r.splitPlan.zeroShare.length ? 'Split updated. The amount is too small to give everyone a paisa.' : 'Split updated to the new amount.', 'info', 'split-updated');
        if (r.splitPlan.kind === 'remove') showToast('This is no longer an expense, so its split was removed.', 'info', 'split-removed');
      }
      if (planned.plan.ledger) await updateLedgerFields(t.id, planned.plan.ledger, session);
      if (remembering) {
        const shown = await rememberTransactionName(t.id, newName, session);
        showToast(`Saved as “${toTitleCase(shown)}”. Change it any time in Merchant names.`, 'success', 'alias-saved');
      }
      // Attachment changes apply to this same transaction id. Only removed items are removed.
      if (attachmentsDirty) {
        const res = await commitAttachmentChanges(getServiceDb(), expoAttachmentFs, session, t.id, draftChanges(attachDraft),
          { remove: () => removeReceipt(getServiceDb(), expoReceiptFs, session, t.id) });
        if (res.failed > 0) showToast(`${res.failed} attachment change${res.failed === 1 ? '' : 's'} could not be saved. Try again.`, 'warning', 'attach-failed');
        if (session) void syncPendingTransactions(session).catch(() => undefined);
      }
      setReentry(null);
      onChanged();
      notices.localSave('edit', !!session);
      const before = t;
      await backToDetails();
      const categoryChanged = category !== before.category && direction === before.direction;
      const bankName = before.source_name ?? before.counterparty;
      if (categoryChanged && !isGenericMerchant(bankName)) {
        Alert.alert('Remember this category?', `Future transactions from "${toTitleCase(before.counterparty)}" will use ${category}. Existing transactions are not changed.`,
          [{ text: 'Not now', style: 'cancel' },
            { text: 'Remember', onPress: () => { void rememberCategory(getServiceDb(), before.user_id, bankName, category).then(() => { if (session) void syncPendingTransactions(session); }).catch(() => undefined); } }]);
      }
      return null;
    } catch (e) {
      if (e instanceof SplitReentryRequired && !override) { setReentry(e); return null; } // nothing was changed; ask for the exact amounts first
      const message = e instanceof Error ? e.message : 'Could not save.';
      setError(message); return message;
    } finally { setBusy(false); }
  };

  const confirmDelete = async () => {
    const split = await hasSplit(t.id).catch(() => false);
    Alert.alert('Delete transaction?', `This removes it from your history and, when signed in, from your other devices.${split ? ' The split with friends is removed too; payments you recorded between you and your friends stay.' : ''}`, [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: () => { void deleteTransaction(t.id, session).then(async () => {
      await removeAttachmentsForTransaction(getServiceDb(), expoAttachmentFs, session, t.id).catch(() => undefined);
      onChanged(); onClose();
    }); } },
    ]);
  };

  const reserved = classification ? reservedCategories[classification] : null;
  const hasLoc = t.location_lat != null && t.location_lng != null;
  const statusLine = `${sourceLabel(t)} · ${VERIFICATION_LABELS[t.verification_status ?? 'verified']} · ${t.user_id ? (t.sync_status === 'synced' ? 'Synced' : 'Waiting to sync') : 'Stored on this device only'}`;
  const amountHeader = (d: Direction) => <>
    <AmountText paise={d === 'income' ? t.amount_paise : -t.amount_paise} colors={colors} style={{ fontSize: 30, marginBottom: 4 }} />
    <Text style={{ color: colors.muted, marginBottom: 16 }}>{statusLine}</Text>
  </>;

  // ---------------------------------------------------------------- Split (local only)
  const splitScope = t.user_id;
  const sp = splitInfo.split;
  const nameOf = (party: string) => toTitleCase(splitInfo.names.get(party)) || 'Removed person';
  const myShare = sp ? (sp.rows.find((r) => r.party === SELF)?.sharePaise ?? 0) : 0;
  const splitHeader = { title: t.counterparty, category: t.category, expenseDate: t.transaction_date, totalPaise: t.amount_paise };
  const removeSplit = () => Alert.alert('Remove split?', 'The split with friends is removed and this counts in full in your spending again. Payments you recorded stay.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Remove', style: 'destructive', onPress: () => { if (!sp) return; void deleteSplitExpense(getServiceDb(), splitScope, sp.id).then(async () => { setSplitMode(null); await loadSplit(t); onChanged(); }); } },
  ]);
  const canSplit = t.direction === 'expense' && (t.txn_kind ?? 'payment') !== 'transfer' && !investLinked;
  const splitCard = !sp ? null : <View style={{ marginTop: 14, borderRadius: 14, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, padding: 14 }}>
      <Text style={{ color: colors.text, fontWeight: '700' }}>Split with {sp.rows.filter((r) => r.party !== SELF).map((r) => nameOf(r.party)).join(', ') || 'friends'}</Text>
      <Text style={{ color: colors.muted, marginTop: 4 }}>Your share <Text style={{ color: palette.report, fontWeight: '700' }}>{formatPaise(myShare)}</Text> counts in your spending. The payment above stays at the full amount.</Text>
      <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
        <View style={{ flex: 1 }}><Button purple title="Edit split" kind="ghost" onPress={() => setSplitMode('edit')} /></View>
        <PillButton grow kind="quiet" label="Remove split" onPress={removeSplit} colors={colors} />
      </View>
  </View>;
  const splitSheets = <>
    <SplitSheet visible={splitMode !== null} onClose={() => setSplitMode(null)} scope={splitScope} title={toTitleCase(t.counterparty)} totalPaise={t.amount_paise} existing={splitMode === 'edit' ? sp : null} colors={colors}
      onRemove={removeSplit}
      onSubmit={async (input) => {
        const db = getServiceDb();
        if (splitMode === 'edit' && sp) await updateSplitExpense(db, splitScope, sp.id, { ...input, ...splitHeader });
        else await createSplitExpense(db, splitScope, { ...input, ...splitHeader, transactionId: t.id });
        setSplitMode(null); await loadSplit(t); onChanged();
        showToast('Split saved. Your share counts in your spending.', 'success', 'split-saved');
      }} />
    <SplitSheet visible={!!reentry} onClose={() => setReentry(null)} scope={splitScope} title={toTitleCase(merchant.trim() || t.counterparty)} totalPaise={reentry?.newTotalPaise ?? t.amount_paise} existing={reentry?.split ?? null} startFresh colors={colors}
      reentryNote="The amount changed. Enter each person's exact amount again."
      onSubmit={async (input) => {
        if (!reentry) return;
        const failure = await save({ ...input, title: merchant.trim() || t.counterparty, category, expenseDate: reentry.split.expense_date, totalPaise: reentry.newTotalPaise });
        if (failure) throw new Error(failure);
      }} />
  </>;

  // ---------------------------------------------------------------- Transaction Details (read-only)
  if (mode === 'view') {
    const when = new Date(t.transaction_date);
    const date = when.toLocaleDateString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
    const cat = categories.find((entry) => entry.name.toLowerCase() === t.category.toLowerCase());
    const iconName = reserved?.icon ?? (cat?.icon?.split(/[-_\s]+/).map((segment) => segment.charAt(0).toUpperCase() + segment.slice(1)).join('') ?? '');
    const Icon = iconName === 'CreditCard' ? CreditCard : CATEGORY_ICON_MAP[iconName] ?? CATEGORY_ICON_MAP.Tag;
    const tint = reserved?.color ?? cat?.color ?? palette.report;
    const title = toTitleCase(t.counterparty);
    const rows = [
      { label: 'Name from bank', value: t.source_name ? toTitleCase(t.source_name) : null, icon: <UserRound size={16} color={colors.muted} /> },
      { label: 'Type', value: reserved?.name ?? (t.direction === 'income' ? 'Income' : 'Expense'), icon: <ArrowLeftRight size={16} color={colors.muted} /> },
      { label: 'Category', value: reserved?.name ?? categoryLabel(t.category), icon: <Tag size={16} color={colors.muted} /> },
      { label: 'Date and time', value: date + ' · ' + timeOfDay(t.transaction_date), icon: <CalendarClock size={16} color={colors.muted} /> },
      { label: 'Note', value: t.description || '—', icon: <NotebookPen size={16} color={colors.muted} /> },
      { label: 'Payment method', value: t.payment_method },
      { label: 'UPI ID', value: t.payee_vpa },
      { label: 'Counts as', value: (t.txn_kind ?? 'payment') !== 'payment' ? KIND_LABELS[t.txn_kind!] : null },
      { label: 'Bank', icon: <BankLogo name={t.bank_name} size={24} colors={colors} />, value: t.bank_name ? t.bank_name + (t.account_last4 ? ' ··' + t.account_last4 : '') : t.account_last4 ? 'Account ··' + t.account_last4 : null },
      { label: 'Seen in', value: t.payment_app },
      { label: 'Merchant mobile', value: t.merchant_phone },
      { label: 'Location', value: hasLoc ? [t.location_name || 'Pinned location', t.location_address].filter(Boolean).join('\n') : null },
      { label: 'Reference', value: t.reference_id },
    ].filter((row) => !!row.value);
    const edit = <SheetEditButton label="Edit transaction" onPress={() => startEdit()} />;
    const chips = <>
      {reserved && <StatusChip label={reserved.chip} tone={classification === 'investment' ? 'accent' : 'neutral'} colors={colors} icon={<Icon size={14} color={tint} />} />}
      <StatusChip colors={colors} label={sourceTag(t).label} icon={t.payment_app && hasPaymentAppLogo(t.payment_app) ? <PaymentAppLogo appId={t.payment_app} size={14} colors={colors} /> : undefined} />
      {(t.verification_status ?? 'verified') === 'verified' && <StatusChip colors={colors} tone="success" label="Verified" icon={<BadgeCheck size={14} color={palette.incomeText} />} />}
      {!t.user_id ? <StatusChip colors={colors} label="On this device" /> : t.sync_status === 'synced'
        ? <StatusChip colors={colors} tone="success" label="Synced" icon={<CloudCheck size={14} color={palette.incomeText} />} />
        : t.sync_status === 'failed'
          ? <StatusChip colors={colors} tone="danger" label="Retry" icon={<CloudOff size={14} color={palette.expenseText} />} onPress={() => { void onRetry(t).then(() => refresh()).catch(() => undefined); }} />
          : <StatusChip colors={colors} tone="warning" label="Pending sync" icon={<CloudOff size={14} color={palette.amber} />} />}
    </>;
    return <><Sheet visible onClose={onClose} title={title} colors={colors} handlesOnly headerAction={edit}>
      <SheetHero colors={colors} title={title} titleSize={17} art={<IconTile size={56} color={tint}><Icon size={23} color={tint} /></IconTile>}
        amount={<AmountText paise={t.direction === 'income' ? t.amount_paise : -t.amount_paise} colors={colors} style={reserved ? { fontSize: 32, color: colors.text } : { fontSize: 32 }} />} chips={chips} />
      <View style={{ alignItems: 'center', marginBottom: 12 }}>
        <PillButton label="Change name" colors={colors} onPress={() => startEdit(true)} />
      </View>
      <DetailsCard rows={rows} colors={colors} />
      {splitCard}
      <LedgerClassifyCard tx={t} split={!!sp} session={session} colors={colors} onSplit={canSplit && !sp ? () => setSplitMode('create') : undefined} onChanged={() => { void refresh(); void refreshClassification(t).catch(() => undefined); onChanged(); void linkedTransactionIds(getServiceDb(), t.user_id ?? null).then((ids) => setInvestLinked(ids.has(t.id))).catch(() => undefined); }} />
      <AttachmentSection purple draft={attachDraft} onChange={(next) => { startEdit(); setAttachDraft(next); }} colors={colors} signedIn={!!session} loading={attachLoading} readOnly addFromDetails />
      <Text style={{ color: colors.muted, fontSize: 12, marginTop: 18 }}>Created {new Date(t.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}, {timeOfDay(t.created_at)}</Text>
    </Sheet>{splitSheets}</>;
  }

  // ---------------------------------------------------------------- Edit Transaction
  /** The location the edit form shows: the unsaved change if there is one, otherwise the saved location. */
  const editLoc: LocationInput | null = locDraft !== undefined ? locDraft
    : hasLoc ? { lat: t.location_lat!, lng: t.location_lng!, name: t.location_name, address: t.location_address } : null;
  const formColors: Colors = colors.canvas === palette.darkCanvas ? colors : { ...colors, canvas: palette.purpleFormCanvas, border: palette.purpleFormBorder };
  const label = (title: string) => <Text style={{ color: formColors.muted, fontSize: 13, fontWeight: '500', marginBottom: 8 }}>{title}</Text>;
  const choice = (text: string, active: boolean, icon: React.ReactNode, onPress: () => void) => <Pressable key={text} accessibilityRole="button" accessibilityLabel={text}
    accessibilityState={{ selected: active }} onPress={onPress} style={{ minHeight: 44, borderRadius: radius.pill, paddingHorizontal: 13,
      flexDirection: 'row', alignItems: 'center', gap: 7, borderWidth: StyleSheet.hairlineWidth, borderColor: active ? palette.purpleFill : formColors.border,
      backgroundColor: active ? palette.purpleFill : formColors.card }}>
    {icon}<Text style={{ color: active ? palette.onNavy : formColors.muted, fontSize: 13, fontWeight: active ? '600' : '400' }}>{text}</Text>
  </Pressable>;
  const kindIcons: Record<TransactionKind, typeof ArrowUpRight> = {
    payment: ArrowUpRight, refund: Undo2, reversal: RotateCcw, transfer: ArrowLeftRight, cash_withdrawal: Banknote,
  };
  const methodIcons: Record<string, typeof ArrowUpRight> = { UPI: Smartphone, Card: CreditCard, Cash: Banknote, 'Net banking': Landmark, Other: Ellipsis };
  const statusChips = <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginBottom: 18 }}>
    <StatusChip colors={formColors} label={sourceTag(t).label} icon={t.payment_app && hasPaymentAppLogo(t.payment_app)
      ? <PaymentAppLogo appId={t.payment_app} size={14} colors={formColors} /> : <MessageSquare size={14} color={formColors.muted} />} />
    {(t.verification_status ?? 'verified') === 'verified' && <StatusChip colors={formColors} tone="success" label="Verified" icon={<BadgeCheck size={14} color={palette.incomeText} />} />}
    {!t.user_id ? <StatusChip colors={formColors} label="On this device" /> : t.sync_status === 'synced'
      ? <StatusChip colors={formColors} tone="success" label="Synced" icon={<CloudCheck size={14} color={palette.incomeText} />} />
      : t.sync_status === 'failed' ? <StatusChip colors={formColors} tone="danger" label="Retry" icon={<CloudOff size={14} color={palette.expenseText} />} onPress={() => { void onRetry(t).then(() => refresh()).catch(() => undefined); }} />
        : <StatusChip colors={formColors} tone="warning" label="Pending sync" icon={<CloudOff size={14} color={palette.amber} />} />}
  </View>;
  const footer = <>
    {error ? <Text style={{ color: palette.expenseText, marginBottom: 8 }}>{error}</Text> : null}
    <View style={{ flexDirection: 'row', gap: 10 }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Cancel" disabled={busy} onPress={cancelEdit}
        style={{ flex: 1, minHeight: 50, borderRadius: radius.pill, backgroundColor: tint(palette.report, 0.14), alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: palette.report, fontSize: 15, fontWeight: '500' }}>Cancel</Text>
      </Pressable>
      <Pressable accessibilityRole="button" accessibilityLabel="Save changes" disabled={busy} onPress={() => void save()}
        style={{ flex: 2, minHeight: 50, borderRadius: radius.pill, backgroundColor: palette.purpleFill, alignItems: 'center', justifyContent: 'center', opacity: busy ? 0.5 : 1 }}>
        <Text style={{ color: palette.onNavy, fontSize: 15, fontWeight: '500' }}>{busy ? 'Please wait…' : 'Save changes'}</Text>
      </Pressable>
    </View>
  </>;
  return <><Sheet visible onClose={cancelEdit} title="Edit transaction" compactHeader colors={formColors} footer={footer} footerGap={24}>
    {statusChips}
    <View style={{ marginBottom: 18 }}>
      <View style={{ borderRadius: radius.pill, backgroundColor: tint(palette.report, 0.17), padding: 4, flexDirection: 'row' }}>
        {(['expense', 'income'] as Direction[]).map((value) => <Pressable key={value} accessibilityRole="radio" accessibilityState={{ checked: direction === value }}
          onPress={() => chooseDirection(value)} style={{ flex: 1, minHeight: 44, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: direction === value ? formColors.card : 'transparent' }}>
          <Text style={{ color: direction === value ? palette.report : formColors.muted, fontSize: 14, fontWeight: direction === value ? '600' : '400' }}>{value === 'expense' ? 'Expense' : 'Income'}</Text>
        </Pressable>)}
      </View>
      {direction !== t.direction && <Text style={{ color: formColors.muted, fontSize: 12, marginTop: 5 }}>Will be saved as {direction === 'income' ? 'income' : 'an expense'}.{sp && direction === 'income' ? ' Its split with friends will be removed.' : ''}</Text>}
    </View>
    <View style={{ alignItems: 'center', marginBottom: 18 }}>
      <Text style={{ color: formColors.muted, fontSize: 13 }}>Amount</Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center' }}>
        <Text style={{ color: formColors.text, fontSize: 36, fontWeight: '600' }}>{currencySymbol()}</Text>
        <TextInput value={amount} onChangeText={setAmount} keyboardType="decimal-pad" accessibilityLabel="Amount" selectionColor={palette.report}
          style={{ color: formColors.text, fontSize: 40, fontWeight: '600', minWidth: 90, maxWidth: '80%', textAlign: 'center', paddingHorizontal: 4, paddingVertical: 2 }} />
      </View>
      {sp && Math.round(Number(amount) * 100) !== t.amount_paise && <Text style={{ color: formColors.muted, fontSize: 12, textAlign: 'center' }}>
        {sp.mode === 'exact' ? 'Enter the exact split amounts again when you save.' : 'The split will follow the new amount.'}</Text>}
    </View>
    <View style={{ minHeight: 48, borderWidth: StyleSheet.hairlineWidth, borderColor: formColors.border, borderRadius: 16, backgroundColor: formColors.card, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 12, marginBottom: 10, gap: 10 }}>
      <UserRound size={18} color={palette.report} />
      <TextInput value={merchant} onChangeText={setMerchant} autoFocus={focusName} maxLength={80} accessibilityLabel="Merchant" placeholder="Merchant" placeholderTextColor={formColors.muted}
        style={{ flex: 1, minHeight: 46, color: formColors.text, fontSize: 15, paddingVertical: 0 }} />
    </View>
    {!!merchant.trim() && !samePayee(merchant, t.counterparty) && <RenameChoice tx={t} name={merchant.trim()} remember={rememberNew} onChange={setRememberNew} colors={formColors} />}
    {(focusName || merchant !== t.counterparty) && <PayeeSuggestions query={merchant === t.counterparty ? '' : merchant} known={knownPayees} exclude={t.counterparty} colors={formColors} onPick={setMerchant} />}
    <View style={{ flexDirection: 'row', gap: 10, marginBottom: 12 }}>
      <View style={{ flex: 1 }}><DateField purple relative value={date} colors={formColors} title="Transaction date" accessibilityLabel="Transaction date" onChange={(v) => { setDate(v); setError(''); }} /></View>
      <View style={{ flex: 1 }}><TimeField purple square value={time} colors={formColors} title="Transaction time" accessibilityLabel="Transaction time" onChange={setTime} /></View>
    </View>

    <View style={{ marginBottom: 14 }}><RecordCategoryPicker names={typeCats.map((c) => c.name)} categories={typeCats} value={category} onChange={setCategory} colors={formColors} /></View>
    {(t.verification_status === 'needs_review' || t.verification_status === 'detected') && !t.possible_duplicate_of ? <View style={{ marginBottom: 14 }}>
      <Button purple title={markReviewed ? 'Will be marked as reviewed' : 'Mark as reviewed'} kind="ghost" onPress={() => setMarkReviewed((v) => !v)} />
      {markReviewed ? <Text style={{ color: palette.report, fontSize: 12, marginTop: 4 }}>Applied with "Save changes". Tap again to undo.</Text> : null}
    </View> : null}
    <View style={{ marginBottom: 16 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 5, marginBottom: 8 }}>{label('Counts as')}<Info size={14} color={formColors.muted} /></View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8 }}>
        {(Object.keys(KIND_LABELS) as TransactionKind[]).map((k) => { const Icon = kindIcons[k]; const active = kind === k;
          return choice(KIND_LABELS[k], active, <Icon size={16} color={active ? palette.onNavy : formColors.muted} />, () => setKind(k)); })}
      </ScrollView>
      {(kind === 'transfer' || kind === 'refund' || kind === 'reversal') && <Text style={{ color: formColors.muted, fontSize: 12, marginTop: 6 }}>
        {kind === 'transfer' ? 'Left out of income and expenses.' : 'Money back: not counted as income.'}</Text>}
    </View>
    <View style={{ marginBottom: 16 }}>
      {label(direction === 'income' ? 'Received in' : 'Paid from')}
      <AccountPicker purple cashHelper scope={t.user_id ?? null} value={{ bank_name: bank.trim() || null, account_last4: last4.trim() || null }} noneLabel="Cash or other" colors={formColors}
        onChange={(v) => { setBank(v?.bank_name ?? ''); setLast4(v?.account_last4 ?? ''); }} />
      {(bank.trim() || last4.trim()) ? <Text style={{ color: formColors.muted, fontSize: 12, marginTop: 8 }}>The account’s estimated balance follows this payment.</Text> : null}
      {t.payment_app ? <Text style={{ color: formColors.muted, fontSize: 12, marginTop: 5 }}>Seen in {t.payment_app}. The app does not show which bank paid.</Text> : null}
    </View>
    <View style={{ marginBottom: 16 }}>
      {label('Payment method · optional')}
      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8 }}>
        {PAYMENT_METHODS.map((m) => { const Icon = methodIcons[m]; const active = payment === m;
          return choice(m, active, <Icon size={16} color={active ? palette.onNavy : formColors.muted} />, () => setPayment(active ? null : m)); })}
      </ScrollView>
    </View>

    <View style={{ marginBottom: 16 }}>
      {label('Merchant phone · optional')}
      <View style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, borderColor: formColors.border, backgroundColor: formColors.card }}>
        <Pressable accessibilityRole="button" accessibilityLabel="Choose country code" onPress={() => setDialOpen(!dialOpen)}
          style={{ minHeight: 46, paddingHorizontal: 11, flexDirection: 'row', alignItems: 'center', gap: 4 }}><Text style={{ color: formColors.text, fontSize: 14, fontWeight: '500' }}>{dial}</Text><ChevronDown size={13} color={formColors.muted} /></Pressable>
        <View style={{ height: 24, borderLeftWidth: StyleSheet.hairlineWidth, borderColor: formColors.border }} />
        <TextInput value={phone} onChangeText={setPhone} keyboardType="phone-pad" accessibilityLabel="Merchant mobile number" placeholder="Add merchant mobile number" placeholderTextColor={formColors.muted}
          style={{ flex: 1, minWidth: 0, minHeight: 46, color: formColors.text, fontSize: 15, paddingHorizontal: 12 }} />
      </View>
      {dialOpen && <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 5, paddingTop: 6 }}>
        {DIAL_CODES.map((code) => choice(code, code === dial, null, () => { setDial(code); setDialOpen(false); }))}
      </ScrollView>}
      {phone && !phoneCheck.ok && <Text accessibilityLiveRegion="polite" style={{ color: palette.expenseText, fontSize: 12, marginTop: 5 }}>{phoneCheck.error}</Text>}
      <Text style={{ color: formColors.muted, fontSize: 12, marginTop: 8 }}>Optional. Stored only with this transaction; never used to call or message anyone.</Text>
    </View>

    <View style={{ marginBottom: 16 }}>
      {label('Location · optional')}
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12, borderWidth: StyleSheet.hairlineWidth, borderColor: formColors.border, borderRadius: 16, backgroundColor: formColors.card, padding: 12 }}>
        <View style={{ width: 38, height: 38, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: formColors.canvas2 ?? formColors.canvas }}>
          {editLoc ? <MapPin size={19} color={formColors.muted} /> : <MapPinOff size={19} color={formColors.muted} />}
        </View>
        <View style={{ flex: 1 }}><Text style={{ color: formColors.text, fontSize: 14, fontWeight: '600' }}>{editLoc?.name || (editLoc ? 'Pinned location' : 'No location')}</Text>
          <Text style={{ color: formColors.muted, fontSize: 12 }}>{editLoc?.address || (editLoc ? 'Tap Edit to change this location.' : 'Velnora never assumes where a payment happened.')}</Text></View>
        <Pressable accessibilityRole="button" accessibilityLabel={editLoc ? 'Edit location' : 'Add location'} onPress={() => setShowMap(true)}
          style={{ minHeight: 44, borderRadius: radius.pill, paddingHorizontal: 12, backgroundColor: tint(palette.report, 0.14), flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <Plus size={16} color={palette.report} /><Text style={{ color: palette.report, fontSize: 13, fontWeight: '600' }}>{editLoc ? 'Edit' : 'Add'}</Text>
        </Pressable>
      </View>
      {editLoc && <Pressable accessibilityRole="button" onPress={() => setLocDraft(null)} style={{ alignSelf: 'flex-end', minHeight: 44, justifyContent: 'center' }}><Text style={{ color: palette.report, fontSize: 12 }}>Remove location</Text></Pressable>}
      {locDraft !== undefined && <Text style={{ color: formColors.muted, fontSize: 12 }}>Location change is saved with “Save changes”.</Text>}
    </View>

    <View style={{ marginBottom: 6 }}>
      {label('Note · optional')}
      <View style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 12, backgroundColor: formColors.card, borderColor: formColors.border, borderWidth: StyleSheet.hairlineWidth, borderRadius: 16 }}>
        <NotebookPen size={17} color={formColors.muted} />
        <TextInput value={note} onChangeText={setNote} placeholder="What was this for?" placeholderTextColor={formColors.muted} maxLength={500} accessibilityLabel="Note"
          style={{ flex: 1, minHeight: 46, color: formColors.text, fontSize: 15, paddingVertical: 0 }} />
      </View>
    </View>

    <View style={{ marginTop: -8, marginBottom: 14 }}>
      <AttachmentSection purple draft={attachDraft} onChange={setAttachDraft} colors={formColors} signedIn={!!session} loading={attachLoading} receipt={{
        session, categories, excludeId: t.id,
        current: { direction, merchant, amount, date, time, category },
        // Reviewed and confirmed in the receipt sheet; they become the form's values (still editable, saved only with "Save changes").
        onApply: (r) => {
          chooseDirection(r.direction); setMerchant(r.merchant); setAmount(r.amount); setDate(r.date); setTime(r.time);
          if (categories.some((c) => c.type === r.direction && c.name.toLowerCase() === r.category.toLowerCase())) setCategory(r.category);
          if (r.note) setNote(r.note); // a note typed in the review; an empty one never clears the existing note
        },
      }} />
      {draftIsDirty(attachDraft) ? <Text style={{ color: palette.report, fontSize: 12, marginTop: 6 }}>Attachment changes are saved with "Save changes".</Text> : null}
    </View>

    <Text style={{ color: formColors.muted, fontSize: 12, marginTop: 4, marginBottom: 10 }}>Created {new Date(t.created_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' })}, {timeOfDay(t.created_at)}{t.reference_id ? ` · Reference ${t.reference_id}` : ''}</Text>
    <Pressable accessibilityRole="button" accessibilityLabel="Delete transaction" onPress={confirmDelete} style={{ minHeight: 48, flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'center', marginBottom: 10 }}>
      <Trash2 size={17} color={palette.expenseText} />
      <Text style={{ color: palette.expenseText, fontSize: 14, fontWeight: '500' }}>Delete transaction</Text>
    </Pressable>

    <LocationPicker visible={showMap} colors={formColors} initial={editLoc}
      onCancel={() => setShowMap(false)} onConfirm={(loc) => { setShowMap(false); setLocDraft(loc); }} />
  </Sheet>{splitSheets}</>;
}
