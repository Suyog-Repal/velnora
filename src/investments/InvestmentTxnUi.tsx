import { toTitleCase } from '../utils/format';
/**
 * Investment transactions on screen: a plan's money summary, its plan dates, its history, and the forms to record or
 * correct an entry (by hand, or from a bank payment). Planned reminders are never shown as payments: a date only reads
 * "Recorded" once the person recorded a contribution for it.
 */
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, Text, View } from 'react-native';
import { palette, radius, space, tint } from '../../theme';
import { type } from '../../typography';
import { Plus } from '../../icons';
import { Button, Chip, Input, Labeled, Sheet, formatPaise, type Colors } from '../ui/common';
import { DateField } from '../ui/CalendarDatePicker';
import { TimeField } from '../ui/TimePicker';
import { getServiceDb } from '../services/transactionService';
import { accountLabel, listAccounts, type AccountView } from '../services/accountService';
import { formatDisplayDate, localHm, localYmd, parseHm, parseYmd, type Ymd } from '../services/dateUtils';
import { parseMoneyToPaise, paiseToInput } from '../services/splitDraft';
import type { TransactionEntity } from '../db/types';
import { addDays } from './schedule';
import { listPlans, type PlanView } from './planService';
import {
  DATE_STATUS_LABELS, InvestTxnError, MANUAL_KINDS, TXN_KIND_LABELS, TXN_SOURCE_LABELS, TXN_STATUS_LABELS, deleteInvestmentTxn, listInvestmentTxns,
  matchingEntries, planDateStatuses, recordFromLedger, recordInvestmentTxn, summarizeTxns, updateInvestmentTxn,
  type DateStatus, type InvestTxnInput, type InvestTxnKind, type InvestTxnStatus, type InvestmentTransaction,
} from './txnService';
import type { InvestmentPlan } from './types';

const errorText = (e: unknown) => (e instanceof InvestTxnError ? e.message : 'Something went wrong. Please try again.');
const signed = (paise: number) => `${paise > 0 ? '+' : paise < 0 ? '−' : ''}${formatPaise(Math.abs(paise))}`;
/** Kinds that take money out of the investment towards the person (shown with a plus in history). */
const INFLOW: readonly InvestTxnKind[] = ['redemption', 'dividend'];
const STATUS_CHOICES: InvestTxnStatus[] = ['completed', 'pending', 'failed', 'cancelled'];

const dateStatusColor = (s: DateStatus, colors: Colors) =>
  s === 'done' ? palette.accentText : s === 'failed' ? palette.expenseText : s === 'pending' ? palette.warning : colors.muted;

export type TxnTarget = { plan: InvestmentPlan; txn?: InvestmentTransaction; scheduledDate?: Ymd } | null;

// ───────────────────────── plan section ─────────────────────────

