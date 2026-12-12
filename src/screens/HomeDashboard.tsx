import { ACCOUNT_BALANCE_EXPLANATION } from '../ui/profileDisplayModel';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { CircleAlert } from 'lucide-react-native';
import { AmountText, cardSurface, IconTile, StatusChip } from '../ui/display';
import { amountDisplay } from '../ui/displayModel';
import { flowProportions } from '../ui/dashboardModel';
import { BankLogo } from '../ui/BankLogo';
import { PayeeAvatar } from '../components/PayeeAvatar';
/**
 * Home dashboard (theme redesign). Presentation only: every figure comes from the existing calculations
 * (CashFlowSummary for the balance and monthly totals) and every action calls an existing flow
 * passed in by App. Colours come from the theme tokens, so the same components serve the dark and light themes.
 */
import { memo, useEffect, useState } from 'react';
import { Alert, Image, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { palette, radius, shade, space, tint } from '../../theme';
import { type } from '../../typography';
import {
  ArrowDownLeft, ArrowUpRight, Bell, CalendarDays, ChevronDown, ChevronRight, ChevronUp, Eye, EyeOff,
  FileChart, Info, Plus, Search, Sliders as SlidersHorizontal, TrendingUp, Users, WifiOff,
} from '../../icons';
import { Sheet, type Colors } from '../ui/common';
import { formatMinor } from '../ui/currency';
import type { CashFlowSummary } from '../services/cashFlowService';
import { listAccounts, summarizeAccounts, type AccountView, type AccountsTotal } from '../services/accountService';
import { onAccountDataChanged } from '../services/accountBalanceService';
import { getServiceDb } from '../services/transactionService';
import {
  DEFAULT_QUICK_ACCESS, QUICK_ACCESS_LABELS, QUICK_ACCESS_STORAGE_KEY, move, normalizeQuickAccess, serializeQuickAccess,
  setVisible, visibleShortcuts, type QuickAccessId, type QuickAccessItem,
} from '../services/quickAccess';

export const HIDE_BALANCE_STORAGE_KEY = 'velnora.home.hideBalance.v1';
const HIDDEN_AMOUNT = '••••••';

// ---------------------------------------------------------------------------------------------------------------- Header
export function HomeHeader({ initial, name, photoUri, reviewCount, colors, dark, onProfile, onSearch, onNotifications }: {
  initial: string; name?: string; photoUri?: string | null; reviewCount: number; colors: Colors; dark: boolean;
  onProfile: () => void; onSearch: () => void; onNotifications: () => void;
}) {
  const round = (pressed: boolean) => [s.headerBtn, { backgroundColor: pressed ? tint(palette.report, 0.16) : colors.card, borderColor: colors.border }];
  return <View style={s.header}>
    <Pressable onPress={onProfile} accessibilityRole="button" accessibilityLabel="Open profile" hitSlop={4}
      style={({ pressed }) => [s.avatar, { backgroundColor: colors.card, borderColor: colors.border, opacity: pressed ? 0.8 : 1 }]}>
      {photoUri ? <Image source={{ uri: photoUri }} style={{ width: '100%', height: '100%' }} accessibilityIgnoresInvertColors />
        : <PayeeAvatar name={name || initial} size={44} dark={dark} />}
    </Pressable>
    <View style={s.headerText}>
      <Text style={[type.overline, { color: palette.report }]}>VELNORA</Text>
      <Text style={{ fontSize: 20, fontWeight: '500', color: colors.text, marginTop: 2 }} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.85}>Home</Text>
    </View>
    <Pressable onPress={onSearch} accessibilityRole="button" accessibilityLabel="Search transactions" hitSlop={4} style={({ pressed }) => round(pressed)}>
      <Search color={colors.text} size={20} strokeWidth={2} />
    </Pressable>
    <Pressable onPress={onNotifications} hitSlop={4} style={({ pressed }) => round(pressed)} accessibilityRole="button"
      accessibilityLabel={reviewCount > 0 ? `Review queue, ${reviewCount} transaction${reviewCount === 1 ? '' : 's'} to review` : 'Review queue'}>
      <Bell color={colors.text} size={20} strokeWidth={2} />
      {reviewCount > 0 ? <View style={{ position: 'absolute', top: 5, right: 5, width: 8, height: 8, borderRadius: 4, backgroundColor: palette.report }} /> : null}
    </Pressable>
  </View>;
}

