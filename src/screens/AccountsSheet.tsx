import { ACCOUNT_BALANCE_EXPLANATION } from '../ui/profileDisplayModel';
import { Banknote, Info, Plus, RefreshCw } from 'lucide-react-native';
import { AmountText, PillButton, StatusChip, cardSurface } from '../ui/display';
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { ensureContrast, palette, radius, space } from '../../theme';
import { ChevronLeft, Search, X } from '../../icons';
import { Button, Chip, IconButton, Input, Labeled, Sheet, formatPaise, type Colors } from '../ui/common';
import { useAnimateNext } from '../ui/rows';
import { BankLogo } from '../ui/BankLogo';
import { getServiceDb } from '../services/transactionService';
import { accountLabel, confirmAccount, createAccount, deleteArchivedAccount, listAccounts, mergeAccounts, setAccountArchived, updateAccount, summarizeAccounts, type AccountView } from '../services/accountService';
import {
  SOURCE_LABELS, balanceHistory, balanceStatus, deleteManualBalance, getStaleHours, parseBalanceInput, recordBalance, relativeAge,
  balanceFreshness, cashBalance, setCashBalance, type CashBalanceView, type BalanceSnapshot, type FreshnessState,
} from '../services/accountBalanceService';
import { PICKABLE_BANKS, bankIdentity, type BankKey } from '../services/bankRegistry';

type Mode = { kind: 'list' } | { kind: 'add' } | { kind: 'edit'; id: string } | { kind: 'balance'; id: string } | { kind: 'cash-balance' };

/**
 * Accounts and balances (Profile > Accounts). Accounts come from bank messages or are added here; balances are only what
 * the person types or a bank SMS clearly states, never worked out from transactions. Local only: nothing here syncs.
 */