/** Inside a plan's detail sheet: what was actually invested, the plan dates, and the history. */
export function PlanTxnSection({ view, scope, colors, refreshKey, today, onRecord }: {
  view: PlanView; scope: string | null; colors: Colors; refreshKey: number; today: Ymd; onRecord: (target: NonNullable<TxnTarget>) => void;
}) {
  const [txns, setTxns] = useState<InvestmentTransaction[] | null>(null);
  const [showAll, setShowAll] = useState(false);
  const p = view.plan;
  useEffect(() => {
    let live = true;
    void listInvestmentTxns(getServiceDb(), scope, { planId: p.id }).then((t) => { if (live) setTxns(t); }).catch(() => { if (live) setTxns([]); });
    return () => { live = false; };
  }, [p.id, scope, refreshKey]);
  const totals = useMemo(() => summarizeTxns(txns ?? []), [txns]);
  // The last few plan dates (up to today) and the next one, newest first.
  const dates = useMemo(() => {
    if (!txns) return [];
    const from = p.start_date > addDays(today, -120) ? p.start_date : addDays(today, -120);
    const all = planDateStatuses(p, view.pauses, txns, from, today, today);
    return all.slice(-5).reverse();
  }, [txns, p, view.pauses, today]);
  if (txns === null) return <ActivityIndicator color={palette.emerald} style={{ marginTop: space.xl }} />;
  const shown = showAll ? txns : txns.slice(0, 5);

  return <View style={{ marginTop: space.xl }}>
    <Text style={{ color: colors.text, ...type.section, marginBottom: space.sm }}>Invested</Text>
    <View style={{ borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, padding: space.lg, gap: 6 }}>
      <Text style={{ color: colors.muted, ...type.label }}>TOTAL CONTRIBUTED</Text>
      <Text style={{ color: colors.text, ...type.amountMd }}>{formatPaise(totals.contributedPaise)}</Text>
      <Text style={{ color: colors.muted, ...type.caption }}>
        {totals.contributionCount} contribution{totals.contributionCount === 1 ? '' : 's'} recorded{totals.pendingCount ? ` · ${formatPaise(totals.pendingPaise)} pending` : ''}
      </Text>
      {totals.redemptionCount ? <Text style={{ color: colors.text, ...type.body }}>Redeemed {formatPaise(totals.redeemedPaise)}</Text> : null}
      {totals.redemptionCount ? <Text style={{ color: colors.text, ...type.body }}>
        Realized {totals.realizedPaise === null ? 'gain/loss unknown' : `${totals.realizedPaise >= 0 ? 'gain' : 'loss'} ${formatPaise(Math.abs(totals.realizedPaise))}`}
      </Text> : null}
      {totals.realizedPaise === null ? <Text style={{ color: colors.muted, ...type.caption }}>Add what the redeemed units cost to see the realized result.</Text> : null}
      {totals.dividendPaise ? <Text style={{ color: colors.text, ...type.body }}>Dividends / interest {formatPaise(totals.dividendPaise)}</Text> : null}
      {totals.feePaise ? <Text style={{ color: colors.text, ...type.body }}>Fees {formatPaise(totals.feePaise)}</Text> : null}
      <Text style={{ color: colors.muted, ...type.caption, marginTop: 4 }}>Current value isn’t available: Velnora doesn’t connect to your platform, so it never shows a value or return it can’t verify.</Text>
    </View>

    <View style={{ marginTop: space.md }}>
      <Button title="Record a transaction" icon={Plus} kind="ghost" onPress={() => onRecord({ plan: p })} />
    </View>

    {dates.length ? <View style={{ marginTop: space.lg }}>
      <Text style={{ color: colors.text, ...type.bodyStrong, marginBottom: 4 }}>Plan dates</Text>
      <Text style={{ color: colors.muted, ...type.caption, marginBottom: space.sm }}>A reminder isn’t a payment. A date reads “Recorded” only once you record its contribution.</Text>
      {dates.map((d) => <View key={d.date} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 44 }}>
        <Text style={{ color: colors.text, ...type.body, flex: 1 }}>{formatDisplayDate(d.date)}</Text>
        <Text style={{ color: dateStatusColor(d.status, colors), ...type.captionStrong }}>{DATE_STATUS_LABELS[d.status]}</Text>
        {d.status === 'not_recorded' && view.state !== 'archived'
          ? <Pressable onPress={() => onRecord({ plan: p, scheduledDate: d.date })} accessibilityRole="button" accessibilityLabel={`Record the contribution for ${formatDisplayDate(d.date)}`} hitSlop={8}
              style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: radius.pill, backgroundColor: tint(palette.emerald, 0.14) }}>
              <Text style={{ color: palette.accentText, ...type.captionStrong }}>Record</Text>
            </Pressable> : null}
      </View>)}
    </View> : null}

    <View style={{ marginTop: space.lg }}>
      <Text style={{ color: colors.text, ...type.bodyStrong, marginBottom: space.sm }}>History</Text>
      {!txns.length ? <Text style={{ color: colors.muted, ...type.caption }}>Nothing recorded yet. Record contributions here, or open a bank payment in Transactions and choose “Record as investment”.</Text> : null}
      {shown.map((t) => <TxnRow key={t.id} txn={t} colors={colors} onPress={() => onRecord({ plan: p, txn: t })} />)}
      {txns.length > 5 ? <Pressable onPress={() => setShowAll((s) => !s)} accessibilityRole="button" style={{ minHeight: 44, justifyContent: 'center' }}>
        <Text style={{ color: palette.accentText, ...type.bodyStrong }}>{showAll ? 'Show fewer' : `Show all (${txns.length})`}</Text>
      </Pressable> : null}
    </View>
  </View>;
}

