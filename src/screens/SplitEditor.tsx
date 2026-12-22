import { LockKeyhole } from 'lucide-react-native';
import { ArrowDownLeft, ArrowUpRight, Phone, UserRoundX, Users } from 'lucide-react-native';
import { SwitchRow } from '../ui/rows';
import { cardSurface, IconTile } from '../ui/display';
import { splitResultLines } from '../ui/splitDisplay';
import { SectionLabel as Caption } from '../ui/display';
import { PayeeAvatar } from '../components/PayeeAvatar';
import { toTitleCase } from '../utils/format';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { palette, radius, tint } from '../../theme';
import { Button, Input, Segmented, Sheet, formatPaise, type Colors } from '../ui/common';
import { hapticLight, hapticSuccess } from '../ui/haptics';
import { PopView } from '../ui/motion';
import { Reveal } from './ProfileView';
import { getServiceDb } from '../services/transactionService';
import { SELF, SplitError, type SplitMode } from '../services/splitMath';
import { draftFromSplit, emptyDraft, evaluateDraft, setGroup, toggleParticipant, type DraftEvaluation, type SplitDraft } from '../services/splitDraft';
import { contactLabels, createContact, listContacts, listGroups, type Contact, type SplitExpense, type SplitExpenseInput, type SplitGroup } from '../services/splitService';

/** Honest, calm copy about where split data lives (it is local only for now). */
export const SPLIT_LOCAL_NOTE = 'Splits are stored on this device only for now.';

export interface SplitController {
  draft: SplitDraft;
  setDraft: (d: SplitDraft | ((d: SplitDraft) => SplitDraft)) => void;
  contacts: Contact[];
  groups: SplitGroup[];
  /** Errors stay hidden until the person tries to save once. The save button itself is never disabled. */
  attempted: boolean;
  markAttempted: () => void;
  reset: (d?: SplitDraft) => void;
  addPerson: (name: string, phone: string) => Promise<Contact>;
}

/** State for one split form. `active` is when its sheet is open (people and groups are read then). */
export function useSplitDraft(scope: string | null, active: boolean): SplitController {
  const [draft, setDraft] = useState<SplitDraft>(emptyDraft());
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [groups, setGroups] = useState<SplitGroup[]>([]);
  const [attempted, setAttempted] = useState(false);
  const reload = useCallback(async () => {
    const db = getServiceDb();
    const [c, g] = await Promise.all([listContacts(db, scope), listGroups(db, scope)]);
    setContacts(c); setGroups(g);
  }, [scope]);
  useEffect(() => { if (active) void reload().catch(() => undefined); }, [active, reload]);
  const reset = useCallback((d?: SplitDraft) => { setDraft(d ?? emptyDraft()); setAttempted(false); }, []);
  const addPerson = useCallback(async (name: string, phone: string) => {
    const c = await createContact(getServiceDb(), scope, { name, phone });
    await reload();
    setDraft((d) => toggleParticipant(d, c.id));
    return c;
  }, [scope, reload]);
  return { draft, setDraft, contacts, groups, attempted, markAttempted: () => setAttempted(true), reset, addPerson };
}

const MODES: readonly (readonly [SplitMode, string])[] = [['equal', 'Equal'], ['exact', 'Exact'], ['percent', '%'], ['shares', 'Shares']];

