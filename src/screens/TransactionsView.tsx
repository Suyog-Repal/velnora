import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useProgressiveCount } from '../ui/perf';
import { SkeletonRows } from '../ui/motion';
import { ensureContrast, palette, radius, tint } from '../../theme';
import { typo } from '../../typography';
import { CalendarDays, CATEGORY_ICON_MAP, CloudOff, WifiOff, X } from '../../icons';
import { Check, ChevronDown, Grid2X2, Landmark } from 'lucide-react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { Button, EmptyBlock, SearchField, Sheet, formatPaise, type Colors } from '../ui/common';
import { RangeCalendar } from '../ui/RangeCalendar';
import { localYmd } from '../services/dateUtils';
import { EMPTY_SELECTION, foldBuckets, formatSelection, loadDayBuckets, monthsBack, oldestDay, selectDate, summarizeSelection, type BucketRow, type DateSelection } from '../services/calendarMarks';
import { getServiceDb } from '../services/transactionService';
import { TransactionEntityRow } from '../components/TransactionRow';
import { dayHeader, dayKey, dayNetLabel, dayNetPaise } from '../components/transactionRowModel';
import { listCategories, type CategoryView } from '../services/categoryService';
import type { TransactionEntity } from '../db/types';
import { BankLogo } from '../ui/BankLogo';
import { listAccounts, type AccountView } from '../services/accountService';
import { onAccountDataChanged } from '../services/accountBalanceService';
import { bankIdentity } from '../services/bankRegistry';
import { CASH_ACCOUNT, accountChipLabel, accountCounts, categoryChips, filterTransactionList, keepCategoryOnTypeChange, toggleAccountDraft, validAccountSelection, type CategoryChip, type TransactionTypeFilter } from './transactionsFilters';

export function dayLabel(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const start = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((start(now) - start(d)) / 86400000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  return d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: d.getFullYear() === now.getFullYear() ? undefined : 'numeric' });
}

/** `from` / `to` are inclusive local calendar dates (YYYY-MM-DD) matched against the transaction's own date. */
export function filterTransactions(items: TransactionEntity[], f: { type: 'all' | 'income' | 'expense'; category: string | null; query: string; from?: string | null; to?: string | null }): TransactionEntity[] {
  return filterTransactionList(items, { type: f.type, category: null, legacyCategory: f.category, query: f.query, from: f.from, to: f.to });
}


