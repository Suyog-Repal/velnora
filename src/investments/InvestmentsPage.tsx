/**
 * Investments (Quick Access > Investments, or Profile > Investments): recurring investment plans, kept on this device
 * only. Reminders and balance checks run natively (see alarmMirror.ts); this page edits plans and shows their status.
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, Text, View } from 'react-native';
import { palette, radius, space, tint } from '../../theme';
import { type } from '../../typography';
import { Archive, CircleAlert, Pause, Pencil, Play, Plus, Trash, TrendingUp } from '../../icons';
import { Button, Chip, Input, Labeled, Segmented, Sheet, formatPaise, readableOn, type Colors } from '../ui/common';
import { useAnimateNext } from '../ui/rows';
import { BankLogo } from '../ui/BankLogo';
import { DateField } from '../ui/CalendarDatePicker';
import { TimeField } from '../ui/TimePicker';
import { FullPage } from '../screens/SettingsPages';
import { getServiceDb } from '../services/transactionService';
import { accountLabel, listAccounts, type AccountView } from '../services/accountService';
import { currentBalance, getStaleHours, type BalanceView } from '../services/accountBalanceService';
import { activeCurrency } from '../ui/currency';
import { investReminders } from '../../sms';
import { moneyFormatFor } from './alarmMirror';
import { balanceLineFor, describeCheck, type BalanceLine, type InvestCheckLogEntry } from './reminderStatus';
import { RemindersSection } from './RemindersSection';
import { PlanTxnSection, TxnFormSheet, type TxnTarget } from './InvestmentTxnUi';
import { showToast } from '../ui/Toast';
import { InsightsView } from './InsightsView';
import { InvestCalendar } from './InvestCalendar';
import { calendarMonth, loadInvestData, monthPeriod, monthlySeries, type InvestData } from './analytics';
import { onInvestmentTxnsChanged, reconcileLinkedEntries, summarizeTxns } from './txnService';
import { formatDisplayDate, formatDisplayTime, localYmd, parseYmd, type Ymd } from '../services/dateUtils';
import { parseMoneyToPaise, paiseToInput } from '../services/splitDraft';
import { describeSchedule, relativeDayLabel, WEEKDAY_NAMES } from './schedule';
import {
  PlanError, archivePlan, createPlan, deletePlan, getPlanEvents, listPlanViews, pausePlan, restorePlan, resumePlan, updatePlan,
  type PlanState, type PlanView,
} from './planService';
import {
  CHECK_MODES, FREQUENCY_LABELS, INVESTMENT_TYPES, PLATFORMS, platformLabel, typeLabel,
  type CheckMode, type Frequency, type InvestmentPlan, type PlanEvent, type PlanInput, type PlatformId,
} from './types';

const STATE_LABEL: Record<PlanState, string> = { active: 'Active', paused: 'Paused', completed: 'Completed', archived: 'Archived' };
const stateColor = (s: PlanState, colors: Colors) => (s === 'active' ? palette.accentText : s === 'paused' ? palette.warning : colors.muted);
const EVENT_LABEL: Record<PlanEvent['kind'], string> = {
  created: 'Created', edited: 'Edited', paused: 'Paused', resumed: 'Resumed', archived: 'Archived', restored: 'Restored (paused)', completed: 'Completed', deleted: 'Deleted',
};
const errorText = (e: unknown) => (e instanceof PlanError ? e.message : 'Something went wrong. Please try again.');

type Editing = { plan: InvestmentPlan | null } | null;

export function InvestmentsPage({ visible, scope, colors, onClose, onOpenAccounts }: {
  visible: boolean; scope: string | null; colors: Colors; onClose: () => void; /** Closes this page and opens Accounts (to add a funding account). */ onOpenAccounts: () => void;
}) {
  const [views, setViews] = useState<PlanView[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [editing, setEditing] = useState<Editing>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [showArchived, setShowArchived] = useState(false);
  const [balances, setBalances] = useState<Record<string, BalanceView | null>>({});
  const [staleHours, setStaleHours] = useState(48);
  const [refreshKey, setRefreshKey] = useState(0);
  const [tab, setTab] = useState<'plans' | 'insights' | 'calendar'>('plans');
  const [data, setData] = useState<InvestData | null>(null);
  const [accountNames, setAccountNames] = useState<Map<string, string>>(new Map());
  const animate = useAnimateNext();

  const load = useCallback(async () => {
    try {
      const db = getServiceDb();
      // Linked entries first follow any edit or delete of their bank payment.
      await reconcileLinkedEntries(db, scope).catch(() => undefined);
      const list = await listPlanViews(db, scope, new Date(), { includeArchived: true });
      const map: Record<string, BalanceView | null> = {};
      for (const v of list) if (v.account && !(v.account.id in map)) map[v.account.id] = await currentBalance(db, scope, v.account.id);
      setStaleHours(await getStaleHours(db));
      setData(await loadInvestData(db, scope));
      setAccountNames(new Map((await listAccounts(db, scope, new Date(), { includeArchived: true })).map((a) => [a.id, accountLabel(a)])));
      setBalances(map); setViews(list); setLoadError(false); setRefreshKey((k) => k + 1);
    } catch { setLoadError(true); }
  }, [scope]);
  useEffect(() => { if (visible) { setViews(null); void load(); } else { setEditing(null); setOpenId(null); setTab('plans'); } }, [visible, load]);
  // Recorded transactions change the totals, insights and calendar.
  useEffect(() => (visible ? onInvestmentTxnsChanged(() => { void load(); }) : undefined), [visible, load]);

  const current = (views ?? []).filter((v) => v.state !== 'archived');
  const archived = (views ?? []).filter((v) => v.state === 'archived');
  const active = current.filter((v) => v.state === 'active');
  const opened = (views ?? []).find((v) => v.plan.id === openId) ?? null;
  const today = localYmd(new Date());
  const money = moneyFormatFor(activeCurrency());
  const totals = useMemo(() => summarizeTxns(data?.txns ?? []), [data]);
  const lineFor = (v: PlanView) => balanceLineFor(v, views ?? [], v.account ? balances[v.account.id] ?? null : null, staleHours, money, new Date());

  return <FullPage visible={visible} onClose={onClose} colors={colors} title="Investments" closeLabel="Close investments">
    {loadError ? <View style={{ alignItems: 'center', paddingVertical: 40, gap: 12 }}>
      <CircleAlert color={palette.warning} size={28} />
      <Text style={{ color: colors.text, ...type.bodyStrong }}>Couldn’t load your plans</Text>
      <Button title="Try again" kind="ghost" onPress={() => void load()} />
    </View>
    : views === null ? <ActivityIndicator color={palette.emerald} style={{ marginTop: 40 }} />
    : <>
      <View accessibilityRole="tablist" style={{ flexDirection: 'row', borderBottomWidth: 1, borderColor: colors.border, marginBottom: space.lg }}>
        {([['plans', 'Plans'], ['insights', 'Insights'], ['calendar', 'Calendar']] as const).map(([key, label]) => (
          <Pressable key={key} accessibilityRole="tab" accessibilityState={{ selected: tab === key }}
            onPress={() => { animate(); setTab(key); }}
            style={{ flex: 1, minHeight: 48, alignItems: 'center', justifyContent: 'center', borderBottomWidth: 3, borderBottomColor: tab === key ? palette.accentText : 'transparent' }}>
            <Text style={{ color: tab === key ? palette.accentText : colors.muted, ...type.bodyStrong }}>{label}</Text>
          </Pressable>
        ))}
      </View>

      {tab === 'insights' && data ? <InsightsView data={data} accounts={accountNames} today={today} colors={colors} />
      : tab === 'calendar' && data ? <InvestCalendar data={data} today={today} colors={colors} onOpenPlan={setOpenId} />
      : <>

      {data ? <PlansSummary data={data} total={totals.contributedPaise} today={today} /> : null}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: space.sm, marginTop: space.lg }}>
        <Text style={{ color: colors.text, ...type.heading, flex: 1 }}>Your plans</Text>
        <Pressable accessibilityRole="button" onPress={() => setEditing({ plan: null })}
          style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, opacity: pressed ? 0.65 : 1 })}>
          <Plus size={18} color={palette.accentText} />
          <Text style={{ color: palette.accentText, ...type.bodyStrong }}>Add plan</Text>
        </Pressable>
      </View>

      {!current.length ? <View style={{ alignItems: 'center', borderRadius: radius.lg, borderWidth: 1, borderStyle: 'dashed', borderColor: colors.border, padding: 24, marginTop: space.lg }}>
        <View style={{ width: 52, height: 52, borderRadius: 26, backgroundColor: tint(palette.emerald, 0.16), alignItems: 'center', justifyContent: 'center' }}><TrendingUp color={palette.emerald} size={24} /></View>
        <Text style={{ color: colors.text, ...type.cardTitle, marginTop: space.md }}>No investment plans yet</Text>
        <Text style={{ color: colors.muted, textAlign: 'center', marginTop: 6 }}>Add a SIP or other recurring investment: how much, how often, and which bank account pays for it.</Text>
      </View> : <View style={{ marginTop: space.lg, gap: space.md }}>
        {current.map((v) => <PlanCard key={v.plan.id} view={v} line={lineFor(v)} colors={colors} onPress={() => setOpenId(v.plan.id)} />)}
      </View>}

      {current.length ? <RemindersSection scope={scope} colors={colors} hasActivePlans={active.length > 0} refreshKey={refreshKey} /> : null}

      {archived.length ? <View style={{ marginTop: space.xl }}>
        <Pressable onPress={() => { animate(); setShowArchived((s) => !s); }} accessibilityRole="button" style={{ minHeight: 44, justifyContent: 'center' }}>
          <Text style={{ color: palette.accentText, ...type.bodyStrong }}>{showArchived ? 'Hide' : 'Show'} archived ({archived.length})</Text>
        </Pressable>
        {showArchived ? <View style={{ gap: space.md }}>{archived.map((v) => <PlanCard key={v.plan.id} view={v} line={null} colors={colors} onPress={() => setOpenId(v.plan.id)} />)}</View> : null}
      </View> : null}
      </>}
    </>}

    <Text style={{ color: colors.muted, ...type.caption, marginTop: space.lg }}>Investment records are stored on this device.</Text>

    <PlanDetailSheet view={opened} scope={scope} colors={colors} today={today} onClose={() => setOpenId(null)} onChanged={load}
      onEdit={(plan) => { setOpenId(null); setEditing({ plan }); }} />
    <PlanEditorSheet editing={editing} scope={scope} colors={colors} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void load(); }}
      onOpenAccounts={() => { setEditing(null); onOpenAccounts(); }} />
  </FullPage>;
}