function TxnRow({ txn, colors, onPress }: { txn: InvestmentTransaction; colors: Colors; onPress: () => void }) {
  const muted = txn.status === 'failed' || txn.status === 'cancelled';
  const amount = txn.kind === 'adjustment' ? signed(txn.amount_paise) : `${INFLOW.includes(txn.kind) ? '+' : ''}${formatPaise(txn.amount_paise)}`;
  const meta = [formatDisplayDate(txn.occurred_date), TXN_STATUS_LABELS[txn.status], txn.transaction_id ? 'Linked to a bank payment' : TXN_SOURCE_LABELS[txn.source]].join(' · ');
  return <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={`${TXN_KIND_LABELS[txn.kind]} ${amount}, ${meta}`}
    style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: colors.border, opacity: pressed ? 0.7 : 1 })}>
    <View style={{ flex: 1 }}>
      <Text style={{ color: colors.text, ...type.bodyStrong }}>{TXN_KIND_LABELS[txn.kind]}</Text>
      <Text style={{ color: colors.muted, ...type.caption }} numberOfLines={2}>{meta}</Text>
    </View>
    <Text style={{ color: muted ? colors.muted : colors.text, ...type.bodyStrong, textDecorationLine: muted ? 'line-through' : 'none' }}>{amount}</Text>
  </Pressable>;
}

// ───────────────────────── record / edit form ─────────────────────────

interface Draft { kind: InvestTxnKind; amount: string; negative: boolean; date: Ymd; time: string; status: InvestTxnStatus; accountId: string | null; scheduled: Ymd | null; cost: string; ref: string; notes: string }

function draftFor(target: NonNullable<TxnTarget>): Draft {
  const t = target.txn;
  if (t) {
    const at = new Date(t.occurred_at);
    return {
      kind: t.kind, amount: paiseToInput(Math.abs(t.amount_paise)), negative: t.amount_paise < 0, date: localYmd(at), time: localHm(at),
      status: t.status === 'confirmed' ? 'completed' : t.status, accountId: t.account_id, scheduled: t.scheduled_date,
      cost: t.cost_basis_paise === null ? '' : paiseToInput(t.cost_basis_paise), ref: t.external_ref ?? '', notes: t.notes ?? '',
    };
  }
  const now = new Date();
  const date = target.scheduledDate ?? localYmd(now);
  return {
    kind: 'contribution', amount: paiseToInput(target.plan.amount_paise), negative: false, date, time: target.scheduledDate ? target.plan.reminder_time : localHm(now),
    status: 'completed', accountId: target.plan.funding_account_id, scheduled: target.scheduledDate ?? null, cost: '', ref: '', notes: '',
  };
}