export function AccountsSheet({ visible, scope, colors, refreshKey, onClose, onChanged }: { visible: boolean; scope: string | null; colors: Colors; refreshKey?: number; onClose: () => void; onChanged: () => void }) {
  const [explanation, setExplanation] = useState(false);
  const [mode, setMode] = useState<Mode>({ kind: 'list' });
  const [rows, setRows] = useState<AccountView[]>([]);
  const [cash, setCash] = useState<CashBalanceView>({ balance: null, transactionCount: 0, monthSpentPaise: 0 });
  const [cashText, setCashText] = useState('');
  const [cashError, setCashError] = useState('');
  const [cashSaved, setCashSaved] = useState(false);
  const [loading, setLoading] = useState(true);
  const [staleHours, setStale] = useState(48);
  const [showArchived, setShowArchived] = useState(false);
  const [mergeFrom, setMergeFrom] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const animate = useAnimateNext();

  const load = async () => {
    const db = getServiceDb();
    const [list, hours, cashView] = await Promise.all([listAccounts(db, scope, new Date(), { includeArchived: true }), getStaleHours(db), cashBalance(db, scope)]);
    setRows(list); setStale(hours); setCash(cashView); setLoading(false);
  };
  useEffect(() => {
    if (!visible) return;
    setMode({ kind: 'list' }); setExplanation(false); setError(''); setMergeFrom(null); setLoading(true); setCashSaved(false);
    void load().catch(() => { setLoading(false); setError('Could not load accounts.'); });
  }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (visible) void load().catch(() => undefined);
  }, [refreshKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!cashSaved) return;
    const timer = setTimeout(() => setCashSaved(false), 2800);
    return () => clearTimeout(timer);
  }, [cashSaved]);

  const go = (next: Mode) => { animate(); setError(''); setMode(next); };
  const openCashBalance = () => { setCashText(''); setCashError(''); go({ kind: 'cash-balance' }); };
  const saveCash = () => {
    const paise = parseBalanceInput(cashText);
    if (paise === null || paise < 0) { setCashError('Enter a valid cash balance of zero or more.'); return; }
    setCashError('');
    void act(() => setCashBalance(getServiceDb(), scope, paise), { kind: 'list' }).then((saved) => {
      if (saved) setCashSaved(true);
    });
  };
  const act = async (task: () => Promise<unknown>, after?: Mode) => {
    setError(''); setBusy(true);
    try { await task(); await load(); onChanged(); if (after) go(after); return true; }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not save.'); return false; }
    finally { setBusy(false); }
  };

  const pressMerge = (a: AccountView) => {
    if (!mergeFrom) { setMergeFrom(a.id); return; }
    if (mergeFrom === a.id) { setMergeFrom(null); return; }
    const from = rows.find((r) => r.id === mergeFrom);
    Alert.alert('Merge accounts?', `Transactions and balances on ${from ? accountLabel(from) : 'that account'} will move to ${accountLabel(a)}.`, [
      { text: 'Cancel', style: 'cancel', onPress: () => setMergeFrom(null) },
      { text: 'Merge', onPress: () => void act(async () => { await mergeAccounts(getServiceDb(), scope, mergeFrom, a.id); setMergeFrom(null); }) },
    ]);
  };

  const active = rows.filter((r) => !r.archived_at);
  const total = summarizeAccounts(active);
  const allEstimated = total.estimated && active.filter((account) => account.balance?.reliable).every((account) => account.balance?.estimated);
  const archived = rows.filter((r) => r.archived_at);
  const current = mode.kind === 'edit' || mode.kind === 'balance' ? rows.find((r) => r.id === mode.id) ?? null : null;
  const title = mode.kind === 'add' ? 'Add account' : mode.kind === 'edit' ? 'Edit account' : mode.kind === 'balance' ? 'Update balance'
    : mode.kind === 'cash-balance' ? (cash.balance ? 'Update cash balance' : 'Set cash balance') : 'Accounts and balances';
  const back = mode.kind !== 'list' ? <IconButton label="Back" colors={colors} size={36} onPress={() => go({ kind: 'list' })}><ChevronLeft size={20} color={colors.text} /></IconButton> : undefined;
  const errorLine = error ? <Text style={{ color: palette.expenseText, marginBottom: space.sm }} accessibilityLiveRegion="polite">{error}</Text> : null;

  return <Sheet visible={visible} onClose={onClose} title={title} colors={colors} handlesOnly headerAction={back}
    footer={mode.kind === 'list' ? <>{errorLine}{cashSaved ? <View accessibilityRole="alert" style={{ alignSelf: 'center', backgroundColor: palette.navy, borderRadius: 14, paddingHorizontal: 16, paddingVertical: 10, marginBottom: 10 }}><Text style={{ color: palette.onNavy, fontSize: 13, fontWeight: '500' }}>Cash balance saved</Text></View> : null}<PillButton label="Add account" colors={colors} kind="filled" height={50} icon={<Plus size={18} color={palette.onNavy} />} onPress={() => go({ kind: 'add' })} /></>
      : mode.kind === 'cash-balance' ? <Button purple title="Save" busy={busy} onPress={saveCash} /> : undefined}>
    <Text style={{ color: colors.text, fontSize: 20, fontWeight: '500', marginBottom: 10 }}>{title}</Text>
    {mode.kind === 'list' ? <>
      <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 19 }}>
        Balances start from what you enter or a bank SMS states, then move with each payment. They stay on this phone.{' '}
        <Text accessibilityRole="button" onPress={() => setExplanation((shown) => !shown)} style={{ color: palette.report, fontWeight: '500' }}>How it works</Text>
      </Text>
      {explanation && <Text style={{ color: colors.muted, marginTop: 8, fontSize: 13, lineHeight: 19 }}>Accounts are found from your bank messages or added here. Velnora never connects to your bank. A balance starts from what you enter or a bank SMS states, then moves with each payment tagged to that bank. It stays on this phone.</Text>}
      {!loading && total.counted > 0 && <View style={[cardSurface(colors), { padding: 14, flexDirection: 'row', alignItems: 'center', gap: 8, marginVertical: 12 }]}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text style={{ color: colors.muted, fontSize: 12 }}>Total of {total.counted} bank account{total.counted === 1 ? '' : 's'}</Text>
          <AmountText fit paise={total.totalPaise} sign="plain" colors={colors} style={{ fontSize: 28 }} />
        </View>
        {total.estimated && <StatusChip colors={colors} tone="warning" label="Estimated" icon={<Info size={14} color={palette.amber} />}
          onPress={() => Alert.alert('Recorded balance', ACCOUNT_BALANCE_EXPLANATION)} />}
      </View>}
      {loading ? <Text style={{ color: colors.muted }}>Loading accounts…</Text> : null}
      {!loading && active.length === 0 ? <View style={{ alignItems: 'center', paddingVertical: space.xl }}>
        <BankLogo bankKey="generic" size={52} colors={colors} />
        <Text style={{ color: colors.text, fontWeight: '700', marginTop: space.md }}>No accounts yet</Text>
        <Text style={{ color: colors.muted, textAlign: 'center', marginTop: 4 }}>Add a bank account, or they will appear here as your bank messages arrive.</Text>
      </View> : null}
      {active.map((a) => <AccountRow key={a.id} account={a} showEstimate={!allEstimated} staleHours={staleHours} colors={colors} mergeFrom={mergeFrom}
        onBalance={() => go({ kind: 'balance', id: a.id })} onEdit={() => go({ kind: 'edit', id: a.id })} onMerge={() => pressMerge(a)}
        onConfirm={() => void act(() => confirmAccount(getServiceDb(), scope, a.id))} />)}
      {!loading && <CashCard cash={cash} colors={colors} onBalance={openCashBalance} />}
      {archived.length ? <Pressable onPress={() => { animate(); setShowArchived((v) => !v); }} accessibilityRole="button" style={{ paddingVertical: space.md }}>
        <Text style={{ color: palette.accentText, fontWeight: '700' }}>{showArchived ? 'Hide' : 'Show'} archived ({archived.length})</Text>
      </Pressable> : null}
      {showArchived ? archived.map((a) => <View key={a.id} style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm, opacity: 0.75 }}>
        <BankLogo bankKey={a.bank_key} name={a.bank_name} size={36} colors={colors} />
        <Text style={{ color: colors.text, flex: 1 }} numberOfLines={1}>{accountLabel(a)}</Text>
        <Chip label="Restore" active={false} colors={colors} onPress={() => void act(() => setAccountArchived(getServiceDb(), scope, a.id, false))} />
        <Chip label="Remove" active={false} colors={colors} onPress={() => Alert.alert(`Remove ${accountLabel(a)}?`,
          `The account and its balance history are deleted from this phone. ${a.transactionCount ? `Its ${a.transactionCount} transaction${a.transactionCount === 1 ? '' : 's'} stay in your history. ` : ''}This cannot be undone.`, [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Remove', style: 'destructive', onPress: () => void act(() => deleteArchivedAccount(getServiceDb(), scope, a.id)) },
          ])} />
      </View>) : null}
    </> : null}
    {mode.kind === 'add' ? <AddAccountForm colors={colors} busy={busy} error={errorLine}
      onSave={(input) => void act(() => createAccount(getServiceDb(), scope, input), { kind: 'list' })} /> : null}
    {mode.kind === 'edit' && current ? <EditAccountForm account={current} colors={colors} busy={busy} error={errorLine}
      onSave={(change) => void act(() => updateAccount(getServiceDb(), scope, current.id, change), { kind: 'list' })}
      onArchive={() => Alert.alert('Archive this account?', 'It will be hidden from lists and pickers. Its transactions, balances and history stay, and you can restore it any time.', [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Archive', onPress: () => void act(() => setAccountArchived(getServiceDb(), scope, current.id, true), { kind: 'list' }) },
      ])} /> : null}
    {mode.kind === 'balance' && current ? <BalanceForm account={current} scope={scope} staleHours={staleHours} colors={colors} busy={busy} error={errorLine}
      onSave={(paise) => act(() => recordBalance(getServiceDb(), scope, current.id, paise, { source: 'manual' }), { kind: 'list' })}
      onRemove={(id) => act(() => deleteManualBalance(getServiceDb(), scope, id))} /> : null}
    {mode.kind === 'cash-balance' ? <>
      <Text style={{ color: colors.muted, fontSize: 13, lineHeight: 19, marginBottom: 16 }}>Counts from now. Earlier payments don't change it.</Text>
      <Text style={{ color: colors.muted, fontSize: 13, fontWeight: '500', marginBottom: 8 }}>Cash balance</Text>
      <View style={{ justifyContent: 'center' }}>
        <Text style={{ position: 'absolute', left: 14, zIndex: 1, color: colors.muted, fontSize: 18 }}>₹</Text>
        <Input purple colors={colors} value={cashText} onChangeText={(value) => { setCashText(value); setCashError(''); }} placeholder="0.00" keyboardType="decimal-pad"
          maxLength={18} accessibilityLabel="Cash balance" autoFocus style={{ paddingLeft: 40 }} />
      </View>
      {cashError ? <Text style={{ color: palette.expenseText, fontSize: 12, marginTop: 6 }}>{cashError}</Text> : null}
      {errorLine}
    </> : null}
  </Sheet>;
}