function StateBadge({ state, colors }: { state: PlanState; colors: Colors }) {
  const color = stateColor(state, colors);
  return <View style={{ borderRadius: radius.pill, borderWidth: 1, borderColor: `${color}66`, backgroundColor: `${color}1A`, paddingHorizontal: 8, paddingVertical: 2 }}>
    <Text style={{ color, ...type.captionStrong }}>{STATE_LABEL[state]}</Text>
  </View>;
}

function FundingLine({ view, colors }: { view: PlanView; colors: Colors }) {
  if (view.funding === 'missing') return <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}><CircleAlert color={palette.warning} size={14} /><Text style={{ color: palette.warning, ...type.caption }}>Funding account missing: edit the plan to choose one</Text></View>;
  const a = view.account!;
  return <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
    <BankLogo bankKey={a.bank_key} name={a.bank_name} size={22} colors={colors} />
    <Text style={{ color: colors.muted, ...type.caption, flexShrink: 1 }} numberOfLines={1}>{accountLabel(a)}{view.funding === 'archived' ? ' (archived)' : ''}</Text>
  </View>;
}

const LINE_COLOR: Record<BalanceLine['state'], (c: Colors) => string> = {
  enough: () => palette.accentText, low: () => palette.expenseText, unknown: () => palette.warning, no_account: () => palette.warning, not_checked: (c) => c.muted,
};