export function PersonChip({ label, active, onPress, colors, trailing, group, locked, tinted }: { label: string; active: boolean; onPress: () => void; colors: Colors; trailing?: string; group?: boolean; locked?: boolean; tinted?: boolean }) {
  return <Pressable disabled={locked} onPress={() => { hapticLight(); onPress(); }} accessibilityRole="button" accessibilityState={{ selected: active, disabled: locked }} accessibilityLabel={`${label}${active ? ', selected' : ''}`}
    style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 8, paddingVertical: 6, paddingLeft: 6, paddingRight: 12, marginRight: 8, marginBottom: 8, borderRadius: 22, borderWidth: 1.5,
      borderColor: active ? palette.report : colors.border, backgroundColor: active ? tint(palette.report, 0.14) : colors.card, opacity: pressed ? 0.8 : 1, minHeight: 44 })}>
    {group ? (trailing ? <Users size={16} color={palette.report} /> : <UserRoundX size={16} color={palette.report} />)
      : <PayeeAvatar name={toTitleCase(label)} size={26} dark={colors.canvas === palette.darkCanvas} chip={active ? 'selected' : tinted ? undefined : 'neutral'} />}
    <Text numberOfLines={1} style={{ color: active && tinted ? palette.report : colors.text, fontWeight: active ? '500' : '400', maxWidth: 150, fontSize: 13 }}>{label}{trailing ? ' · ' + trailing : ''}</Text>
    {locked && <LockKeyhole size={13} color={palette.report} />}
  </Pressable>;
}

export function AddPerson({ onAdd, colors }: { onAdd: (name: string, phone: string) => Promise<unknown>; colors: Colors }) {
  const [open, setOpen] = useState(false);
  const [name, setName] = useState(''); const [phone, setPhone] = useState(''); const [error, setError] = useState(''); const [busy, setBusy] = useState(false);
  if (!open) return <Pressable onPress={() => setOpen(true)} accessibilityRole="button" accessibilityLabel="Add a new person"
    style={({ pressed }) => ({ paddingVertical: 8, paddingHorizontal: 14, marginBottom: 8, borderRadius: 22, borderWidth: 1.5, borderStyle: 'dashed', borderColor: palette.report, minHeight: 44, justifyContent: 'center', opacity: pressed ? 0.7 : 1 })}>
    <Text style={{ color: palette.report, fontWeight: '700' }}>+ New person</Text>
  </Pressable>;
  const submit = async () => {
    setBusy(true); setError('');
    try { await onAdd(name, phone); setName(''); setPhone(''); setOpen(false); }
    catch (e) { setError(e instanceof SplitError ? e.message : 'Could not add this person.'); }
    finally { setBusy(false); }
  };
  return <View style={{ width: '100%', borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, padding: 12, marginBottom: 8 }}>
    <Input purple colors={colors} value={name} onChangeText={(t) => { setName(t); setError(''); }} placeholder="Name" autoCapitalize="words" maxLength={80} accessibilityLabel="Person name" />
    <View style={{ height: 8 }} />
    <Input purple colors={colors} value={phone} onChangeText={(t) => { setPhone(t); setError(''); }} placeholder="Phone (optional, stays on this device)" keyboardType="phone-pad" maxLength={20} accessibilityLabel="Phone number" />
    {error ? <Text style={{ color: palette.expenseText, marginTop: 6, fontSize: 12 }} accessibilityLiveRegion="polite">{error}</Text> : null}
    <View style={{ flexDirection: 'row', gap: 10, marginTop: 10 }}>
      <View style={{ flex: 1 }}><Button purple title="Cancel" kind="ghost" onPress={() => { setOpen(false); setError(''); }} disabled={busy} /></View>
      <View style={{ flex: 1 }}><Button purple title="Add" onPress={() => void submit()} busy={busy} /></View>
    </View>
  </View>;
}


/**
 * The split form: who shares the cost, who paid, how to divide it, live amounts per person and what it counts as in the owner's
 * spending. Controlled by `useSplitDraft`; evaluation (and every rule) lives in services/splitDraft.ts.
 */