export function TransactionsView({ transactions, scope = null, categories, colors, loading, online, active = true, onOpen, onAdd, onRetrySync, initialCategory, initialRange, initialType = 'all', dateRequest = 0, searchRequest, onHeaderState }: {
  transactions: TransactionEntity[];
  /** Signed-in user id, or null for guest data; scopes the calendar's day marks. */
  scope?: string | null; categories: CategoryView[]; colors: Colors; loading: boolean; online: boolean; active?: boolean;
  onOpen: (tx: TransactionEntity) => void; onAdd: () => void; initialCategory?: string | null; initialRange?: { from: string; to: string } | null;
  /** Home income / expense cards open the list already filtered to that type. */
  initialType?: 'all' | 'income' | 'expense';
  onRetrySync?: (tx: TransactionEntity) => void;
  /** The title row's date and search buttons live in the app header; each tap bumps one of these.
   *  Search toggles from its own button; Home's search button always opens it. */
  dateRequest?: number; searchRequest?: { n: number; open?: boolean };
  /** Tells the header whether a date range is applied and whether search is open (to highlight its buttons). */
  onHeaderState?: (s: { dateActive: boolean; searchOpen: boolean }) => void;
}) {
  const [type, setType] = useState<TransactionTypeFilter>(initialType);
  const [category, setCategory] = useState<string | null>(initialCategory ?? null);
  const [accounts, setAccounts] = useState<AccountView[]>([]);
  const [allCategories, setAllCategories] = useState<CategoryView[]>(categories);
  const [selectedAccounts, setSelectedAccounts] = useState<string[]>([]);
  const [accountDraft, setAccountDraft] = useState<string[]>([]);
  const [showAccounts, setShowAccounts] = useState(false);
  const [showCategories, setShowCategories] = useState(false);
  const chipScroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const chipBoxes = useRef(new Map<string, { x: number; width: number }>());
  const { width: screenWidth } = useWindowDimensions();
  useEffect(() => {
    let live = true;
    const load = () => { try { void listAccounts(getServiceDb(), scope).then((rows) => { if (live) setAccounts(rows); }).catch(() => undefined); } catch { /* local DB may still be opening */ } };
    load();
    const off = onAccountDataChanged((changedScope) => { if (changedScope === scope) load(); });
    return () => { live = false; off(); };
  }, [scope]);
  useEffect(() => {
    let live = true;
    setAllCategories(categories);
    try { void listCategories(getServiceDb(), scope, { includeDuplicateNames: true }).then((rows) => { if (live) setAllCategories(rows); }).catch(() => undefined); }
    catch { /* use the already loaded category list until the local DB opens */ }
    return () => { live = false; };
  }, [categories, scope]);
  useEffect(() => { if (!active) { setSelectedAccounts([]); setAccountDraft([]); setShowAccounts(false); } }, [active]);
  useEffect(() => { setSelectedAccounts((current) => validAccountSelection(current, accounts)); }, [accounts]);
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  // Applied date range (inclusive, local calendar dates) and the draft being edited in the sheet.
  const [range, setRange] = useState<{ from: string; to: string } | null>(initialRange ?? null);
  const [showDates, setShowDates] = useState(false);
  const [draft, setDraft] = useState<DateSelection>(EMPTY_SELECTION);
  const openDates = useCallback(() => { setDraft({ from: range?.from ?? null, to: range?.to ?? null }); setShowDates(true); }, [range]);
  const seenDate = useRef(dateRequest); const seenSearch = useRef(searchRequest?.open ? 0 : searchRequest?.n ?? 0); // an "open" from Home also counts when it mounts this screen
  useEffect(() => { if (dateRequest !== seenDate.current) { seenDate.current = dateRequest; openDates(); } }, [dateRequest, openDates]);
  useEffect(() => {
    if (!searchRequest || searchRequest.n === seenSearch.current) return;
    seenSearch.current = searchRequest.n;
    if (searchRequest.open) { setSearchOpen(true); return; }
    setSearchOpen((open) => { if (open) setQuery(''); return !open; });
  }, [searchRequest]);
  useEffect(() => { onHeaderState?.({ dateActive: !!range, searchOpen: searchOpen || !!query }); }, [range, searchOpen, query, onHeaderState]);
  // Calendar data: one grouped query, cached (tz-independent UTC buckets) and re-run only when the scope or the
  // transactions change. It loads when the sheet opens, so the list screen itself pays nothing.
  const [bucketRows, setBucketRows] = useState<BucketRow[] | null>(null);
  const loadedFor = useRef<{ scope: string | null; transactions: TransactionEntity[] } | null>(null);
  useEffect(() => {
    if (!showDates) return;
    if (loadedFor.current?.scope === scope && loadedFor.current.transactions === transactions) return;
    let live = true;
    let db; try { db = getServiceDb(); } catch { setBucketRows((r) => r ?? []); return; }
    loadDayBuckets(db, scope)
      .then((r) => { if (live) { loadedFor.current = { scope, transactions }; setBucketRows(r); } })
      .catch(() => { if (live) setBucketRows((r) => r ?? []); }); // the calendar still works, just without dots
    return () => { live = false; };
  }, [showDates, scope, transactions]);
  // Folded to local days each time the sheet opens, so a changed device timezone or a new day is picked up.
  const today = useMemo(() => localYmd(), [showDates]); // eslint-disable-line react-hooks/exhaustive-deps
  const marks = useMemo(() => foldBuckets(bucketRows ?? []), [bucketRows, showDates]); // eslint-disable-line react-hooks/exhaustive-deps
  const months = useMemo(() => monthsBack(today, oldestDay(marks), range?.from), [today, marks, range]);
  const summary = useMemo(() => summarizeSelection(marks, draft), [marks, draft]);
  const pickDate = useCallback((ymd: string) => setDraft((d) => selectDate(d, ymd, today)), [today]);
  const colorOf = useMemo(() => new Map(categories.map((c) => [c.name.toLowerCase(), c.color])), [categories]);
  const iconOf = useMemo(() => new Map(categories.map((c) => [c.name.toLowerCase(), c.icon])), [categories]);
  const filterCategories = useMemo(() => categoryChips(allCategories, transactions, type), [allCategories, transactions, type]);
  const chosenChip = useMemo(() => {
    if (!category) return null;
    const byId = filterCategories.find((chip) => chip.id === category);
    if (byId) return byId;
    const byName = filterCategories.filter((chip) => chip.name.toLowerCase() === category.toLowerCase());
    return byName.length === 1 ? byName[0] : null;
  }, [filterCategories, category]);
  const baseFilters = { type, category: chosenChip, legacyCategory: category && !chosenChip ? category : null, query, from: range?.from, to: range?.to };
  const withoutAccount = useMemo(() => filterTransactionList(transactions, baseFilters), [transactions, type, chosenChip, category, query, range]);
  const shown = useMemo(() => filterTransactionList(withoutAccount, { type: 'all', category: null, query: '', accounts, selectedAccounts }), [withoutAccount, accounts, selectedAccounts]);
  const perAccount = useMemo(() => accountCounts(withoutAccount, accounts), [withoutAccount, accounts]);
  const groups = useMemo(() => {
    const out: { key: string; label: string; items: TransactionEntity[]; net: { text: string; positive: boolean } }[] = [];
    for (const t of shown) {
      const key = dayKey(t.transaction_date);
      const last = out[out.length - 1];
      if (last && last.key === key) last.items.push(t); else out.push({ key, label: dayHeader(t.transaction_date), items: [t], net: { text: '', positive: false } });
    }
    for (const g of out) g.net = dayNetLabel(dayNetPaise(g.items));
    return out;
  }, [shown]);
  // Same count as Settings › Sync & data: this account's rows not yet on the server (guests have none).
  const unsynced = useMemo(() => transactions.reduce((n, t) => n + (!t.deleted_at && t.user_id && t.sync_status !== 'synced' ? 1 : 0), 0), [transactions]);
  // First rows paint immediately; the rest follow in small chunks (restarts on every new filter / search).
  const limit = useProgressiveCount(shown.length, `${type}|${category ?? ''}|${query}|${range?.from ?? ''}|${range?.to ?? ''}|${selectedAccounts.join(',')}|${transactions.length}`);
  const chip = (item: CategoryChip | null, sheet = false) => {
    const key = item?.id ?? 'all';
    const selected = item ? chosenChip?.id === item.id : !category;
    const iconKey = item?.icon.split(/[-_\s]+/).map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join('') ?? '';
    const Icon = item ? CATEGORY_ICON_MAP[iconKey] ?? CATEGORY_ICON_MAP.Tag : null;
    return <Pressable key={key} accessibilityRole="button" accessibilityLabel={`${item?.label ?? 'All'} category`} accessibilityState={{ selected }} hitSlop={{ top: 4, bottom: 4 }}
      onLayout={sheet ? undefined : (e) => chipBoxes.current.set(key, { x: e.nativeEvent.layout.x, width: e.nativeEvent.layout.width })}
      onPress={() => { setCategory(item?.id ?? null); if (sheet) setShowCategories(false); else { const box = chipBoxes.current.get(key); if (box) chipScroll.current?.scrollTo({ x: Math.max(0, box.x - 60), animated: true }); } }}
      style={({ pressed }) => ({ minHeight: 36, paddingVertical: 7, flexDirection: 'row', alignItems: 'center', gap: 8, paddingLeft: item ? 11 : 16, paddingRight: item ? 14 : 16,
        borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, borderColor: selected ? palette.purpleFill : colors.border,
        backgroundColor: selected ? palette.purpleFill : colors.card, opacity: pressed ? 0.78 : 1 })}>
      {Icon ? <Icon size={17} strokeWidth={2} color={selected ? palette.onNavy : ensureContrast(item!.color, colors.card)} /> : null}
      <Text numberOfLines={1} style={{ color: selected ? palette.onNavy : colors.text, fontSize: 13, fontWeight: selected ? '500' : '400', flexShrink: 1 }}>{item?.label ?? 'All'}</Text>
    </Pressable>;
  };
  const changeType = (next: TransactionTypeFilter) => {
    const keep = keepCategoryOnTypeChange(chosenChip?.id ?? null, categoryChips(allCategories, transactions, next));
    setType(next); setCategory(keep);
    if (!keep) chipScroll.current?.scrollTo({ x: 0, animated: false });
    else setTimeout(() => { const box = chipBoxes.current.get(keep); if (box) chipScroll.current?.scrollTo({ x: Math.max(0, box.x - 60), animated: true }); }, 0);
  };

  const clearAll = () => { setType('all'); setCategory(null); setRange(null); setQuery(''); setSelectedAccounts([]); chipScroll.current?.scrollTo({ x: 0, animated: false }); };
  const TYPES = [['all', 'All'], ['expense', 'Expenses'], ['income', 'Income']] as const;
  return <View>
    {!online ? <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 10 }}><WifiOff size={14} color={colors.muted} /><Text style={{ ...typo.caption, color: colors.muted, marginLeft: 6 }}>Offline · showing data saved on this device</Text></View> : null}
    {unsynced > 0 ? <View accessible accessibilityLabel={`${unsynced} not synced`} style={{ alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: 12, paddingHorizontal: 10, paddingVertical: 5, borderRadius: radius.pill, backgroundColor: tint(palette.warning, 0.14) }}>
      <CloudOff size={15} color={palette.amber} strokeWidth={2} />
      <Text style={{ ...typo.captionStrong, color: palette.amber }}>{unsynced} not synced</Text>
    </View> : null}
    {searchOpen || query ? <SearchField colors={colors} value={query} onChangeText={setQuery} placeholder="Search merchant, category or note" accessibilityLabel="Search transactions" /> : null}
    {range ? <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 10 }}>
      <Pressable onPress={openDates} accessibilityRole="button" accessibilityLabel={`Date filter: ${formatSelection(range)}. Change`}
        style={{ flexShrink: 1, flexDirection: 'row', alignItems: 'center', borderWidth: 1, borderColor: palette.emerald, backgroundColor: tint(palette.emerald, 0.12), borderRadius: radius.pill, paddingHorizontal: 14, minHeight: 40 }}>
        <CalendarDays size={16} color={palette.accentText} />
        <Text numberOfLines={1} style={{ marginLeft: 8, color: colors.text, ...typo.chip, flexShrink: 1 }}>{formatSelection(range)}</Text>
      </Pressable>
      <Pressable onPress={() => setRange(null)} hitSlop={4} accessibilityRole="button" accessibilityLabel="Clear date filter" style={{ marginLeft: 8, width: 44, height: 44, borderRadius: 22, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' }}><X size={16} color={colors.muted} /></Pressable>
    </View> : null}
    <View accessibilityRole="tablist" style={{ flexDirection: 'row', backgroundColor: palette.emeraldSoft, borderRadius: radius.pill, padding: 4, marginBottom: 12 }}>
      {TYPES.map(([k, label]) => { const on = type === k; return <Pressable key={k} onPress={() => changeType(k)} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={label}
        style={{ flex: 1, minHeight: 40, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? colors.card : 'transparent' }}>
        <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: on ? '600' : '500', color: on ? palette.accentText : colors.muted }}>{label}</Text></Pressable>; })}
    </View>
    <View style={{ minHeight: 36, marginBottom: 12 }}>
      <ScrollView ref={chipScroll} horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8, paddingRight: 22 }}>
        {chip(null)}
        {filterCategories.map((item) => chip(item))}
        <Pressable onPress={() => setShowCategories(true)} accessibilityRole="button" accessibilityLabel="See all categories" hitSlop={{ top: 4, bottom: 4 }}
          style={{ minHeight: 36, paddingVertical: 7, flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: 13, borderRadius: 18, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, backgroundColor: colors.card }}>
          <Grid2X2 size={17} color={colors.text} /><Text style={{ color: colors.text, fontSize: 13 }}>See all</Text>
        </Pressable>
      </ScrollView>
      <View pointerEvents="none" style={{ position: 'absolute', right: 0, top: 0, bottom: 0, width: 26 }}>
        <Svg width="100%" height="100%"><Defs><LinearGradient id="fade" x1="0%" x2="100%"><Stop offset="0" stopColor={colors.canvas} stopOpacity="0" /><Stop offset="1" stopColor={colors.canvas} stopOpacity="1" /></LinearGradient></Defs><Rect width="100%" height="100%" fill="url(#fade)" /></Svg>
      </View>
    </View>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44, marginBottom: 4 }}>
      <Pressable onPress={() => { setAccountDraft([...selectedAccounts]); setShowAccounts(true); }} accessibilityRole="button"
        accessibilityLabel={`Filter by account, ${accountChipLabel(selectedAccounts, accounts)}${selectedAccounts.length ? ' selected' : ''}`}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 7, maxWidth: Math.max(150, screenWidth - 172), minWidth: 0, minHeight: 36, paddingVertical: 5, paddingHorizontal: 11, borderRadius: 18,
          borderWidth: selectedAccounts.length ? 1 : StyleSheet.hairlineWidth, borderColor: selectedAccounts.length ? palette.accentText : colors.border,
          backgroundColor: selectedAccounts.length ? palette.emeraldSoft : colors.card }}>
        {selectedAccounts.length === 0 ? <Landmark size={17} color={colors.text} /> : selectedAccounts.length === 1 ?
          <BankLogo size={24} colors={colors} cash={selectedAccounts[0] === CASH_ACCOUNT} bankKey={accounts.find((a) => a.id === selectedAccounts[0])?.bank_key} name={accounts.find((a) => a.id === selectedAccounts[0])?.bank_name} whiteFallback />
          : <View style={{ flexDirection: 'row', width: Math.min(3, selectedAccounts.length) * 16 + 8, height: 24 }}>
            {selectedAccounts.slice(0, 3).map((id, i) => <View key={id} style={{ position: 'absolute', left: i * 16, zIndex: 3 - i }}><BankLogo size={24} colors={colors} cash={id === CASH_ACCOUNT} bankKey={accounts.find((a) => a.id === id)?.bank_key} name={accounts.find((a) => a.id === id)?.bank_name} whiteFallback /></View>)}
          </View>}
        <Text numberOfLines={1} style={{ flexShrink: 1, color: selectedAccounts.length ? palette.accentText : colors.text, fontSize: 13, fontWeight: selectedAccounts.length ? '500' : '400' }}>{accountChipLabel(selectedAccounts, accounts)}</Text>
        {selectedAccounts.length > 3 ? <Text style={{ color: palette.accentText, fontSize: 11 }}>+{selectedAccounts.length - 3}</Text> : null}
        <ChevronDown size={15} color={selectedAccounts.length ? palette.accentText : colors.text} />
      </Pressable>
      {!loading && <Text numberOfLines={1} accessibilityLiveRegion="polite" style={{ flex: 1, minWidth: 82, textAlign: 'right', color: colors.muted, fontSize: 13 }}>{shown.length} transaction{shown.length === 1 ? '' : 's'}</Text>}
    </View>
    {loading && transactions.length === 0 ? <SkeletonRows count={7} cardColor={colors.card} borderColor={colors.border} />
      : shown.length === 0 && selectedAccounts.length > 0 ? <View style={{ alignItems: 'center', paddingVertical: 30 }}>
          <View style={{ width: 56, height: 56, borderRadius: 18, backgroundColor: palette.emeraldSoft, alignItems: 'center', justifyContent: 'center' }}><Landmark size={25} color={palette.accentText} /></View>
          <Text style={{ color: colors.text, fontSize: 15, fontWeight: '500', marginTop: 12 }}>No transactions for this account</Text>
          <Text style={{ color: colors.muted, fontSize: 13, marginTop: 4, textAlign: 'center' }}>Try another account or clear the filter.</Text>
          <Pressable onPress={() => setSelectedAccounts([])} accessibilityRole="button" accessibilityLabel="Clear account filter" style={{ minHeight: 44, paddingHorizontal: 18, borderRadius: 22, backgroundColor: palette.emeraldSoft, justifyContent: 'center', marginTop: 12 }}><Text style={{ color: palette.accentText, fontSize: 13, fontWeight: '500' }}>Clear filter</Text></Pressable>
        </View>
      : transactions.length === 0 ? <View><EmptyBlock title="No transactions yet" text="Add your first income or expense. Everything is saved on this device first." colors={colors} /><Pressable onPress={onAdd} accessibilityRole="button" style={{ minHeight: 44, justifyContent: 'center' }}><Text style={{ color: palette.accentText, fontWeight: '700', textAlign: 'center' }}>Add transaction</Text></Pressable></View>
      : shown.length === 0 ? <View><EmptyBlock title={query.trim() ? 'No results' : 'Nothing matches'} text={query.trim() ? `No transactions match "${query.trim()}" with the current filters.` : range ? `No transactions for ${formatSelection(range)} with the current filters. Try a wider date range or clear the filters.` : 'Try a different search or clear the filters.'} colors={colors} /><Pressable onPress={clearAll} accessibilityRole="button" style={{ minHeight: 44, justifyContent: 'center' }}><Text style={{ color: palette.accentText, fontWeight: '700', textAlign: 'center' }}>Clear filters</Text></Pressable></View>
      : (() => { let budget = limit; return groups.map((g) => {
        if (budget <= 0) return null;
        const items = g.items.slice(0, budget); budget -= items.length;
        return <View key={g.key} style={{ marginTop: 14 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8, paddingHorizontal: 2 }}>
            <Text style={{ ...typo.captionStrong, color: colors.muted }} accessibilityRole="header">{g.label}</Text>
            <Text style={{ ...typo.captionStrong, fontVariant: ['tabular-nums'], color: g.net.positive ? palette.incomeText : colors.muted }}>{g.net.text}</Text>
          </View>
          <View style={{ backgroundColor: colors.card, borderColor: colors.border, borderWidth: StyleSheet.hairlineWidth, borderRadius: 18, paddingHorizontal: 14, overflow: 'hidden' }}>
            {items.map((t, i) => <TransactionEntityRow key={t.id} tx={t} divider={i < g.items.length - 1} categoryIcon={iconOf.get(t.category.toLowerCase())} colors={colors}
              categoryColor={colorOf.get(t.category.toLowerCase()) ?? colors.muted} onOpen={onOpen} onRetry={onRetrySync} />)}
          </View>
        </View>; }); })()}
    {/* Room for the floating + button and the bottom navigation, so the last row can scroll clear of both. */}
    <View style={{ height: 88 }} />
    <Sheet visible={showCategories} onClose={() => setShowCategories(false)} title="Categories" colors={colors} compactHeader>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, paddingVertical: 8 }}>{chip(null, true)}{filterCategories.map((item) => chip(item, true))}</View>
    </Sheet>
    <Sheet visible={showAccounts} onClose={() => setShowAccounts(false)} title="Account" colors={colors} compactHeader
      footer={<View style={{ flexDirection: 'row', gap: 10 }}>
        <Pressable onPress={() => setAccountDraft([])} accessibilityRole="button" style={{ flex: 1, minHeight: 48, borderRadius: 24, backgroundColor: palette.emeraldSoft, alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: palette.accentText, fontSize: 15, fontWeight: '500' }}>Clear all</Text></Pressable>
        <Pressable onPress={() => { setSelectedAccounts(accountDraft); setShowAccounts(false); }} accessibilityRole="button" style={{ flex: 2, minHeight: 48, borderRadius: 24, backgroundColor: palette.purpleFill, alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: palette.onNavy, fontSize: 15, fontWeight: '500' }}>Apply</Text></Pressable>
      </View>}>
      <Text style={{ color: colors.muted, fontSize: 13, marginBottom: 8 }}>Show transactions paid from these accounts</Text>
      {[...accounts, null].map((account, index) => { const id = account?.id ?? CASH_ACCOUNT; const checked = accountDraft.includes(id); const n = perAccount.get(id) ?? 0; return <Pressable key={id} onPress={() => setAccountDraft((current) => toggleAccountDraft(current, id))} accessibilityRole="checkbox" accessibilityState={{ checked }} accessibilityLabel={`${account?.bank_name ?? 'Cash or other'}${account?.last4 ? ` ending ${account.last4}` : ''}, ${n} transactions`}
        style={{ flexDirection: 'row', alignItems: 'center', minHeight: 64, paddingVertical: 9, gap: 12, borderBottomWidth: index === accounts.length ? 0 : StyleSheet.hairlineWidth, borderBottomColor: colors.border }}>
        <BankLogo size={46} colors={colors} cash={!account} bankKey={account?.bank_key} name={account?.bank_name} whiteFallback />
        <View style={{ flex: 1, minWidth: 0 }}><Text style={{ color: colors.text, fontSize: 15, fontWeight: '500', flexWrap: 'wrap' }}>{account ? bankIdentity(account.bank_key, account.bank_name).name : 'Cash or other'}{account?.last4 ? <Text style={{ color: colors.muted, fontWeight: '400' }}> ··{account.last4}</Text> : null}</Text><Text style={{ color: colors.muted, fontSize: 12, marginTop: 3 }}>{n} transaction{n === 1 ? '' : 's'}</Text></View>
        <View style={{ width: 22, height: 22, borderRadius: 7, borderWidth: 1.5, borderColor: checked ? palette.purpleFill : palette.checkboxBorder, backgroundColor: checked ? palette.purpleFill : colors.card, alignItems: 'center', justifyContent: 'center' }}>
          {checked ? <Check size={16} strokeWidth={2.5} color={palette.onNavy} /> : null}
        </View>
      </Pressable>; })}
    </Sheet>
    <Sheet visible={showDates} onClose={() => setShowDates(false)} title="Filter by date" colors={colors} footer={<>
      <Button title="Apply" disabled={!draft.from || !draft.to} onPress={() => { if (draft.from && draft.to) { setRange({ from: draft.from, to: draft.to }); setShowDates(false); } }} />
      <Button title="Clear filter" kind="ghost" onPress={() => { setRange(null); setDraft(EMPTY_SELECTION); setShowDates(false); }} />
    </>}>
      {showDates && bucketRows === null ? <Text style={{ color: colors.muted, ...typo.caption, paddingVertical: 24, textAlign: 'center' }}>Loading calendar…</Text>
        : showDates ? <RangeCalendar months={months} marks={marks} selection={draft} today={today} colors={colors} onPick={pickDate} /> : null}
      <View style={{ marginTop: 10, minHeight: 44 }} accessibilityLiveRegion="polite">
        {draft.from && draft.to ? <>
          <Text style={{ ...typo.bodyStrong, color: colors.text }}>{formatSelection(draft, today)}</Text>
          <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={{ ...typo.caption, color: colors.muted }}>
            {summary.count} transaction{summary.count === 1 ? '' : 's'} · Spent <Text style={{ color: palette.expenseText, fontWeight: '700' }}>{formatPaise(summary.spentPaise)}</Text> · Received <Text style={{ color: palette.accentText, fontWeight: '700' }}>{formatPaise(summary.receivedPaise)}</Text>
          </Text>
        </> : <Text style={{ ...typo.caption, color: colors.muted }}>Tap a date for one day, then another date for a range. Works offline on data saved on this device.</Text>}
      </View>
    </Sheet>
  </View>;
}