function BalanceLineText({ line, colors }: { line: BalanceLine | null; colors: Colors }) {
  if (!line) return null;
  return <Text style={{ color: LINE_COLOR[line.state](colors), ...type.caption }}>{line.text}</Text>;
}

function PlanCard({ view, line, colors, onPress }: { view: PlanView; line: BalanceLine | null; colors: Colors; onPress: () => void }) {
  const p = view.plan;
  return <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${p.name}, ${formatPaise(p.amount_paise)}, ${STATE_LABEL[view.state]}`}
    style={({ pressed }) => ({ borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, padding: space.lg, gap: 8, opacity: pressed ? 0.88 : 1 })}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <View style={{ width: 40, height: 40, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', backgroundColor: tint(palette.accentText, 0.13) }}>
        <TrendingUp size={20} color={palette.accentText} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text style={{ color: colors.text, ...type.cardTitle }} numberOfLines={1}>{p.name}</Text>
        <Text style={{ color: colors.muted, ...type.caption, marginTop: 2 }} numberOfLines={1}>
          {FREQUENCY_LABELS[p.frequency]}{view.next ? ' · ' + formatDisplayDate(view.next.date) : ''}
        </Text>
      </View>
      <Text style={{ color: colors.text, ...type.amountSm }}>{formatPaise(p.amount_paise)}</Text>
    </View>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
      <StateBadge state={view.state} colors={colors} />
      <Text style={{ color: colors.muted, ...type.caption, flexShrink: 1 }}>{typeLabel(p.investment_type)} · {platformLabel(p)}</Text>
    </View>
    <BalanceLineText line={line} colors={colors} />
    <FundingLine view={view} colors={colors} />
  </Pressable>;
}

// ───────────────────────── detail ─────────────────────────

function PlansSummary({ data, total, today }: { data: InvestData; total: number; today: Ymd }) {
  const date = parseYmd(today)!;
  const days = calendarMonth(data, date.year, date.month0, today);
  const planned = [...days.values()].flatMap((day) => day.scheduled)
    .filter((event) => event.status === 'upcoming')
    .reduce((sum, event) => sum + event.amountPaise, 0);
  const firstMonth = new Date(date.year, date.month0 - 5, 1);
  const series = monthlySeries(data.txns, { from: localYmd(firstMonth), to: monthPeriod(today.slice(0, 7)).to });
  const max = Math.max(1, ...series.map((bucket) => bucket.contributedPaise));

  return <View style={{ backgroundColor: '#351641', borderRadius: radius.lg, padding: space.lg, flexDirection: 'row', alignItems: 'center', gap: space.sm }}>
    <View style={{ flex: 1 }}>
      <Text style={{ color: '#F0DDF7', ...type.body }}>Recorded contributions</Text>
      <Text adjustsFontSizeToFit numberOfLines={1} style={{ color: '#FFFFFF', ...type.display, marginVertical: 4 }}>{formatPaise(total)}</Text>
      <Text style={{ color: '#F0DDF7', ...type.caption }}>{formatPaise(planned)} upcoming this month</Text>
    </View>
    {series.some((bucket) => bucket.contributedPaise > 0) ? <View accessible={false} importantForAccessibility="no-hide-descendants"
      style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 4, height: 56 }}>
      {series.map((bucket) => <View key={bucket.month} style={{
        width: 9, height: Math.max(2, 56 * bucket.contributedPaise / max),
        backgroundColor: bucket.contributedPaise ? '#C6A4FF' : '#765587', borderRadius: 3,
      }} />)}
    </View> : null}
  </View>;
}

function DetailRow({ label, value, colors }: { label: string; value: string; colors: Colors }) {
  return <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.border }}>
    <Text style={{ color: colors.muted, ...type.body }}>{label}</Text>
    <Text style={{ color: colors.text, ...type.bodyStrong, flexShrink: 1, textAlign: 'right' }}>{value}</Text>
  </View>;
}

function PlanDetailSheet({ view, scope, colors, today, onClose, onChanged, onEdit }: {
  view: PlanView | null; scope: string | null; colors: Colors; today: Ymd; onClose: () => void; onChanged: () => Promise<void>; onEdit: (plan: InvestmentPlan) => void;
}) {
  const [events, setEvents] = useState<PlanEvent[]>([]);
  const [checks, setChecks] = useState<InvestCheckLogEntry[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [txnTarget, setTxnTarget] = useState<TxnTarget>(null);
  const [txnKey, setTxnKey] = useState(0);
  const id = view?.plan.id;
  useEffect(() => {
    setError('');
    if (id) void getPlanEvents(getServiceDb(), scope, id).then(setEvents).catch(() => setEvents([]));
    if (id) void investReminders.recentChecks(id, 10).then(setChecks).catch(() => setChecks([]));
  }, [id, scope, view?.plan.updated_at]);
  if (!view) return <Sheet visible={false} onClose={onClose} title="" colors={colors}><View /></Sheet>;
  const p = view.plan;
  const run = async (task: () => Promise<unknown>, close = false) => {
    setBusy(true); setError('');
    try { await task(); await onChanged(); if (close) onClose(); }
    catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  };
  const db = getServiceDb();
  const confirmDelete = () => Alert.alert('Delete this plan?', 'It disappears from your plans and its reminders stop. Its history is kept on this device.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: () => void run(() => deletePlan(db, scope, p.id), true) },
  ]);

  return <><Sheet visible onClose={onClose} title={p.name} colors={colors}
    headerAction={view.state !== 'archived' ? <Pressable onPress={() => onEdit(p)} hitSlop={10} accessibilityRole="button" accessibilityLabel="Edit plan"
      style={{ width: 36, height: 36, borderRadius: 18, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' }}><Pencil color={colors.muted} size={16} /></Pressable> : undefined}>
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: space.md }}>
      <Text style={{ color: colors.text, ...type.amountMd }}>{formatPaise(p.amount_paise)}</Text>
      <StateBadge state={view.state} colors={colors} />
    </View>
    {view.next ? <Text style={{ color: colors.text, ...type.body, marginBottom: space.md }}>Next: {relativeDayLabel(view.next.date, today)} at {formatDisplayTime(p.reminder_time)}</Text> : null}
    <FundingLine view={view} colors={colors} />
    <View style={{ marginTop: space.md }}>
      <DetailRow label="Schedule" value={describeSchedule(p)} colors={colors} />
      <DetailRow label="Type" value={typeLabel(p.investment_type)} colors={colors} />
      <DetailRow label="Platform" value={platformLabel(p)} colors={colors} />
      <DetailRow label="Starts" value={formatDisplayDate(p.start_date)} colors={colors} />
      <DetailRow label="Ends" value={p.end_date ? formatDisplayDate(p.end_date) : 'No end date'} colors={colors} />
      <DetailRow label="Safety buffer" value={p.buffer_paise ? formatPaise(p.buffer_paise) : 'None'} colors={colors} />
      <DetailRow label="Reminder" value={CHECK_MODES.find((m) => m.id === p.check_mode)?.label ?? ''} colors={colors} />
      {p.notes ? <Text style={{ color: colors.muted, ...type.body, marginTop: space.md }}>{p.notes}</Text> : null}
    </View>

    <PlanTxnSection view={view} scope={scope} colors={colors} refreshKey={txnKey} today={today} onRecord={setTxnTarget} />

    {error ? <Text style={{ color: palette.expenseText, ...type.caption, marginTop: space.md }}>{error}</Text> : null}
    <View style={{ marginTop: space.lg }}>
      {view.state === 'paused' ? <Button title="Resume plan" icon={Play} busy={busy} onPress={() => void run(() => resumePlan(db, scope, p.id))} /> : null}
      {view.state === 'active' || view.state === 'completed' ? <Button title="Pause plan" kind="ghost" icon={Pause} busy={busy} onPress={() => void run(() => pausePlan(db, scope, p.id))} /> : null}
      {view.state === 'archived'
        ? <Button title="Restore (as paused)" kind="ghost" icon={Archive} busy={busy} onPress={() => void run(() => restorePlan(db, scope, p.id))} />
        : <Button title="Archive plan" kind="ghost" icon={Archive} busy={busy} onPress={() => void run(() => archivePlan(db, scope, p.id))} />}
      <Button title="Delete plan" kind="danger" icon={Trash} disabled={busy} onPress={confirmDelete} />
    </View>

    {checks.length ? <View style={{ marginTop: space.xl }}>
      <Text style={{ color: colors.text, ...type.section, marginBottom: space.sm }}>Recent checks</Text>
      {checks.map((c) => <View key={`${c.date}|${c.kind}`} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 12, paddingVertical: 8 }}>
        <Text style={{ color: colors.text, ...type.body, flex: 1 }}>{describeCheck(c)}</Text>
        <Text style={{ color: colors.muted, ...type.caption }}>{formatDisplayDate(c.date)}</Text>
      </View>)}
    </View> : null}

    {events.length ? <View style={{ marginTop: space.xl }}>
      <Text style={{ color: colors.text, ...type.section, marginBottom: space.sm }}>Plan history</Text>
      {events.map((e) => <View key={e.id} style={{ flexDirection: 'row', justifyContent: 'space-between', paddingVertical: 8 }}>
        <Text style={{ color: colors.text, ...type.body }}>{EVENT_LABEL[e.kind]}</Text>
        <Text style={{ color: colors.muted, ...type.caption }}>{formatDisplayDate(e.effective_date)}</Text>
      </View>)}
    </View> : null}
  </Sheet>
  <TxnFormSheet target={txnTarget} scope={scope} colors={colors} onClose={() => setTxnTarget(null)}
    onSaved={(message) => { setTxnTarget(null); setTxnKey((k) => k + 1); showToast(message, 'success', 'invest-txn'); }} /></>;
}

// ───────────────────────── editor ─────────────────────────

interface Draft {
  name: string; platform: PlatformId; platformName: string; amount: string; frequency: Frequency; weekday: number; dayOfMonth: number;
  start: Ymd; end: Ymd | null; time: string; accountId: string | null; buffer: string; mode: CheckMode; notes: string;
}

function draftFrom(plan: InvestmentPlan | null): Draft {
  const today = localYmd(new Date());
  if (!plan) {
    return { name: '', platform: 'phonepe', platformName: '', amount: '', frequency: 'monthly', weekday: 1, dayOfMonth: Number(today.slice(8, 10)),
      start: today, end: null, time: '09:00', accountId: null, buffer: '', mode: 'smart', notes: '' };
  }
  return {
    name: plan.name, platform: plan.platform, platformName: plan.platform_name ?? '', amount: paiseToInput(plan.amount_paise), frequency: plan.frequency,
    weekday: plan.weekday ?? 1, dayOfMonth: plan.day_of_month ?? 1, start: plan.start_date, end: plan.end_date, time: plan.reminder_time,
    accountId: plan.funding_account_id, buffer: plan.buffer_paise ? paiseToInput(plan.buffer_paise) : '', mode: plan.check_mode, notes: plan.notes ?? '',
  };
}

function PlanEditorSheet({ editing, scope, colors, onClose, onSaved, onOpenAccounts }: {
  editing: Editing; scope: string | null; colors: Colors; onClose: () => void; onSaved: () => void; onOpenAccounts: () => void;
}) {
  const plan = editing?.plan ?? null;
  const [d, setD] = useState<Draft>(() => draftFrom(null));
  const [accounts, setAccounts] = useState<AccountView[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const animate = useAnimateNext();
  const set = (change: Partial<Draft>) => setD((cur) => ({ ...cur, ...change }));

  useEffect(() => {
    if (!editing) return;
    setD(draftFrom(editing.plan)); setError(''); setAccounts(null);
    void listAccounts(getServiceDb(), scope, new Date(), { includeArchived: true })
      .then((all) => setAccounts(all.filter((a) => !a.archived_at || a.id === editing.plan?.funding_account_id)))
      .catch(() => setAccounts([]));
  }, [editing, scope]);

  const typeChoices = useMemo(() => INVESTMENT_TYPES.filter((t) => t.available), []);

  const save = async () => {
    const amount = parseMoneyToPaise(d.amount);
    if (amount === null || amount <= 0) { setError('Enter the investment amount.'); return; }
    const buffer = d.buffer.trim() ? parseMoneyToPaise(d.buffer) : 0;
    if (buffer === null) { setError('Enter a valid safety buffer, or leave it empty.'); return; }
    const input: PlanInput = {
      name: d.name, investment_type: 'mutual_fund', platform: d.platform, platform_name: d.platformName, amount_paise: amount, frequency: d.frequency,
      weekday: d.frequency === 'weekly' ? d.weekday : null, day_of_month: d.frequency === 'monthly' ? d.dayOfMonth : null,
      start_date: d.start, end_date: d.end, reminder_time: d.time, funding_account_id: d.accountId, buffer_paise: buffer, check_mode: d.mode, notes: d.notes,
    };
    setBusy(true); setError('');
    try {
      if (plan) await updatePlan(getServiceDb(), scope, plan.id, input);
      else await createPlan(getServiceDb(), scope, input);
      onSaved();
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  };

  const footer = <>
    {error ? <Text style={{ color: palette.expenseText, ...type.caption, marginBottom: 4 }} accessibilityLiveRegion="polite">{error}</Text> : null}
    <Button title={plan ? 'Save changes' : 'Create plan'} busy={busy} onPress={() => void save()} />
  </>;

  return <Sheet visible={!!editing} onClose={onClose} title={plan ? 'Edit plan' : 'New investment plan'} colors={colors} footer={footer} footerGap={space.xl}>
    <Labeled label="Plan name" colors={colors}>
      <Input colors={colors} value={d.name} onChangeText={(name) => set({ name })} placeholder="e.g. Parag Parikh Flexi Cap SIP" maxLength={80} />
    </Labeled>

    <Labeled label="Investment type" colors={colors} hint="Mutual funds for now; more types will follow.">
      <View style={{ flexDirection: 'row' }}>{typeChoices.map((t) => <Chip key={t.id} label={t.label} active colors={colors} onPress={() => undefined} />)}</View>
    </Labeled>

    <Labeled label="Platform" colors={colors} hint="Where you invest. The bank account that pays is chosen below.">
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: 8 }}>
        {PLATFORMS.map((p) => <Chip key={p.id} label={p.label} active={d.platform === p.id} colors={colors} onPress={() => { animate(); set({ platform: p.id }); }} />)}
      </View>
      {d.platform === 'other' ? <View style={{ marginTop: 8 }}><Input colors={colors} value={d.platformName} onChangeText={(platformName) => set({ platformName })} placeholder="Platform name" maxLength={40} /></View> : null}
    </Labeled>

    <Labeled label="Amount each time" colors={colors}>
      <Input colors={colors} value={d.amount} onChangeText={(amount) => set({ amount })} placeholder="0" keyboardType="decimal-pad" accessibilityLabel="Investment amount" />
    </Labeled>

    <Labeled label="How often" colors={colors}>
      <Segmented options={(['daily', 'weekly', 'monthly'] as const).map((f) => [f, FREQUENCY_LABELS[f]] as const)} value={d.frequency} onChange={(frequency) => { animate(); set({ frequency }); }} colors={colors} />
    </Labeled>
    {d.frequency === 'weekly' ? <Labeled label="Day of the week" colors={colors}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: 8 }}>
        {WEEKDAY_NAMES.map((name, i) => <Chip key={name} label={name.slice(0, 3)} active={d.weekday === i} colors={colors} onPress={() => set({ weekday: i })} />)}
      </View>
    </Labeled> : null}
    {d.frequency === 'monthly' ? <Labeled label="Day of the month" colors={colors} hint={d.dayOfMonth > 28 ? 'In shorter months the last day of the month is used.' : undefined}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {Array.from({ length: 31 }, (_, i) => i + 1).map((n) => {
          const on = d.dayOfMonth === n;
          return <Pressable key={n} onPress={() => set({ dayOfMonth: n })} accessibilityRole="button" accessibilityState={{ selected: on }} accessibilityLabel={`Day ${n}`}
            style={{ width: 40, height: 40, borderRadius: 20, alignItems: 'center', justifyContent: 'center', borderWidth: 1, borderColor: on ? palette.emerald : colors.border, backgroundColor: on ? palette.emerald : colors.card }}>
            <Text style={{ color: on ? readableOn(palette.emerald) : colors.text, ...type.captionStrong }}>{n}</Text>
          </Pressable>;
        })}
      </View>
    </Labeled> : null}

    <Labeled label="Reminder time" colors={colors}>
      <TimeField value={d.time} onChange={(time) => set({ time })} colors={colors} title="Reminder time" />
    </Labeled>
    <Labeled label="Start date" colors={colors}>
      <DateField value={d.start} onChange={(start) => set({ start, end: d.end && d.end < start ? null : d.end })} colors={colors} title="Start date" />
    </Labeled>
    <Labeled label="End date" colors={colors} hint="Optional. Leave it open for an ongoing plan.">
      <View style={{ flexDirection: 'row', marginBottom: 8 }}>
        <Chip label="No end date" active={!d.end} colors={colors} onPress={() => { animate(); set({ end: null }); }} />
        <Chip label="Ends on a date" active={!!d.end} colors={colors} onPress={() => { animate(); if (!d.end) set({ end: d.start }); }} />
      </View>
      {d.end ? <DateField value={d.end} min={d.start} onChange={(end) => set({ end })} colors={colors} title="End date" /> : null}
    </Labeled>

    <Labeled label="Paid from" colors={colors} hint="The bank account the money is debited from.">
      {accounts === null ? <ActivityIndicator color={palette.emerald} />
      : !accounts.length ? <View style={{ borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, padding: space.md, gap: 8 }}>
        <Text style={{ color: colors.muted, ...type.caption }}>Add the bank account first, then come back to this plan.</Text>
        <Button title="Add a bank account" kind="ghost" onPress={onOpenAccounts} />
      </View>
      : <View style={{ gap: 8 }}>
        {accounts.map((a) => {
          const on = d.accountId === a.id;
          return <Pressable key={a.id} onPress={() => set({ accountId: a.id })} accessibilityRole="radio" accessibilityState={{ checked: on }} accessibilityLabel={accountLabel(a)}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 52, borderRadius: radius.md, borderWidth: on ? 2 : 1, borderColor: on ? palette.emerald : colors.border, backgroundColor: colors.card, paddingHorizontal: 12 }}>
            <BankLogo bankKey={a.bank_key} name={a.bank_name} size={32} colors={colors} />
            <Text style={{ color: colors.text, ...type.bodyStrong, flex: 1 }} numberOfLines={1}>{accountLabel(a)}{a.archived_at ? ' (archived)' : ''}</Text>
          </Pressable>;
        })}
      </View>}
    </Labeled>

    <Labeled label="Safety buffer" colors={colors} hint="Extra money to keep in the account on top of the investment amount. Leave empty for none.">
      <Input colors={colors} value={d.buffer} onChangeText={(buffer) => set({ buffer })} placeholder="0" keyboardType="decimal-pad" accessibilityLabel="Safety buffer" />
    </Labeled>

    <Labeled label="How Velnora reminds you" colors={colors}>
      <View style={{ gap: 8 }}>
        {CHECK_MODES.map((m) => {
          const on = d.mode === m.id;
          return <Pressable key={m.id} onPress={() => set({ mode: m.id })} accessibilityRole="radio" accessibilityState={{ checked: on }}
            style={{ borderRadius: radius.md, borderWidth: on ? 2 : 1, borderColor: on ? palette.emerald : colors.border, backgroundColor: colors.card, padding: 12 }}>
            <Text style={{ color: colors.text, ...type.bodyStrong }}>{m.label}{m.id === 'smart' ? ' (recommended)' : ''}</Text>
            <Text style={{ color: colors.muted, ...type.caption, marginTop: 2 }}>{m.description}</Text>
          </Pressable>;
        })}
      </View>
    </Labeled>

    <Labeled label="Notes" colors={colors}>
      <Input colors={colors} value={d.notes} onChangeText={(notes) => set({ notes })} placeholder="Optional" multiline maxLength={500} style={{ minHeight: 72, textAlignVertical: 'top', paddingTop: 12 }} />
    </Labeled>
  </Sheet>;
}