function CashCard({ cash, colors, onBalance }: { cash: CashBalanceView; colors: Colors; onBalance: () => void }) {
  const balance = cash.balance;
  const age = balance ? balanceFreshness(balance, new Date()).ageMs : null;
  return <View style={{ marginTop: 16 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
      <Text accessibilityRole="header" style={{ color: colors.muted, fontSize: 13, fontWeight: '500' }}>Cash</Text>
      <Text style={{ color: colors.muted, fontSize: 12, flexShrink: 1, textAlign: 'right' }}>Not included in the total</Text>
    </View>
    <View style={[cardSurface(colors), { borderRadius: 20, borderStyle: balance ? 'solid' : 'dashed', borderWidth: balance ? StyleSheet.hairlineWidth : 1, padding: 14 }]}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={{ width: 46, height: 46, borderRadius: 14, backgroundColor: palette.successBg, alignItems: 'center', justifyContent: 'center' }}>
          <Banknote size={24} color={palette.incomeText} />
        </View>
        <View style={{ flex: 1, minWidth: 0 }}>
          <Text accessibilityLabel="Cash balance, not included in the bank total" style={{ color: colors.text, fontSize: 15, fontWeight: '500' }}>Cash</Text>
          <Text style={{ color: colors.muted, fontSize: 12, marginTop: 2 }}>{balance ? 'Cash in hand' : 'Track what you spend in cash. Payments marked “Cash” will update it.'}</Text>
        </View>
        {balance ? <View style={{ maxWidth: '42%', alignItems: 'flex-end' }}>
          <AmountText paise={balance.amount_paise} sign="plain" colors={colors} fit style={{ fontSize: 17 }} />
          {balance.amount_paise < 0 ? <View style={{ marginTop: 5 }}><StatusChip colors={colors} tone="warning" label="Check this balance" /></View> : null}
        </View> : null}
      </View>
      {balance ? <>
        <Text style={{ color: colors.muted, fontSize: 12, marginTop: 12 }}>Entered by you, then {balance.changes} payment{balance.changes === 1 ? '' : 's'} · {relativeAge(age)}</Text>
        <Text style={{ color: colors.muted, fontSize: 12, marginTop: 3 }}>{cash.transactionCount} transaction{cash.transactionCount === 1 ? '' : 's'} · {formatPaise(cash.monthSpentPaise)} spent this month</Text>
      </> : null}
      <View style={{ marginTop: 12, paddingTop: 8, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, alignItems: 'flex-start' }}>
        <PillButton label={balance ? 'Update balance' : 'Set cash balance'} accessibilityLabel={balance ? 'Update cash balance' : 'Set cash balance'} colors={colors}
          icon={balance ? <RefreshCw size={16} color={palette.report} /> : <Plus size={16} color={palette.report} />} onPress={onBalance} />
      </View>
    </View>
    <Text style={{ color: colors.muted, fontSize: 12, lineHeight: 17.4, marginTop: 8 }}>
      Payments paid from “Cash or other” reduce this balance, and income received in cash adds to it.
    </Text>
  </View>;
}

function stateColor(state: FreshnessState, colors: Colors): string {
  const bg = colors.card;
  if (state === 'fresh') return palette.accentText;
  if (state === 'stale') return ensureContrast(palette.warning, bg);
  return colors.muted;
}

function StatusBadge({ state, text, colors }: { state: FreshnessState; text: string; colors: Colors }) {
  const color = stateColor(state, colors);
  return <View style={{ alignSelf: 'flex-start', borderRadius: radius.pill, borderWidth: 1, borderColor: `${color}66`, backgroundColor: `${color}1A`, paddingHorizontal: 8, paddingVertical: 2 }}>
    <Text style={{ color, fontSize: 11, fontWeight: '700' }}>{text}</Text>
  </View>;
}

function AccountRow({ account: a, showEstimate, staleHours, colors, mergeFrom, onBalance, onEdit, onMerge, onConfirm }: {
  account: AccountView; showEstimate: boolean; staleHours: number; colors: Colors; mergeFrom: string | null; onBalance: () => void; onEdit: () => void; onMerge: () => void; onConfirm: () => void;
}) {
  const bank = bankIdentity(a.bank_key, a.bank_name);
  const status = balanceStatus(a.balance, new Date(), staleHours);
  const sub = [a.last4 ? '··' + a.last4 : 'Exact account unknown', a.label, a.status === 'suggested' ? 'Suggested' : null].filter(Boolean).join(' · ');
  const quiet = (label: string, onPress: () => void) => <Pressable accessibilityRole="button" onPress={onPress}
    style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 7 }}><Text style={{ color: palette.report, fontSize: 13, fontWeight: '500' }}>{label}</Text></Pressable>;
  return <View style={[cardSurface(colors), { borderRadius: 20, padding: 14, marginVertical: 5 }]}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <BankLogo bankKey={a.bank_key} name={a.bank_name} size={46} colors={colors} />
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ color: colors.text, fontWeight: '500', fontSize: 15 }}>{bank.name}</Text>
        <Text style={{ color: colors.muted, fontSize: 12, marginTop: 2 }}>{sub}</Text>
      </View>
      <View style={{ maxWidth: '40%', alignItems: 'flex-end' }}>
        {a.balance ? <AmountText paise={a.balance.amount_paise} sign="plain" colors={colors} fit style={{ fontSize: 17 }} />
          : <Text style={{ color: colors.muted }}>—</Text>}
        {status.state !== 'fresh' ? <StatusBadge state={status.state} text={status.badge} colors={colors} /> :
          a.balance?.estimated && showEstimate ? <StatusChip tone="warning" label="Estimated" colors={colors} /> : null}
      </View>
    </View>
    <Text style={{ color: colors.muted, fontSize: 12, marginTop: 12 }}>{status.detail}</Text>
    <Text style={{ color: colors.muted, fontSize: 12, marginTop: 3 }}>{a.transactionCount} transaction{a.transactionCount === 1 ? '' : 's'} · {formatPaise(a.monthSpentPaise)} spent this month</Text>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', marginTop: 12, paddingTop: 8,
      borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border }}>
      <PillButton label="Update balance" colors={colors} icon={<RefreshCw size={15} color={palette.report} />} onPress={onBalance} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {quiet('Edit', onEdit)}
        {a.status === 'suggested' ? quiet('Confirm', onConfirm) : null}
        {quiet(mergeFrom === a.id ? 'Cancel merge' : mergeFrom ? 'Merge into this' : 'Merge', onMerge)}
      </View>
    </View>
  </View>;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