export function SplitFields({ split, totalPaise, colors, payerLocked, lockOwner = false, planned = false }: { lockOwner?: boolean; planned?: boolean; split: SplitController; totalPaise: number | null; colors: Colors; /** A linked bank payment was paid by the owner, so the payer cannot be changed. */ payerLocked?: boolean }) {
  const { draft, setDraft, contacts, groups, attempted } = split;
  const labels = useMemo(() => { const m = contactLabels(contacts); m.set(SELF, 'You'); return m; }, [contacts]);
  const evaluation: DraftEvaluation = useMemo(() => evaluateDraft(draft, totalPaise), [draft, totalPaise]);
  const nameOf = (id: string) => toTitleCase(labels.get(id)) || 'Removed person';
  const shareOf = (id: string) => evaluation.perPerson.find((p) => p.party === id)?.sharePaise ?? null;
  const chosenGroup = groups.find((g) => g.id === draft.groupId) ?? null;
  const people: string[] = [SELF, ...(chosenGroup ? chosenGroup.memberIds : contacts.map((c) => c.id))];
  const unit = draft.mode === 'exact' ? '₹' : draft.mode === 'percent' ? '%' : '×';
  const rem = evaluation.remaining;
  const lines = evaluation.ok && !planned ? splitResultLines(draft.payer, evaluation.perPerson, nameOf, formatPaise) : [];
  const setValue = (id: string, value: string) => setDraft((current) => ({ ...current, values: { ...current.values, [id]: value } }));
  const adjustShare = (id: string, delta: number) => setDraft((current) => {
    const weight = Number(current.values[id] ?? 0) || 0;
    return { ...current, values: { ...current.values, [id]: String(Math.max(0, weight + delta)) } };
  });

  return <View>
    {!planned && <>
      <Caption colors={colors}>Group</Caption>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled">
        <PersonChip group label="No group" active={!draft.groupId} onPress={() => setDraft((d) => setGroup(d, null, []))} colors={colors} />
        {groups.map((g) => <PersonChip group key={g.id} label={toTitleCase(g.name)} active={draft.groupId === g.id} onPress={() => setDraft((d) => setGroup(d, g.id, g.memberIds))} colors={colors} trailing={`${g.memberIds.length + 1}`} />)}
      </ScrollView>
    </>}

    <Caption colors={colors}>Split with</Caption>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
      {people.map((id) => <PersonChip key={id} locked={lockOwner && id === SELF} label={nameOf(id)} active={draft.participants.includes(id)} onPress={() => setDraft((d) => toggleParticipant(d, id))} colors={colors} />)}
      {!chosenGroup ? <AddPerson onAdd={split.addPerson} colors={colors} /> : null}
    </View>

    {payerLocked ? <Text style={{ color: colors.muted, marginTop: 14 }}>Paid by <Text style={{ color: colors.text, fontWeight: '700' }}>You</Text>, from this payment.</Text> : <>
    <Caption colors={colors}>{planned ? 'Who will pay' : 'Paid by'}</Caption>
    <Segmented fitContent purple colors={colors} value={draft.payer}
      onChange={(payer) => setDraft((d) => ({ ...d, payer }))}
      options={[SELF, ...draft.participants.filter((id) => id !== SELF)].map((id) => [id, nameOf(id)] as const)} /></>}
    {draft.payer !== SELF && !planned ? <Text style={{ color: colors.muted, fontSize: 12, marginTop: 2 }}>{nameOf(draft.payer)} paid, so no payment of yours is recorded. Your share still counts as your spending.</Text> : null}

    <Caption colors={colors}>How to split</Caption>
    <Segmented purple colors={colors} value={draft.mode} onChange={(mode) => { hapticLight(); setDraft((d) => ({ ...d, mode, values: mode === 'shares' ? Object.fromEntries(d.participants.map((id) => [id, '1'])) : {} })); }} options={MODES} />

    <View style={{ marginTop: 12, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, paddingHorizontal: 12 }}>
      {draft.participants.length === 0 ? <Text style={{ color: colors.muted, paddingVertical: 14 }}>Choose who to split with.</Text> : draft.participants.map((id, i) => {
        const share = shareOf(id);
        return <View key={id} style={{ flexDirection: 'row', alignItems: 'center', minHeight: 56, borderBottomWidth: i === draft.participants.length - 1 ? 0 : 1, borderBottomColor: colors.border }}>
          <PayeeAvatar name={nameOf(id)} size={38} dark={colors.canvas === palette.darkCanvas} />
          <Text numberOfLines={1} style={{ color: colors.text, flex: 1, marginHorizontal: 10, fontWeight: '600' }}>{nameOf(id)}</Text>
          {draft.mode === 'shares' ? <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            {([-1, 1] as const).map((delta) => <View key={delta} style={{ flexDirection: 'row', alignItems: 'center' }}>
              {delta > 0 && <Text accessibilityLabel="Share weight" style={{ color: colors.text }}>{draft.values[id] ?? '0'}</Text>}
              <Pressable onPress={() => adjustShare(id, delta)} accessibilityRole="button"
                accessibilityLabel={(delta < 0 ? 'Decrease shares for ' : 'Increase shares for ') + nameOf(id)} style={{ minWidth: 44, minHeight: 44, justifyContent: 'center', alignItems: 'center' }}>
                <Text style={{ color: palette.report, fontSize: 18 }}>{delta < 0 ? '−' : '+'}</Text>
              </Pressable>
            </View>)}
          </View> : draft.mode !== 'equal' ? <View style={{ width: 86, marginRight: 10 }}>
            <Input purple colors={colors} value={draft.values[id] ?? ''} onChangeText={(t) => setValue(id, t)}
              keyboardType="decimal-pad" placeholder={unit} maxLength={12} accessibilityLabel={`${nameOf(id)} ${draft.mode === 'exact' ? 'amount' : draft.mode === 'percent' ? 'percent' : 'shares'}`}
              style={{ minHeight: 44, textAlign: 'right', paddingHorizontal: 8 }} />
          </View> : null}
          <View style={{ minWidth: 62, alignItems: 'flex-end', flexShrink: 1 }}>
            <Text style={{ color: share === null ? colors.muted : colors.text, fontSize: 15, fontWeight: '500' }} numberOfLines={1} adjustsFontSizeToFit>{share === null ? '—' : formatPaise(share)}</Text>
            <Text style={{ color: colors.muted, fontSize: 11 }}>{id === SELF ? 'Your share' : 'Their share'}</Text>
          </View>
        </View>;
      })}
      {rem && rem.amount !== 0 && <Text style={{ marginVertical: 8, fontSize: 12, color: rem.amount > 0 ? colors.muted : palette.expenseText }} accessibilityLiveRegion="polite">
        {rem.amount < 0 ? 'Over by ' : ''}{rem.unit === 'paise' ? formatPaise(Math.abs(rem.amount)) : Math.abs(rem.amount) / 100 + '%'}{rem.amount > 0 ? ' left to assign' : ''}
      </Text>}
      {lines.map(({ label, received }) => {
        const color = received ? palette.incomeText : colors.text;
        const Icon = received ? ArrowDownLeft : ArrowUpRight;
        return <View key={label} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, padding: 8, marginVertical: 4, borderRadius: radius.md, backgroundColor: tint(received ? palette.income : colors.muted, 0.12) }}>
          <Icon size={15} color={color} /><Text style={{ flex: 1, color, fontSize: 12 }}>{label}</Text>
        </View>;
      })}
    </View>

    {(attempted || (draft.enabled && !!totalPaise && !rem)) && evaluation.error ? <Text style={{ marginTop: 8, color: palette.expenseText }} accessibilityLiveRegion="polite">{evaluation.error}</Text> : null}
    {evaluation.zeroShare.length ? <Text style={{ marginTop: 8, color: colors.muted, fontSize: 12 }}>
      This amount is too small to give everyone a paisa: {evaluation.zeroShare.map(nameOf).join(', ')} {evaluation.zeroShare.length === 1 ? 'gets' : 'get'} {formatPaise(0)}.
    </Text> : null}

    <View style={{ flexDirection: 'row', gap: 6, marginTop: 10 }}>
      <Phone size={13} color={colors.muted} /><Text style={{ flex: 1, color: colors.muted, fontSize: 12 }}>Splits stay on this device for now</Text>
    </View>
  </View>;
}