export function TxnFormSheet({ target, scope, colors, onClose, onSaved }: {
  target: TxnTarget; scope: string | null; colors: Colors; onClose: () => void; onSaved: (message: string) => void;
}) {
  const [d, setD] = useState<Draft | null>(null);
  const [accounts, setAccounts] = useState<AccountView[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    setError('');
    setD(target ? draftFor(target) : null);
    if (target) void listAccounts(getServiceDb(), scope, new Date(), { includeArchived: true }).then(setAccounts).catch(() => setAccounts([]));
  }, [target, scope]);
  if (!target || !d) return <Sheet visible={false} onClose={onClose} title="" colors={colors}><View /></Sheet>;
  const set = (patch: Partial<Draft>) => setD((x) => (x ? { ...x, ...patch } : x));
  const existing = target.txn;
  const linked = !!existing?.transaction_id;

  const save = async () => {
    const amount = parseMoneyToPaise(d.amount);
    if (!amount) { setError('Enter an amount.'); return; }
    const hm = parseHm(d.time); const ymd = parseYmd(d.date);
    if (!hm || !ymd) { setError('Enter a valid date and time.'); return; }
    const cost = d.kind === 'redemption' && d.cost.trim() ? parseMoneyToPaise(d.cost) : null;
    if (d.kind === 'redemption' && d.cost.trim() && cost === null) { setError('Enter what the redeemed units cost, or leave it empty.'); return; }
    const input: InvestTxnInput = {
      plan_id: target.plan.id, kind: d.kind, amount_paise: d.kind === 'adjustment' && d.negative ? -amount : amount,
      occurred_at: new Date(ymd.year, ymd.month0, ymd.day, hm.hour, hm.minute).toISOString(),
      status: existing?.status === 'confirmed' && d.status === 'completed' ? 'confirmed' : d.status,
      scheduled_date: d.kind === 'contribution' ? d.scheduled : null, account_id: d.accountId, cost_basis_paise: cost, external_ref: d.ref, notes: d.notes,
    };
    setBusy(true); setError('');
    try {
      if (existing) await updateInvestmentTxn(getServiceDb(), scope, existing.id, input);
      else await recordInvestmentTxn(getServiceDb(), scope, input);
      onSaved(existing ? 'Saved' : 'Recorded');
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  };
  const remove = () => Alert.alert('Remove this entry?', linked
    ? 'It leaves your investment history, and the bank payment it came from counts as ordinary spending (or income) again.'
    : 'It leaves your investment history.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Remove', style: 'destructive', onPress: () => { void deleteInvestmentTxn(getServiceDb(), scope, existing!.id).then(() => onSaved('Removed')).catch((e) => setError(errorText(e))); } },
  ]);

  const footer = <>
    {error ? <Text style={{ color: palette.expenseText, ...type.caption, marginBottom: 4 }} accessibilityLiveRegion="polite">{error}</Text> : null}
    <Button title={existing ? 'Save changes' : 'Record'} busy={busy} onPress={() => void save()} />
    {existing ? <Button title="Remove from history" kind="danger" disabled={busy} onPress={remove} /> : null}
  </>;

  return <Sheet visible onClose={onClose} title={existing ? 'Investment transaction' : `Record for ${target.plan.name}`} colors={colors} footer={footer} footerGap={space.xl}>
    {linked ? <View style={{ borderRadius: radius.md, backgroundColor: tint(palette.emerald, 0.12), padding: space.md, marginBottom: space.md }}>
      <Text style={{ color: colors.text, ...type.caption }}>Recorded from a bank payment, so its kind, amount and date follow that payment. It doesn’t count as spending or income.</Text>
    </View> : null}

    <Labeled label="What happened" colors={colors}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: 8 }}>
        {(linked ? [d.kind] : MANUAL_KINDS).map((k) => <Chip key={k} label={TXN_KIND_LABELS[k]} active={d.kind === k} colors={colors} onPress={() => { if (!linked) set({ kind: k }); }} />)}
      </View>
    </Labeled>

    <Labeled label="Amount" colors={colors} hint={d.kind === 'adjustment' ? 'A correction to what you’ve invested, up or down.' : undefined}>
      {d.kind === 'adjustment' ? <View style={{ flexDirection: 'row', marginBottom: 8 }}>
        <Chip label="Increase" active={!d.negative} colors={colors} onPress={() => set({ negative: false })} />
        <Chip label="Decrease" active={d.negative} colors={colors} onPress={() => set({ negative: true })} />
      </View> : null}
      <Input colors={colors} value={d.amount} onChangeText={(amount) => set({ amount })} placeholder="0" keyboardType="decimal-pad" accessibilityLabel="Amount" editable={!linked} />
    </Labeled>

    {!linked ? <>
      <Labeled label="Date" colors={colors}><DateField value={d.date} onChange={(date) => set({ date })} colors={colors} title="Date" /></Labeled>
      <Labeled label="Time" colors={colors}><TimeField value={d.time} onChange={(time) => set({ time })} colors={colors} title="Time" /></Labeled>
      <Labeled label="Status" colors={colors} hint="Failed and cancelled entries are kept for your records but count nowhere. Pending is shown apart.">
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: 8 }}>
          {STATUS_CHOICES.map((s) => <Chip key={s} label={TXN_STATUS_LABELS[s]} active={d.status === s} colors={colors} onPress={() => set({ status: s })} />)}
        </View>
      </Labeled>
    </> : <Text style={{ color: colors.muted, ...type.caption, marginBottom: space.md }}>{formatDisplayDate(d.date)} · {TXN_STATUS_LABELS[existing!.status]}</Text>}

    {d.kind === 'contribution' ? <Labeled label="Plan date" colors={colors} hint="Which scheduled date this paid for. Each plan date can be recorded once.">
      <View style={{ flexDirection: 'row', marginBottom: d.scheduled ? 8 : 0 }}>
        <Chip label="Not for a plan date" active={!d.scheduled} colors={colors} onPress={() => set({ scheduled: null })} />
        <Chip label="For a plan date" active={!!d.scheduled} colors={colors} onPress={() => { if (!d.scheduled) set({ scheduled: d.date }); }} />
      </View>
      {d.scheduled ? <DateField value={d.scheduled} onChange={(scheduled) => set({ scheduled })} colors={colors} title="Plan date" /> : null}
    </Labeled> : null}

    {d.kind === 'redemption' ? <Labeled label="What the redeemed units cost (optional)" colors={colors} hint="From your platform’s statement. Without it, the realized gain or loss stays unknown.">
      <Input colors={colors} value={d.cost} onChangeText={(cost) => set({ cost })} placeholder="Unknown" keyboardType="decimal-pad" accessibilityLabel="Cost of the redeemed units" />
    </Labeled> : null}

    {accounts.length ? <Labeled label={INFLOW.includes(d.kind) ? 'Received in' : 'Paid from'} colors={colors}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: 8 }}>
        <Chip label="Not set" active={!d.accountId} colors={colors} onPress={() => set({ accountId: null })} />
        {accounts.filter((a) => !a.archived_at || a.id === d.accountId).map((a) => <Chip key={a.id} label={accountLabel(a)} active={d.accountId === a.id} colors={colors} onPress={() => set({ accountId: a.id })} />)}
      </View>
    </Labeled> : null}

    <Labeled label="Reference (optional)" colors={colors}>
      <Input colors={colors} value={d.ref} onChangeText={(ref) => set({ ref })} placeholder="Order or folio number" maxLength={80} />
    </Labeled>
    <Labeled label="Notes" colors={colors}>
      <Input colors={colors} value={d.notes} onChangeText={(notes) => set({ notes })} placeholder="Optional" multiline maxLength={500} style={{ minHeight: 72, textAlignVertical: 'top', paddingTop: 12 }} />
    </Labeled>
  </Sheet>;
}