/** A bank matches when every typed word starts a word of its name, short name or a known alias ("state bank", "baroda"). */
function bankMatches(b: (typeof PICKABLE_BANKS)[number], query: string): boolean {
  const words = norm(query).split(' ').filter(Boolean);
  if (!words.length) return true;
  return [b.name, b.short, ...b.aliases].some((text) => {
    const hay = norm(text).split(' ');
    return words.every((w) => hay.some((h) => h.startsWith(w)));
  });
}

/** Registry banks as a grid of logos with a search box, plus "Other" for a bank the registry does not list (always shown). */
function BankGrid({ selected, onSelect, otherLabel, colors }: { selected: BankKey | 'other' | null; onSelect: (key: BankKey | 'other', query: string) => void; otherLabel: string; colors: Colors }) {
  const [query, setQuery] = useState('');
  const [focused, setFocused] = useState(false);
  const found = PICKABLE_BANKS.filter((b) => bankMatches(b, query));
  const tiles: { key: BankKey | 'other'; label: string }[] = [...found.map((b) => ({ key: b.key, label: b.short })), { key: 'other', label: otherLabel }];
  const search = <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 48, borderRadius: 24, paddingLeft: 14, paddingRight: 6, marginBottom: space.md,
    borderWidth: focused ? 1.5 : 1, borderColor: focused ? palette.emerald : colors.border, backgroundColor: colors.input ?? colors.card }}>
    <Search size={18} color={colors.muted} />
    <TextInput value={query} onChangeText={setQuery} placeholder="Search by bank name" placeholderTextColor={colors.muted} autoCorrect={false} autoCapitalize="none" returnKeyType="search"
      onFocus={() => setFocused(true)} onBlur={() => setFocused(false)} accessibilityLabel="Search by bank name"
      style={{ flex: 1, color: colors.text, fontSize: 15, marginLeft: 10, paddingVertical: 10 }} />
    {query ? <Pressable onPress={() => setQuery('')} accessibilityRole="button" accessibilityLabel="Clear search" hitSlop={8} style={{ padding: 8 }}><X size={16} color={colors.muted} /></Pressable> : null}
  </View>;
  if (found.length === 0) {
    return <View>{search}
      <Text style={{ color: colors.muted, fontSize: 13, marginBottom: space.sm }}>No bank called “{query.trim()}” in the list. Choose {otherLabel} below{otherLabel === 'Other' ? ' and the name you typed is filled in' : ''}.</Text>
      {grid([{ key: 'other', label: otherLabel }])}
    </View>;
  }
  return <View>{search}{grid(tiles)}</View>;

  function grid(list: { key: BankKey | 'other'; label: string }[]) {
  // Four large tiles per row: the logo is the main thing, the short name sits under it (up to two lines, never cut).
  return <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -5 }}>
    {list.map((t) => {
      const on = selected === t.key;
      return <Pressable key={t.key} onPress={() => onSelect(t.key, query)} accessibilityRole="radio" accessibilityState={{ selected: on }} accessibilityLabel={t.key === 'other' ? otherLabel : bankIdentity(t.key, null).name}
        style={({ pressed }) => ({ width: '25%', padding: 5, transform: [{ scale: pressed ? 0.96 : 1 }] })}>
        <View style={{ alignItems: 'center', justifyContent: 'center', minHeight: 104, paddingHorizontal: 4, paddingVertical: space.md, borderRadius: radius.lg,
          borderWidth: on ? 2 : 1, borderColor: on ? palette.emerald : colors.border, backgroundColor: on ? `${palette.emerald}1A` : colors.card,
          shadowColor: colors.text, shadowOpacity: on ? 0 : 0.06, shadowRadius: 6, shadowOffset: { width: 0, height: 2 }, elevation: on ? 0 : 2 }}>
          <BankLogo bankKey={t.key === 'other' ? 'generic' : t.key} size={48} colors={colors} />
          <Text style={{ color: colors.text, fontSize: 12, fontWeight: on ? '700' : '500', marginTop: 8, textAlign: 'center', lineHeight: 15 }} numberOfLines={2}>{t.label}</Text>
        </View>
      </Pressable>;
    })}
  </View>;
  }
}