/** The "Split with others" switch plus the fields below it, for the Add sheet. */
export function SplitSection({ split, totalPaise, colors }: { split: SplitController; totalPaise: number | null; colors: Colors }) {
  const { draft, setDraft } = split;
  return <View style={[cardSurface(colors), { marginTop: 14, paddingHorizontal: 10, paddingBottom: draft.enabled ? 10 : 0 }]}>
    <SwitchRow purple last colors={colors} title="Split with others" subtitle="Only your share counts as your spending" value={draft.enabled}
      icon={<Users size={18} color={palette.report} />} onValueChange={(enabled) => { hapticLight(); setDraft((d) => ({ ...d, enabled })); }} />
    {draft.enabled && <SplitFields lockOwner split={split} totalPaise={totalPaise} colors={colors} />}
  </View>;
}

/**
 * A sheet for splitting an EXISTING transaction ("Split this"), editing its split, or re-entering the exact amounts after the
 * transaction's amount changed. It only builds the validated input; `onSubmit` decides what to save.
 */
export function SplitSheet({ visible, onClose, scope, title, totalPaise, existing, startFresh, reentryNote, lockPayer = true, colors, onSubmit, onRemove }: {
  visible: boolean; onClose: () => void; scope: string | null; title: string; totalPaise: number; existing: SplitExpense | null;
  /** Open with Exact mode and empty amounts (used when the amount changed and the exact split must be entered again). */
  startFresh?: boolean; reentryNote?: string; colors: Colors;
  /** True for a split on one of the owner's own payments (they paid). False for an expense a friend paid, where the payer can change. */
  lockPayer?: boolean;
  onSubmit: (input: Pick<SplitExpenseInput, 'mode' | 'participants' | 'payers' | 'groupId'>) => Promise<void>; onRemove?: () => void;
}) {
  const split = useSplitDraft(scope, visible);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [pop, setPop] = useState(0);
  useEffect(() => {
    if (!visible) return;
    setError(''); setBusy(false);
    if (existing) { const d = lockPayer ? { ...draftFromSplit(existing), payer: SELF } : draftFromSplit(existing); split.reset(startFresh ? { ...d, mode: 'exact', values: {} } : d); }
    else split.reset({ ...emptyDraft(), enabled: true });
  }, [visible, existing?.id, startFresh]); // eslint-disable-line react-hooks/exhaustive-deps
  const evaluation = evaluateDraft(split.draft, totalPaise);

  const save = async () => {
    if (busy) return;
    if (!evaluation.ok || !evaluation.input) { split.markAttempted(); setError(evaluation.error ?? 'Check the split.'); return; }
    setPop((n) => n + 1); // a valid split: the button pops as it saves
    setBusy(true); setError('');
    try { await onSubmit({ ...evaluation.input, groupId: split.draft.groupId }); hapticSuccess(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not save the split.'); }
    finally { setBusy(false); }
  };

  return <Sheet visible={visible} onClose={onClose} title={existing && !startFresh ? 'Edit split' : 'Split this'} colors={colors} footer={<>
    {error ? <Text style={{ color: palette.expenseText, marginBottom: 8 }} accessibilityLiveRegion="polite">{error}</Text> : null}
    <PopView popKey={pop}><Button purple title="Save split" onPress={() => void save()} busy={busy} /></PopView>
    {existing && onRemove && !startFresh ? <View style={{ marginTop: 8 }}><Button purple title="Remove split" kind="ghost" onPress={onRemove} disabled={busy} /></View> : null}
  </>}>
    <Text style={{ color: colors.text, fontWeight: '700', fontSize: 16 }} numberOfLines={1}>{toTitleCase(title)}</Text>
    <Text style={{ color: colors.muted, marginTop: 2 }}>Total <Text style={{ color: colors.text, fontWeight: '700' }}>{formatPaise(totalPaise)}</Text></Text>
    {reentryNote ? <Text style={{ color: palette.amber, marginTop: 8 }}>{reentryNote}</Text> : null}
    <SplitFields split={split} totalPaise={totalPaise} colors={colors} payerLocked={lockPayer} />
  </Sheet>;
}
