import { useEffect, useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { CalendarClock } from 'lucide-react-native';
import { palette } from '../../theme';
import { DateField } from '../ui/CalendarDatePicker';
import { Button, Chip, Input, Sheet, formatPaise, type Colors } from '../ui/common';
import { SectionLabel, IconTile, SheetHero } from '../ui/display';
import { localYmd } from '../services/dateUtils';
import { emptyDraft, evaluateDraft, parseMoneyToPaise, setGroup } from '../services/splitDraft';
import { createPlannedGroupExpense } from '../services/plannedGroupExpense';
import type { SplitGroup } from '../services/splitService';
import type { CategoryView } from '../services/categoryService';
import { getServiceDb } from '../services/transactionService';
import { SplitFields, useSplitDraft } from './SplitEditor';

export function PlannedGroupSheet({ group, scope, categories, colors, onClose, onSaved }: {
  group: SplitGroup | null; scope: string | null; categories: CategoryView[]; colors: Colors; onClose: () => void; onSaved: () => void;
}) {
  const split = useSplitDraft(scope, !!group);
  const [title, setTitle] = useState('');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState('Bills & Utilities');
  const [due, setDue] = useState(localYmd());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!group) return;
    setTitle(''); setAmount(''); setCategory('Bills & Utilities'); setDue(localYmd()); setBusy(false); setError('');
    split.reset(setGroup({ ...emptyDraft(), enabled: true }, group.id, group.memberIds));
  }, [group?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const paise = parseMoneyToPaise(amount);
  const save = async () => {
    if (!group || busy) return;
    const evaluated = evaluateDraft(split.draft, paise);
    if (!evaluated.ok || !evaluated.input) { split.markAttempted(); setError(evaluated.error ?? 'Check the split.'); return; }
    setBusy(true); setError('');
    try {
      await createPlannedGroupExpense(getServiceDb(), scope, {
        groupId: group.id, title, category, totalPaise: paise!, dueDate: due,
        mode: evaluated.input.mode, participants: evaluated.input.participants, payerId: split.draft.payer,
      });
      onSaved(); onClose();
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not schedule this bill.'); }
    finally { setBusy(false); }
  };
  return <Sheet visible={!!group} onClose={onClose} title="Plan group payment" colors={colors} footer={<>
    {!!error && <Text style={{ color: palette.expenseText, marginBottom: 8 }} accessibilityLiveRegion="polite">{error}</Text>}
    <Button purple title="Schedule payment" onPress={() => void save()} busy={busy} />
  </>}>
    <SheetHero title="Plan a group payment" colors={colors} art={<IconTile size={56} color={palette.report}><CalendarClock size={23} color={palette.report} /></IconTile>}
      caption="The group balance changes only after you mark it paid." />
    <SectionLabel colors={colors}>Bill name</SectionLabel>
    <Input purple colors={colors} value={title} onChangeText={setTitle} placeholder="Electricity" maxLength={80} accessibilityLabel="Bill name" />
    <SectionLabel colors={colors}>Amount</SectionLabel>
    <Input purple colors={colors} value={amount} onChangeText={setAmount} placeholder="0.00" keyboardType="decimal-pad" accessibilityLabel="Amount" />
    <SectionLabel colors={colors}>Planned payment date</SectionLabel>
    <DateField purple value={due} min={localYmd()} onChange={setDue} colors={colors} title="Payment date" />
    <SectionLabel colors={colors}>Category</SectionLabel>
    <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled">
      {categories.filter((item) => item.type === 'expense').map((item) => <Chip key={item.id} label={item.name} active={category === item.name} colors={colors} color={palette.report} onPress={() => setCategory(item.name)} />)}
    </ScrollView>
    <View style={{ marginTop: 8 }}><SplitFields planned split={split} totalPaise={paise} colors={colors} /></View>
    {!!paise && <Text style={{ color: colors.muted, marginTop: 10 }}>Planned total: {formatPaise(paise)}</Text>}
  </Sheet>;
}