function AddAccountForm({ colors, busy, error, onSave }: { colors: Colors; busy: boolean; error: ReactNode; onSave: (input: { bankKey?: BankKey; bankName?: string; last4: string | null; label?: string }) => void }) {
  const [pick, setPick] = useState<BankKey | 'other' | null>(null);
  const [custom, setCustom] = useState('');
  const [last4, setLast4] = useState('');
  const [label, setLabel] = useState('');
  const [local, setLocal] = useState('');
  const preview = pick === 'other' ? bankIdentity(null, custom) : pick ? bankIdentity(pick, null) : null;
  const save = () => {
    if (!pick) { setLocal('Choose a bank.'); return; }
    if (pick === 'other' && !custom.trim()) { setLocal('Enter the bank name.'); return; }
    setLocal('');
    onSave({ ...(pick === 'other' ? { bankName: custom } : { bankKey: pick }), last4: last4.trim() || null, label });
  };
  return <>
    <Labeled label="BANK" colors={colors}><BankGrid selected={pick} otherLabel="Other" colors={colors}
      onSelect={(key, query) => { setPick(key); if (key === 'other' && query.trim() && !custom.trim()) setCustom(query.trim()); }} /></Labeled>
    {pick === 'other' ? <Labeled label="BANK NAME" colors={colors}><Input colors={colors} value={custom} onChangeText={setCustom} placeholder="For example, Saraswat Bank" maxLength={60} accessibilityLabel="Bank name" /></Labeled> : null}
    <Labeled label="LAST 4 DIGITS (OPTIONAL)" colors={colors} hint="Only the last digits are stored. They link the account to your bank messages.">
      <Input colors={colors} value={last4} onChangeText={(t) => setLast4(t.replace(/\D/g, ''))} placeholder="1234" keyboardType="number-pad" maxLength={4} accessibilityLabel="Last 4 digits" />
    </Labeled>
    <Labeled label="NICKNAME (OPTIONAL)" colors={colors}><Input colors={colors} value={label} onChangeText={setLabel} placeholder="For example, Salary account" maxLength={40} accessibilityLabel="Nickname" /></Labeled>
    {preview ? <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, marginVertical: space.md }}>
      <BankLogo bankKey={preview.key} name={preview.name} size={40} colors={colors} />
      <Text style={{ color: colors.text, fontWeight: '700', flex: 1 }} numberOfLines={1}>{label.trim() || preview.name}{last4 ? ` ··${last4}` : ''}</Text>
    </View> : null}
    {local ? <Text style={{ color: palette.expenseText, marginBottom: space.sm }}>{local}</Text> : null}
    {error}
    <Button title="Add account" onPress={save} busy={busy} />
  </>;
}