// ───────────────────────── from a bank payment ─────────────────────────

/**
 * "Record as investment" from a transaction's details. Nothing is pre-chosen: plans with the same amount are listed
 * first, but the person picks. An entry typed earlier for the same amount can be matched instead of making a second one.
 */
export function RecordFromLedgerSheet({ tx, scope, colors, onClose, onDone }: {
  tx: TransactionEntity | null; scope: string | null; colors: Colors; onClose: () => void; onDone: () => void;
}) {
  const [plans, setPlans] = useState<InvestmentPlan[] | null>(null);
  const [matches, setMatches] = useState<InvestmentTransaction[]>([]);
  const [planId, setPlanId] = useState<string | null>(null);
  const [attachTo, setAttachTo] = useState<string | null>(null);
  const [scheduled, setScheduled] = useState<Ymd | null>(null);
  const [cost, setCost] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    setPlanId(null); setAttachTo(null); setScheduled(null); setCost(''); setError(''); setPlans(null); setMatches([]);
    if (!tx) return;
    const db = getServiceDb();
    void listPlans(db, scope, { includeArchived: true }).then((list) => setPlans([...list].sort((a, b) => Number(b.amount_paise === tx.amount_paise) - Number(a.amount_paise === tx.amount_paise)))).catch(() => setPlans([]));
    void matchingEntries(db, scope, tx.id).then(setMatches).catch(() => setMatches([]));
  }, [tx, scope]);
  if (!tx) return <Sheet visible={false} onClose={onClose} title="" colors={colors}><View /></Sheet>;
  const isDebit = tx.direction === 'expense';
  const day = localYmd(new Date(tx.transaction_date));
  const planName = (id: string) => plans?.find((p) => p.id === id)?.name ?? 'Plan';

  const save = async () => {
    if (!planId) { setError('Choose the plan.'); return; }
    const costPaise = !isDebit && cost.trim() ? parseMoneyToPaise(cost) : null;
    if (!isDebit && cost.trim() && costPaise === null) { setError('Enter what the redeemed units cost, or leave it empty.'); return; }
    setBusy(true); setError('');
    try {
      await recordFromLedger(getServiceDb(), scope, tx.id, { planId, attachTo, scheduledDate: isDebit && !attachTo ? scheduled : null, costBasisPaise: costPaise });
      onDone();
    } catch (e) { setError(errorText(e)); }
    finally { setBusy(false); }
  };
  const footer = <>
    {error ? <Text style={{ color: palette.expenseText, ...type.caption, marginBottom: 4 }} accessibilityLiveRegion="polite">{error}</Text> : null}
    <Button title={isDebit ? 'Record as contribution' : 'Record as redemption'} busy={busy} disabled={!plans?.length} onPress={() => void save()} />
  </>;

  return <Sheet visible onClose={onClose} title="Record as investment" colors={colors} footer={footer} footerGap={space.xl}>
    <Text style={{ color: colors.text, ...type.body, marginBottom: space.md }}>
      {formatPaise(tx.amount_paise)} {isDebit ? 'paid to' : 'received from'} {toTitleCase(tx.counterparty)} on {formatDisplayDate(day)}.{' '}
      {isDebit ? 'As a contribution it moves money into your investment, so it no longer counts as spending.' : 'As a redemption it’s money back from your investment, so it doesn’t count as income.'}
    </Text>

    {matches.length ? <Labeled label="Already recorded by hand?" colors={colors} hint="Match it so the same investment isn’t counted twice.">
      <View style={{ gap: 8 }}>
        {[null, ...matches].map((m) => {
          const on = attachTo === (m?.id ?? null);
          return <Pressable key={m?.id ?? 'new'} onPress={() => { setAttachTo(m?.id ?? null); if (m) setPlanId(m.plan_id); }} accessibilityRole="radio" accessibilityState={{ checked: on }}
            style={{ borderRadius: radius.md, borderWidth: on ? 2 : 1, borderColor: on ? palette.emerald : colors.border, backgroundColor: colors.card, padding: 12 }}>
            <Text style={{ color: colors.text, ...type.bodyStrong }}>{m ? `${planName(m.plan_id)} · ${formatPaise(m.amount_paise)}` : 'No, record it as new'}</Text>
            {m ? <Text style={{ color: colors.muted, ...type.caption }}>{formatDisplayDate(m.occurred_date)} · {TXN_STATUS_LABELS[m.status]}</Text> : null}
          </Pressable>;
        })}
      </View>
    </Labeled> : null}

    {!attachTo ? <Labeled label="Which plan" colors={colors}>
      {plans === null ? <ActivityIndicator color={palette.emerald} />
      : !plans.length ? <Text style={{ color: colors.muted, ...type.caption }}>Add an investment plan first (Investments in Quick Access).</Text>
      : <View style={{ gap: 8 }}>
        {plans.map((p) => {
          const on = planId === p.id;
          return <Pressable key={p.id} onPress={() => setPlanId(p.id)} accessibilityRole="radio" accessibilityState={{ checked: on }}
            style={{ borderRadius: radius.md, borderWidth: on ? 2 : 1, borderColor: on ? palette.emerald : colors.border, backgroundColor: colors.card, padding: 12 }}>
            <Text style={{ color: colors.text, ...type.bodyStrong }}>{p.name}</Text>
            <Text style={{ color: colors.muted, ...type.caption }}>{formatPaise(p.amount_paise)}{p.amount_paise === tx.amount_paise ? ' · same amount' : ''}{p.status === 'archived' ? ' · archived' : ''}</Text>
          </Pressable>;
        })}
      </View>}
    </Labeled> : null}

    {isDebit && !attachTo && planId ? <Labeled label="Plan date (optional)" colors={colors} hint="Which scheduled date this paid for.">
      <View style={{ flexDirection: 'row', marginBottom: scheduled ? 8 : 0 }}>
        <Chip label="Not for a plan date" active={!scheduled} colors={colors} onPress={() => setScheduled(null)} />
        <Chip label="For a plan date" active={!!scheduled} colors={colors} onPress={() => { if (!scheduled) setScheduled(day); }} />
      </View>
      {scheduled ? <DateField value={scheduled} onChange={setScheduled} colors={colors} title="Plan date" /> : null}
    </Labeled> : null}

    {!isDebit && !attachTo ? <Labeled label="What the redeemed units cost (optional)" colors={colors} hint="Without it, the realized gain or loss stays unknown.">
      <Input colors={colors} value={cost} onChangeText={setCost} placeholder="Unknown" keyboardType="decimal-pad" accessibilityLabel="Cost of the redeemed units" />
    </Labeled> : null}
  </Sheet>;
}