// ------------------------------------------------------------------------------------------------------- Offline status
/** Compact status line. Shown only in the existing offline condition (no invented "online" badge). */
export function SyncStatus({ offline, colors }: { offline: boolean; colors: Colors }) {
  if (!offline) return null;
  return <View style={s.status} accessibilityRole="text" accessibilityLiveRegion="polite">
    <WifiOff color={colors.muted} size={14} strokeWidth={2} />
    <Text style={[type.caption, { color: colors.muted, flex: 1 }]} numberOfLines={2}>
      <Text style={{ color: colors.text, fontWeight: '600' }}>Offline</Text> · Working from local data; sync resumes when you reconnect.
    </Text>
  </View>;
}

// ------------------------------------------------------------------------------------------------------ Recorded balance
/** The total of the account balances, re-read after any save (refreshKey) and whenever a balance or a tagged payment changes. */
type HomeAccounts = AccountsTotal & { list: AccountView[]; logos: AccountView[] };

export function useAccountsTotal(scope: string | null, refreshKey: unknown, active = true, allLogos = false): HomeAccounts | null {
  const [total, setTotal] = useState<{ scope: string | null; data: HomeAccounts } | null>(null);
  const [tick, setTick] = useState(0);
  useEffect(() => onAccountDataChanged(() => setTick((n) => n + 1)), []);
  useEffect(() => {
    if (!active) return;
    let live = true;
    let db; try { db = getServiceDb(); } catch { return; }
    listAccounts(db, scope).then((list) => { if (live) setTotal({ scope, data: { ...summarizeAccounts(list), list, logos: (allLogos ? list : list.filter((a) => a.balance?.reliable)).slice(0, 3) } }); }).catch(() => undefined);
    return () => { live = false; };
  }, [scope, refreshKey, tick, active, allLogos]);
  return total?.scope === scope ? total.data : null;
}

/**
 * The sum of the bank balances in Accounts & balances. Until a balance is entered there is nothing to add up, so the card
 * shows the ledger figure (income minus expenses recorded in Velnora) and invites the person to add their balances.
 */
export const RecordedBalanceCard = memo(function RecordedBalanceCard({ onHiddenChange, balancePaise, accounts, onOpenAccounts, colors, dark }: {
  onHiddenChange: (hidden: boolean) => void; balancePaise: number; accounts: HomeAccounts | null; onOpenAccounts: () => void; colors: Colors; dark: boolean;
}) {
  const [hidden, setHidden] = useState(false);
  useEffect(() => { AsyncStorage.getItem(HIDE_BALANCE_STORAGE_KEY).then((v) => { setHidden(v === '1'); onHiddenChange(v === '1'); }).catch(() => undefined); }, [onHiddenChange]);
  const toggle = () => {
    const next = !hidden;
    setHidden(next);
    onHiddenChange(next);
    AsyncStorage.setItem(HIDE_BALANCE_STORAGE_KEY, next ? '1' : '0').catch(() => undefined);
  };
  const fromAccounts = !!accounts && accounts.counted > 0;
  const explain = () => Alert.alert('Recorded balance', fromAccounts
    ? ACCOUNT_BALANCE_EXPLANATION
    : 'All income minus all expenses you have recorded in Velnora. Add your bank balances in Accounts & balances and this card shows their total instead.');
  const amount = hidden ? HIDDEN_AMOUNT : amountDisplay(fromAccounts ? accounts.totalPaise : balancePaise, 'plain').text;
  const missing = fromAccounts ? accounts.accounts - accounts.counted : 0;
  const caption = fromAccounts
    ? `Total of ${accounts.counted} bank account${accounts.counted === 1 ? '' : 's'}${missing ? ' · ' + missing + ' without a balance' : ''}`
    : 'Based on transactions recorded in Velnora.';
  const note = fromAccounts ? (accounts.estimated ? 'Estimated from your balances and payments since.' : 'From the balances you entered.') : 'Add your bank balances to see their total.';
  const white = palette.onNavy;
  const [size, setSize] = useState({ width: 0, height: 0 });
  return <View onLayout={({ nativeEvent: { layout: { width, height } } }) => setSize((old) => old.width === width && old.height === height ? old : { width, height })} style={[s.balance, { borderRadius: 24, overflow: 'hidden', backgroundColor: palette.purpleHeroStart, borderWidth: 0 }]}>
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
    <Svg width={size.width} height={size.height}>
      <Defs><LinearGradient id="recordedBalance" x1="0%" y1="0%" x2="100%" y2="100%">
        <Stop offset="0%" stopColor={dark ? shade(palette.purpleHeroStart, 0.25) : palette.purpleHeroStart} />
        <Stop offset="100%" stopColor={dark ? shade(palette.purpleFill, 0.25) : palette.purpleFill} />
      </LinearGradient></Defs>
      <Rect width={size.width} height={size.height} fill="url(#recordedBalance)" />
    </Svg>
    </View>
    <View style={s.balanceTop}>
      <Pressable onPress={explain} accessibilityRole="button" accessibilityLabel="What is the recorded balance?" style={[s.balanceTitle, { minHeight: 44 }]}>
        <Text style={{ color: white, fontSize: 13, fontWeight: '500' }}>Recorded balance</Text><Info color={white} size={16} />
      </Pressable>
      <Pressable onPress={toggle} accessibilityRole="button" accessibilityLabel={hidden ? 'Show balance' : 'Hide balance'} hitSlop={4}
        style={[s.eye, { width: 36, height: 36, borderRadius: 18, backgroundColor: tint(white, 0.08) }]}>
        {hidden ? <EyeOff color={white} size={18} /> : <Eye color={white} size={18} />}
      </Pressable>
    </View>
    <Text style={{ color: white, fontSize: 34, fontWeight: '500' }} numberOfLines={1} adjustsFontSizeToFit>{amount}</Text>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 8 }}>
      {fromAccounts && <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        {accounts.logos.map((bank, index) => <View key={bank.id} style={{ marginLeft: index ? -5 : 0 }}>
          <BankLogo bankKey={bank.bank_key} name={bank.bank_name} shape="circle" size={24} colors={colors} />
        </View>)}
        {accounts.counted > 3 && <Text style={{ color: white, fontSize: 12, marginLeft: 3 }}>+{accounts.counted - 3}</Text>}
      </View>}
      <Text style={{ color: white, fontSize: 12, flex: 1 }}>{caption}</Text>
    </View>
    <Pressable onPress={onOpenAccounts} accessibilityRole="button" accessibilityLabel={note + ' Open Accounts and balances'}
      style={[s.disclaimer, { minHeight: 44, borderRadius: 999, borderWidth: 0, backgroundColor: tint(white, 0.08) }]}>
      <Info color={white} size={14} /><Text style={{ color: white, fontSize: 12, flex: 1 }} numberOfLines={1}>{note}</Text>
      <ChevronRight color={white} size={15} />
    </Pressable>
  </View>;
});

