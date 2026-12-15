import { displayCategory, reservedCategories } from '../ui/transactionPresentation';
import { toTitleCase } from '../utils/format';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useProgressiveCount } from '../ui/perf';
import { SkeletonRows } from '../ui/motion';
import { palette, radius, tint } from '../../theme';
import { typo } from '../../typography';
import { CalendarDays, CATEGORY_ICON_MAP, CloudOff, WifiOff, X } from '../../icons';
import { Button, EmptyBlock, SearchField, Sheet, formatPaise, type Colors } from '../ui/common';
import { RangeCalendar } from '../ui/RangeCalendar';
import { inDateRange, localYmd } from '../services/dateUtils';
import { EMPTY_SELECTION, foldBuckets, formatSelection, loadDayBuckets, monthsBack, oldestDay, selectDate, summarizeSelection, type BucketRow, type DateSelection } from '../services/calendarMarks';
import { getServiceDb } from '../services/transactionService';
import { TransactionEntityRow } from '../components/TransactionRow';
import { dayHeader, dayKey, dayNetLabel, dayNetPaise } from '../components/transactionRowModel';
import { categoryLabel } from '../utils/format';
import type { CategoryView } from '../services/categoryService';
import type { TransactionEntity } from '../db/types';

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
  const q = f.query.trim().toLowerCase();
  return items.filter((t) =>
    !t.deleted_at &&
    (f.type === 'all' || t.direction === f.type) &&
    (!f.category || displayCategory(t).toLowerCase() === f.category.toLowerCase()) &&
    inDateRange(t.transaction_date, f.from, f.to) &&
    (!q || toTitleCase(t.counterparty).toLowerCase().includes(q) || (t.description ?? '').toLowerCase().includes(q) || displayCategory(t).toLowerCase().includes(q)));
}


export function TransactionsView({ transactions, scope = null, categories, colors, loading, online, onOpen, onAdd, onRetrySync, initialCategory, initialRange, initialType = 'all', dateRequest = 0, searchRequest, onHeaderState }: {
  transactions: TransactionEntity[];
  /** Signed-in user id, or null for guest data; scopes the calendar's day marks. */
  scope?: string | null; categories: CategoryView[]; colors: Colors; loading: boolean; online: boolean;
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
  const [type, setType] = useState<'all' | 'income' | 'expense'>(initialType);
  const [category, setCategory] = useState<string | null>(initialCategory ?? null);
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
  const shown = useMemo(() => filterTransactions(transactions, { type, category, query, from: range?.from, to: range?.to }), [transactions, type, category, query, range]);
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
  const limit = useProgressiveCount(shown.length, `${type}|${category ?? ''}|${query}|${range?.from ?? ''}|${range?.to ?? ''}|${transactions.length}`);
  // The category strip follows the selected transaction type and shows only
  // categories that have transactions in that type.
  const filterCategories = useMemo(() => {
    const used = transactions.filter((t) => !t.deleted_at && (type === 'all' || t.direction === type)).map(displayCategory);
    return [...new Map(used.map((name) => [name.toLowerCase(), name])).values()]
      .sort((a, b) => a.localeCompare(b));
  }, [transactions, type]);
  const filterIcons = useMemo(() => new Map(categories.map((c) => [c.name.toLowerCase(), c.icon])), [categories]);
  const categoryChip = (name: string | null) => {
    const active = name ? category?.toLowerCase() === name.toLowerCase() : !category;
    const shownName = name ? categoryLabel(name) : 'All';
    const savedIcon = name ? filterIcons.get(name.toLowerCase()) : null;
    const fallbackIcon = name === reservedCategories.investment.name ? reservedCategories.investment.icon
      : name === reservedCategories.card_bill.name ? reservedCategories.card_bill.icon : 'Tag';
    const iconKey = !name ? '' : name.toLowerCase() === 'electronics' ? 'Laptop'
      : (savedIcon ?? fallbackIcon).split(/[-_\s]+/).map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join('');
    const Icon = name ? CATEGORY_ICON_MAP[iconKey] ?? CATEGORY_ICON_MAP.Tag : null;
    return <Pressable key={name ?? 'all'} accessibilityRole="button" accessibilityLabel={`${shownName} category`} accessibilityState={{ selected: active }}
      onPress={() => setCategory(name)} style={({ pressed }) => ({ minHeight: 40, flexDirection: 'row', alignItems: 'center', gap: 9,
        paddingHorizontal: 16, borderRadius: 9, borderWidth: 1,
        borderColor: active ? colors.muted : colors.border, backgroundColor: colors.card,
        opacity: pressed ? 0.75 : 1 })}>
      {Icon && <Icon size={19} strokeWidth={2} color={colorOf.get(name!.toLowerCase()) ?? (name?.toLowerCase() === 'electronics' ? '#3B82F6' : palette.purpleFill)} />}
      <Text style={{ color: colors.text, fontSize: 15, lineHeight: 21, fontWeight: active ? '600' : '400' }}>{shownName}</Text>
    </Pressable>;
  };

  const filtersActive = type !== 'all' || !!category || !!range || !!query.trim();
  const clearAll = () => { setType('all'); setCategory(null); setRange(null); setQuery(''); };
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
      {TYPES.map(([k, label]) => { const on = type === k; return <Pressable key={k} onPress={() => { setType(k); setCategory(null); }} accessibilityRole="tab" accessibilityState={{ selected: on }} accessibilityLabel={label}
        style={{ flex: 1, minHeight: 40, borderRadius: radius.pill, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? colors.card : 'transparent' }}>
        <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: on ? '600' : '500', color: on ? palette.accentText : colors.muted }}>{label}</Text></Pressable>; })}
    </View>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} style={{ marginBottom: 8 }} keyboardShouldPersistTaps="handled" contentContainerStyle={{ gap: 8 }}>
      {categoryChip(null)}
      {filterCategories.map(categoryChip)}
    </ScrollView>
    {!loading && transactions.length > 0 ? <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', minHeight: 32 }}>
      <Text style={{ fontSize: 14, lineHeight: 20, fontWeight: '400', color: colors.muted }} accessibilityLiveRegion="polite">{shown.length} transaction{shown.length === 1 ? '' : 's'}{filtersActive ? ' (filtered)' : ''}</Text>
      {filtersActive ? <Pressable onPress={clearAll} accessibilityRole="button" accessibilityLabel="Clear all filters and search" hitSlop={8} style={{ minHeight: 32, justifyContent: 'center' }}><Text style={{ ...typo.link, color: palette.accentText }}>Clear all</Text></Pressable> : null}
    </View> : null}
    {loading && transactions.length === 0 ? <SkeletonRows count={7} cardColor={colors.card} borderColor={colors.border} />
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