function EditAccountForm({ account, colors, busy, error, onSave, onArchive }: { account: AccountView; colors: Colors; busy: boolean; error: ReactNode; onSave: (change: { label: string | null; bankKey: BankKey | null }) => void; onArchive: () => void }) {
  const initial = bankIdentity(account.bank_key, account.bank_name);
  const [label, setLabel] = useState(account.label ?? '');
  const [pick, setPick] = useState<BankKey | 'other' | null>(initial.key ?? 'other');
  const preview = pick === 'other' ? bankIdentity(null, account.bank_name) : bankIdentity(pick, null);
  return <>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, marginBottom: space.md }}>
      <BankLogo bankKey={preview.key} name={preview.name} size={52} colors={colors} />
      <View style={{ flex: 1 }}>
        <Text style={{ color: colors.text, fontWeight: '800', fontSize: 16 }} numberOfLines={1}>{label.trim() || preview.name}</Text>
        <Text style={{ color: colors.muted, fontSize: 12 }}>{account.bank_name ?? 'Unknown bank'}{account.last4 ? ` ··${account.last4}` : ''}</Text>
      </View>
    </View>
    <Labeled label="NICKNAME" colors={colors}><Input colors={colors} value={label} onChangeText={setLabel} placeholder="For example, Salary account" maxLength={40} accessibilityLabel="Nickname" /></Labeled>
    <Labeled label="SHOW AS" colors={colors} hint="Changes only the logo and name shown. The bank name and last digits link this account to your messages, so they stay the same; to combine two accounts, use Merge.">
      <BankGrid selected={pick} onSelect={setPick} otherLabel="Initials" colors={colors} />
    </Labeled>
    {error}
    <Button title="Save" onPress={() => onSave({ label: label.trim() || null, bankKey: pick === 'other' ? null : pick })} busy={busy} />
    <View style={{ height: space.sm }} />
    <Button title="Archive account" kind="ghost" onPress={onArchive} />
  </>;
}