export const MonthlySummary = memo(function MonthlySummary({ cashFlow, colors, onIncome, onExpenses, owedBackPaise = 0, onOwedBack, onInvestments }: { cashFlow: CashFlowSummary; colors: Colors; onIncome: () => void; onExpenses: () => void; owedBackPaise?: number; onOwedBack?: () => void; onInvestments?: () => void }) {
  const flow = flowProportions(cashFlow.monthIncomePaise, cashFlow.monthExpensePaise);
  return <View style={[cardSurface(colors), { padding: 14, gap: 10, marginTop: 12 }]}>
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
      <Text style={{ color: colors.text, fontSize: 15, fontWeight: '500' }}>This month</Text>
      <Text style={{ color: colors.muted, fontSize: 12 }}>Net <AmountText colors={colors} paise={cashFlow.netPaise} /></Text>
    </View>
    <View style={{ flexDirection: 'row', gap: 12 }}>
      <FlowColumn label="Income" paise={cashFlow.monthIncomePaise} colors={colors} onPress={onIncome} />
      <FlowColumn label="Spent" paise={-cashFlow.monthExpensePaise} colors={colors} onPress={onExpenses} />
    </View>
    {cashFlow.monthRefundPaise > 0 && <Text style={{ color: colors.muted, fontSize: 12 }}>Net includes {formatMinor(cashFlow.monthRefundPaise)} in refunds.</Text>}
    {flow && <View style={{ flexDirection: 'row', height: 6, gap: 3 }}>
      {flow.income > 0 && <View style={{ flex: flow.income, backgroundColor: palette.income, borderRadius: 3 }} />}
      {flow.spent > 0 && <View style={{ flex: flow.spent, backgroundColor: palette.report, borderRadius: 3 }} />}
    </View>}
    {(cashFlow.monthInvestedPaise > 0 || (owedBackPaise > 0 && onOwedBack)) && <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
      {cashFlow.monthInvestedPaise > 0 && <StatusChip tone="investment" colors={colors} onPress={onInvestments}
        label={formatMinor(cashFlow.monthInvestedPaise) + ' invested'} icon={<TrendingUp size={14} color={palette.investmentText} />} />}
      {owedBackPaise > 0 && onOwedBack && <StatusChip tone="accent" colors={colors} onPress={onOwedBack} label={formatMinor(owedBackPaise) + ' owed back by friends'} />}
    </View>}
  </View>;
});

function FlowColumn({ label, paise, colors, onPress }: { label: 'Income' | 'Spent'; paise: number; colors: Colors; onPress: () => void }) {
  const income = label === 'Income';
  const color = income ? palette.incomeText : colors.muted;
  const Icon = income ? ArrowDownLeft : ArrowUpRight;
  return <Pressable onPress={onPress} accessibilityRole="button" style={{ flex: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
    <IconTile color={color} size={30}><Icon size={16} color={color} /></IconTile>
    <View style={{ flex: 1 }}><Text style={{ color: colors.muted, fontSize: 12 }}>{label}</Text><AmountText paise={paise} colors={colors} style={{ fontSize: 16 }} /></View>
  </Pressable>;
}

export const NeedsReviewBanner = memo(function NeedsReviewBanner({ paise, onReview }: { paise: number; onReview: () => void }) {
  if (paise <= 0) return null;
  return <View style={{ backgroundColor: tint(palette.amber, 0.14), borderRadius: 16, marginTop: 8, paddingHorizontal: 10, paddingVertical: 4, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
    <CircleAlert color={palette.amber} size={18} />
    <Text style={{ color: palette.amber, fontSize: 13, flex: 1 }}>{formatMinor(paise)} of this month's spending is detected but not yet confirmed</Text>
    <Pressable onPress={onReview} accessibilityRole="button" style={{ minWidth: 44, minHeight: 44, justifyContent: 'center' }}>
      <Text style={{ color: palette.amber, fontSize: 13, fontWeight: '500' }}>Review</Text>
    </Pressable>
  </View>;
});

// ------------------------------------------------------------------------------------------------------------ Quick Access
const QUICK_ICON: Record<QuickAccessId, typeof Plus> = { add: Plus, split: Users, expected: CalendarDays, report: FileChart, investments: TrendingUp };
/** Shortcut captions can be shorter than their Customize labels. */
const TILE_LABEL: Record<QuickAccessId, string> = {
  add: 'Add transaction', split: 'Split', expected: 'Expected', report: 'Reports', investments: 'Investments',
};
const quickColor = (id: QuickAccessId): string => id === 'report' ? palette.amber : id === 'expected' ? palette.incomeText : id === 'investments' ? palette.investmentText : palette.report;
/** Up to four tiles share the row; with more, the row scrolls sideways so no label is squeezed. */
const MAX_TILES_IN_ROW = 4;

function QuickAccessTile({ id, colors, onPress, fixed }: { id: QuickAccessId; colors: Colors; onPress: () => void; fixed?: boolean }) {
  const Icon = QUICK_ICON[id];
  const color = quickColor(id);
  return <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={QUICK_ACCESS_LABELS[id]} android_ripple={{ color: tint(color, 0.14), borderless: false }}
    style={({ pressed }) => [s.tile, fixed && s.tileFixed, { backgroundColor: 'transparent', borderWidth: 0, opacity: pressed ? 0.88 : 1, transform: [{ scale: pressed ? 0.97 : 1 }] }]}>
    <View style={[s.tileIcon, { width: 54, height: 54, borderRadius: 27, backgroundColor: tint(color, 0.16) }]}><Icon color={color} size={20} strokeWidth={2} /></View>
    <Text style={[s.tileLabel, { color: colors.text }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>{TILE_LABEL[id]}</Text>
  </Pressable>;
}

export const QuickAccessSection = memo(function QuickAccessSection({ colors, onAction }: { colors: Colors; onAction: (id: QuickAccessId) => void }) {
  const [items, setItems] = useState<QuickAccessItem[]>(() => DEFAULT_QUICK_ACCESS.map((i) => ({ ...i })));
  const [editing, setEditing] = useState(false);
  useEffect(() => { AsyncStorage.getItem(QUICK_ACCESS_STORAGE_KEY).then((v) => { if (v) setItems(normalizeQuickAccess(v)); }).catch(() => undefined); }, []);
  const save = (next: QuickAccessItem[]) => { setItems(next); AsyncStorage.setItem(QUICK_ACCESS_STORAGE_KEY, serializeQuickAccess(next)).catch(() => undefined); };
  const shown = visibleShortcuts(items);
  return <View>
    <View style={s.sectionHead}>
      <Text style={{ color: colors.text, fontSize: 15, fontWeight: '500' }}>Quick access</Text>
      <Pressable onPress={() => setEditing(true)} accessibilityRole="button" accessibilityLabel="Customize quick access" hitSlop={8} style={s.customize}>
        <SlidersHorizontal color={palette.report} size={16} strokeWidth={2} />
        <Text style={[type.captionStrong, { color: palette.report }]}>Customize</Text>
      </Pressable>
    </View>
    {shown.length > MAX_TILES_IN_ROW
      ? <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={s.tiles}>{shown.map((id) => <QuickAccessTile key={id} id={id} fixed colors={colors} onPress={() => onAction(id)} />)}</ScrollView>
      : shown.length ? <View style={s.tiles}>{shown.map((id) => <QuickAccessTile key={id} id={id} colors={colors} onPress={() => onAction(id)} />)}</View>
      : <Pressable onPress={() => setEditing(true)} style={[s.emptyTiles, { borderColor: colors.border }]} accessibilityRole="button">
        <Text style={[type.caption, { color: colors.muted }]}>All shortcuts are hidden. Tap to choose which ones to show.</Text>
      </Pressable>}
    <Sheet visible={editing} onClose={() => setEditing(false)} title="Customize quick access" colors={colors}>
      <Text style={[type.caption, { color: colors.muted, marginBottom: space.md }]}>Choose which shortcuts appear on Home and their order. Saved on this device.</Text>
      {items.map((item, i) => {
        const Icon = QUICK_ICON[item.id]; const color = quickColor(item.id);
        return <View key={item.id} style={[s.editRow, { borderBottomColor: colors.border, borderBottomWidth: i === items.length - 1 ? 0 : 1 }]}>
          <View style={[s.tileIcon, { width: 36, height: 36, backgroundColor: tint(color, 0.16) }]}><Icon color={color} size={18} strokeWidth={2} /></View>
          <Text style={[type.bodyStrong, { color: colors.text, flex: 1 }]}>{QUICK_ACCESS_LABELS[item.id]}</Text>
          <Pressable onPress={() => save(move(items, item.id, -1))} disabled={i === 0} hitSlop={6} accessibilityRole="button" accessibilityLabel={`Move ${QUICK_ACCESS_LABELS[item.id]} up`} style={[s.moveBtn, { opacity: i === 0 ? 0.3 : 1 }]}>
            <ChevronUp color={colors.text} size={18} />
          </Pressable>
          <Pressable onPress={() => save(move(items, item.id, 1))} disabled={i === items.length - 1} hitSlop={6} accessibilityRole="button" accessibilityLabel={`Move ${QUICK_ACCESS_LABELS[item.id]} down`} style={[s.moveBtn, { opacity: i === items.length - 1 ? 0.3 : 1 }]}>
            <ChevronDown color={colors.text} size={18} />
          </Pressable>
          <Switch value={item.visible} onValueChange={(v) => save(setVisible(items, item.id, v))} accessibilityLabel={`Show ${QUICK_ACCESS_LABELS[item.id]}`}
            trackColor={{ true: tint(palette.report, 0.55), false: colors.border }} thumbColor={item.visible ? palette.report : colors.muted} />
        </View>;
      })}
      <Pressable onPress={() => save(DEFAULT_QUICK_ACCESS.map((x) => ({ ...x })))} accessibilityRole="button" style={{ marginTop: space.lg, alignSelf: 'flex-start' }}>
        <Text style={[type.link, { color: palette.report }]}>Reset to default</Text>
      </Pressable>
    </Sheet>
  </View>;
});

const s = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: space.md, marginBottom: space.md },
  avatar: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center', borderWidth: 1, overflow: 'hidden' },
  headerText: { flex: 1, minWidth: 0 },
  headerBtn: { width: 40, height: 40, borderRadius: 20, borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
  status: { flexDirection: 'row', alignItems: 'center', gap: 6, marginBottom: space.md },
  balance: { borderRadius: radius.xl, borderWidth: 1, padding: space.xl, overflow: 'hidden' },
  balanceTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  balanceTitle: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 32 },
  eye: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
  disclaimer: { flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', marginTop: space.md, paddingHorizontal: 10, paddingVertical: 6, borderRadius: radius.pill, borderWidth: 1 },
  sectionHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginTop: space.xxl, marginBottom: space.md },
  customize: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44 },
  tiles: { flexDirection: 'row', gap: 10 },
  tile: { flex: 1, minWidth: 0, minHeight: 80, borderRadius: radius.lg, borderWidth: 1, paddingVertical: 6, paddingHorizontal: 2, alignItems: 'center', justifyContent: 'flex-start', gap: 9, overflow: 'hidden' },
  tileFixed: { flex: 0, width: 78 },
  tileIcon: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
  tileLabel: { ...type.captionStrong, textAlign: 'center' },
  emptyTiles: { borderWidth: 1, borderStyle: 'dashed', borderRadius: radius.lg, padding: space.lg },
  editRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10 },
  moveBtn: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
});