function BalanceForm({ account, scope, staleHours, colors, busy, error, onSave, onRemove }: {
  account: AccountView; scope: string | null; staleHours: number; colors: Colors; busy: boolean; error: ReactNode; onSave: (paise: number) => Promise<boolean>; onRemove: (id: string) => Promise<boolean>;
}) {
  const [text, setText] = useState('');
  const [local, setLocal] = useState('');
  const [history, setHistory] = useState<BalanceSnapshot[] | null>(null);
  const reload = () => void balanceHistory(getServiceDb(), scope, account.id, 10).then(setHistory).catch(() => setHistory([]));
  useEffect(reload, [account.id, account.balance?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const status = balanceStatus(account.balance, new Date(), staleHours);
  const parsed = useMemo(() => parseBalanceInput(text), [text]);
  const save = () => {
    if (parsed === null) { setLocal('Enter the balance, for example 12500 or 12,500.50. Use a minus sign if the account is overdrawn.'); return; }
    setLocal('');
    void onSave(parsed);
  };
  return <>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, marginBottom: space.md }}>
      <BankLogo bankKey={account.bank_key} name={account.bank_name} size={44} colors={colors} />
      <View style={{ flex: 1 }}>
        <Text style={{ color: colors.text, fontWeight: '700' }} numberOfLines={1}>{accountLabel(account)}</Text>
        <Text style={{ color: colors.muted, fontSize: 12, marginTop: 2 }}>{account.balance ? `Now ${formatPaise(account.balance.amount_paise)} · ${status.detail}` : status.detail}</Text>
      </View>
      <StatusBadge state={status.state} text={status.badge} colors={colors} />
    </View>
    <Labeled label="AVAILABLE BALANCE NOW" colors={colors} hint="Check your bank app or a recent bank SMS. This is saved as entered by you, with the current time.">
      <Input colors={colors} value={text} onChangeText={setText} placeholder="0.00" keyboardType="numbers-and-punctuation" maxLength={18} accessibilityLabel="Available balance" autoFocus />
    </Labeled>
    {parsed !== null ? <Text style={{ color: colors.muted, marginBottom: space.sm }}>Will be saved as {formatPaise(parsed)}</Text> : null}
    {local ? <Text style={{ color: palette.expenseText, marginBottom: space.sm }}>{local}</Text> : null}
    {error}
    <Button title="Save balance" onPress={save} busy={busy} />
    <Text style={{ color: colors.muted, fontWeight: '700', fontSize: 12, letterSpacing: 0.6, marginTop: space.xl, marginBottom: space.sm }}>RECENT BALANCES</Text>
    {history === null ? <Text style={{ color: colors.muted }}>Loading…</Text> : null}
    {history?.length === 0 ? <Text style={{ color: colors.muted }}>No balance recorded yet.</Text> : null}
    {history?.map((s) => {
      const f = balanceFreshness(s, new Date(), staleHours);
      return <View key={s.id} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: space.sm, borderBottomWidth: 1, borderBottomColor: colors.border, gap: space.sm }}>
        <View style={{ flex: 1 }}>
          <Text style={{ color: colors.text, fontWeight: '600' }}>{formatPaise(s.amount_paise)}</Text>
          <Text style={{ color: colors.muted, fontSize: 12 }}>{SOURCE_LABELS[s.source]} · {new Date(s.captured_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })} ({relativeAge(f.ageMs)}){s.reliable ? '' : ' · not verified'}</Text>
        </View>
        {s.source === 'manual' ? <Chip label="Remove" active={false} colors={colors} onPress={() => Alert.alert('Remove this balance?', 'Use this only for a balance entered by mistake.', [
          { text: 'Cancel', style: 'cancel' },
          { text: 'Remove', style: 'destructive', onPress: () => void onRemove(s.id).then((ok) => { if (ok) reload(); }) },
        ])} /> : null}
      </View>;
    })}
  </>;
}
