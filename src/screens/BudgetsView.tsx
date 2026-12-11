import { CircleCheck, Info, Plus } from 'lucide-react-native';
import { AmountText, PillButton, SectionLabel, StatusChip } from '../ui/display';
import { budgetBarPercent, summarizeBudgets } from '../ui/dashboardModel';
import { categoryLabel } from '../utils/format';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import { SkeletonDashboard } from '../ui/motion';
import { palette, tint } from '../../theme';
import { type } from '../../typography';
import { Button, Card, CategoryIcon, Chip, EmptyBlock, Segmented, Sheet, formatPaise, type Colors } from '../ui/common';
import { budgetCategoryKey, currentMonth, deleteBudget, getBudgetDashboard, progressFor, saveBudget, type BudgetProgress, type BudgetState } from '../services/budgetService';
import { previousMonth } from '../services/analyticsService';
import { getServiceDb } from '../services/transactionService';
import { FormField } from '../ui/formFields';
import type { CategoryView } from '../services/categoryService';

const STATE_TEXT: Record<BudgetState, string> = { within: 'On track', near: 'Near limit', exceeded: 'Over budget' };
/** Bar / pill fill per state. */
const stateFill = (s: BudgetState) => (s === 'within' ? palette.income : s === 'near' ? palette.warning : palette.danger);
function Bar({ percent, state, label }: { percent: number; state: BudgetState; label: string }) {
  const shown = Number.isFinite(percent) ? Math.max(0, Math.min(100, percent)) : 0;
  return <View accessible accessibilityRole="progressbar" accessibilityLabel={label} accessibilityValue={{ min: 0, max: 100, now: shown, text: `${percent}% used` }}
    style={{ height: 8, borderRadius: 4, backgroundColor: tint(palette.report, 0.12), overflow: 'hidden' }}>
    <View style={{ width: `${shown}%`, height: 8, borderRadius: 4, backgroundColor: stateFill(state) }} />
  </View>;
}

const statusTone = { within: 'success', near: 'warning', exceeded: 'danger' } as const;

function StatePill({ state, colors, label }: { state: BudgetState; colors: Colors; label?: string }) {
  return <StatusChip tone={statusTone[state]} label={label ?? STATE_TEXT[state]} colors={colors}
    icon={state === 'within' ? <CircleCheck size={14} color={palette.incomeText} /> : undefined} />;
}

export function BudgetsView({ scope, categories, colors, refreshKey, onSeeSpending }: {
  scope: string | null; categories: CategoryView[]; colors: Colors; refreshKey: number;
  onSeeSpending: (period: 'this' | 'prev') => void;
}) {
  const [month, setMonth] = useState(currentMonth());
  const [dashboard, setDashboard] = useState<Awaited<ReturnType<typeof getBudgetDashboard>> | null>(null);
  const [currentDashboard, setCurrentDashboard] = useState<typeof dashboard>(null);
  const rows = dashboard?.rows ?? [];
  const totalSpent = dashboard?.totalSpent ?? 0;
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [editing, setEditing] = useState<{ id?: string; category: string | null; amount: string } | null>(null);
  const [target, setTarget] = useState<'overall' | 'category'>('overall');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoadError('');
    try {
      const result = await getBudgetDashboard(getServiceDb(), scope, month);
      setDashboard(result);
      if (month === currentMonth()) setCurrentDashboard(result);
    }
    catch { setLoadError('Your budgets could not be loaded. Please try again.'); }
    finally { setLoading(false); }
  }, [scope, month]);
  useEffect(() => { void load(); }, [load, refreshKey]);

  const iconOf = useMemo(() => new Map(categories.map((c) => [c.name.toLowerCase(), c])), [categories]);
  const label = new Date(Number(month.slice(0, 4)), Number(month.slice(5)) - 1, 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
  const overall = rows.find((p) => p.budget.category === null) ?? null;
  const summary = useMemo(() => summarizeBudgets(rows, totalSpent), [rows, totalSpent]);
  const savedRows = (currentDashboard ?? dashboard)?.rows ?? [];
  const otherOverall = savedRows.some((row) => row.budget.category === null && row.budget.id !== editing?.id);
  const usedCategories = new Set(savedRows.filter((row) => row.budget.category && row.budget.id !== editing?.id)
    .map((row) => budgetCategoryKey(row.budget.category!)));
  const add = () => {
    setError(''); setTarget(otherOverall ? 'category' : 'overall');
    setEditing({ category: null, amount: '' });
  };
  const edit = (row: BudgetProgress) => {
    setError(''); setTarget(row.budget.category === null ? 'overall' : 'category');
    setEditing({ id: row.budget.id, category: row.budget.category, amount: String(row.budget.amount_paise / 100) });
  };
  const limit = Math.round(Number(editing?.amount ?? '') * 100);
  const valid = Number.isFinite(limit) && limit > 0 && (target === 'overall' ? !otherOverall : !!editing?.category);
  const preview = valid && currentDashboard && editing ? progressFor({
    ...(savedRows.find((row) => row.budget.id === editing.id)?.budget ?? {}),
    category: target === 'overall' ? null : editing.category, amount_paise: limit,
  } as BudgetProgress['budget'], target === 'overall' ? currentDashboard.totalSpent : currentDashboard.byCategory.get(budgetCategoryKey(editing.category ?? '')) ?? 0) : null;

  const save = async () => {
    if (!editing || !valid || busy) return;
    setError('');
    const rupees = Number(editing.amount);
    if (!Number.isFinite(rupees) || rupees <= 0) { setError('Enter an amount greater than zero.'); return; }
    setBusy(true);
    try {
      await saveBudget(getServiceDb(), scope, { id: editing.id, category: target === 'overall' ? null : editing.category, amountPaise: limit });
      setEditing(null); await load();
      if (month !== currentMonth()) setCurrentDashboard(await getBudgetDashboard(getServiceDb(), scope, currentMonth()));
    }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not save the budget.'); } finally { setBusy(false); }
  };

  return <View>
    <Segmented purple colors={colors} value={month === currentMonth() ? 'this' : 'prev'} onChange={(v) => { setLoading(true); setMonth(v === 'this' ? currentMonth() : previousMonth(currentMonth())); }} options={[['this', 'This month'], ['prev', 'Last month']] as const} />
    {loading ? <SkeletonDashboard cardColor={colors.card} borderColor={colors.border} />
    : loadError ? <View><EmptyBlock title="Couldn't load budgets" text={loadError} colors={colors} /><Button purple title="Try again" kind="ghost" onPress={() => { setLoading(true); void load(); }} /></View>
    : rows.length === 0 ? <><EmptyBlock title="No budgets yet" text="Set a monthly limit overall or for a category." colors={colors} />
      <PillButton label="+ Add budget" colors={colors} onPress={add} /></>
    : <>
      {summary && <Card colors={colors} style={{ marginTop: 12, gap: 9 }}>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
          <Text style={{ color: colors.muted, fontSize: 13 }}>{label} · {summary.overall ? 'Overall budget' : 'Budgets'}</Text>
          <StatePill colors={colors} state={summary.state} label={summary.overall ? undefined : summary.stateCount + ' ' + STATE_TEXT[summary.state].toLowerCase()} />
        </View>
        <AmountText paise={summary.used} colors={colors} sign="plain" style={{ fontSize: 30 }} />
        <Text style={{ color: colors.muted, fontSize: 12 }}>used of {formatPaise(summary.limit)}{summary.overall ? '' : ' across ' + summary.count + (summary.count === 1 ? ' budget' : ' budgets')}</Text>
        <Bar percent={budgetBarPercent(summary.used, summary.limit)} state={summary.state} label={summary.overall ? "Overall budget used" : "Category budgets used"} />
        {summary.outside > 0 && <View style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 7, backgroundColor: colors.canvas2 ?? colors.canvas, borderRadius: 14, paddingHorizontal: 8 }}>
          <Info size={15} color={colors.muted} />
          <Text style={{ flex: 1, color: colors.muted, fontSize: 12 }}>{formatPaise(summary.outside)} was spent in categories without a budget</Text>
          <PillButton label="See" colors={colors} onPress={() => onSeeSpending(month === currentMonth() ? 'this' : 'prev')} />
        </View>}
      </Card>}
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginVertical: 8 }}>
        <Text style={{ fontSize: 15, fontWeight: '500', color: colors.text }}>Category budgets</Text>
        <PillButton label="Add budget" colors={colors} onPress={add} icon={<Plus size={15} color={palette.report} />} />
      </View>
      {overall && <PillButton label="Edit overall budget" colors={colors} onPress={() => edit(overall)} />}
      {rows.filter((row) => row !== overall).map((p) => {
        const cat = iconOf.get((p.budget.category ?? '').toLowerCase());
        const name = p === overall ? 'Overall monthly budget' : categoryLabel(p.budget.category);
        return <Card key={p.budget.id} colors={colors} style={{ marginBottom: 10, padding: 14 }} accessibilityLabel={`${name}, ${STATE_TEXT[p.state]}, ${formatPaise(p.spentPaise)} of ${formatPaise(p.budget.amount_paise)}`} onPress={() => edit(p)}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <CategoryIcon icon={cat?.icon} color={cat?.color ?? palette.report} label={name} size={42} />
            <View style={{ flex: 1, marginHorizontal: 10, minWidth: 0 }}>
              <Text style={{ ...type.cardTitle, color: colors.text }} numberOfLines={1}>{name}</Text>
              <Text style={{ ...type.caption, color: colors.muted, fontVariant: ['tabular-nums'] }} numberOfLines={1}>{formatPaise(p.spentPaise)} of {formatPaise(p.budget.amount_paise)}</Text>
            </View>
            <StatePill state={p.state} colors={colors} />
          </View>
          <View style={{ marginTop: 10 }}><Bar percent={p.percentUsed} state={p.state} label={`${name} budget used`} /></View>
          <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 6, gap: 8 }}>
            <Text style={{ fontSize: 12, color: colors.muted }}>{p.percentUsed}% used</Text>
            <Text style={{ fontSize: 12, fontWeight: '500', color: p.remainingPaise < 0 ? palette.expenseText : colors.text }}>{formatPaise(Math.abs(p.remainingPaise))} {p.remainingPaise < 0 ? 'over' : 'left'}</Text>
          </View>
        </Card>;
      })}
    </>}

    <Sheet visible={editing !== null} onClose={() => setEditing(null)} title={editing?.id ? 'Edit budget' : 'New budget'} handlesOnly colors={colors}
      footer={<PillButton height={50} kind="filled" label="Save budget" colors={colors} disabled={!valid || busy} onPress={() => void save()} />}>
      <Text style={{ fontSize: 20, fontWeight: '500', color: colors.text }}>{editing?.id ? 'Edit budget' : 'New budget'}</Text>
      <Text style={{ fontSize: 13, color: colors.muted, marginBottom: 12 }}>Resets every month</Text>
      <Segmented purple colors={colors} options={[[ 'overall', 'Overall'], ['category', 'Category']] as const}
        value={target} onChange={setTarget} disabled={otherOverall ? ['overall'] : undefined} />
      {otherOverall && <Text style={{ fontSize: 12, color: colors.muted, marginTop: 6 }}>You already have an overall budget</Text>}
      {target === 'category' && <>
        <SectionLabel colors={colors}>Category</SectionLabel>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
          {categories.filter((category) => category.type === 'expense' && !['investment', 'credit card payment'].includes(category.name.toLowerCase())).map((category) => {
            const unavailable = usedCategories.has(budgetCategoryKey(category.name));
            const selected = budgetCategoryKey(editing?.category ?? '') === budgetCategoryKey(category.name);
            return <Pressable key={category.id} accessibilityRole="button" accessibilityState={{ selected, disabled: unavailable }}
              disabled={unavailable} onPress={() => editing && setEditing({ ...editing, category: category.name })}
              style={{ minHeight: 44, borderRadius: 22, paddingHorizontal: 9, flexDirection: 'row', alignItems: 'center', gap: 5,
                opacity: unavailable ? 0.5 : 1, backgroundColor: selected ? palette.purpleFill : colors.card, borderWidth: 0.5, borderColor: colors.border }}>
              {unavailable ? <CircleCheck size={16} color={colors.muted} /> :
                <CategoryIcon icon={category.icon} color={selected ? palette.onNavy : category.color} label={category.name} size={22} />}
              <Text style={{ color: selected ? palette.onNavy : colors.text, fontSize: 13 }}>{categoryLabel(category.name)}</Text>
            </Pressable>;
          })}
        </View>
      </>}
      <View style={{ marginTop: 12 }}><FormField amount label="Monthly limit" colors={colors} value={editing?.amount ?? ''}
        onChangeText={(amount) => editing && setEditing({ ...editing, amount })} keyboardType="decimal-pad" placeholder="0" /></View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>{[500, 1000, 2500, 5000].map((amount) => <Chip key={amount}
        label={formatPaise(amount * 100)} active={Number(editing?.amount) === amount} color={palette.purpleFill} colors={colors}
        onPress={() => editing && setEditing({ ...editing, amount: String(amount) })} />)}</View>
      {preview && <Card colors={colors} style={{ marginTop: 10, gap: 9 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}>
          <Text style={{ fontWeight: '500', color: colors.text }}>{target === 'overall' ? 'Total spending' : categoryLabel(editing?.category)} this month</Text>
          <StatePill state={preview.state} colors={colors} />
        </View>
        <Bar percent={preview.percentUsed} state={preview.state} label="Budget preview used" />
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
          <Text style={{ color: colors.muted, fontSize: 12 }}>{formatPaise(preview.spentPaise)} spent · {preview.percentUsed}% of {formatPaise(limit)}</Text>
          <Text style={{ color: preview.remainingPaise < 0 ? palette.expenseText : colors.text, fontSize: 12 }}>{formatPaise(Math.abs(preview.remainingPaise))} {preview.remainingPaise < 0 ? 'over' : 'left'}</Text>
        </View>
      </Card>}
      {!!error && <Text style={{ color: palette.expenseText, fontSize: 12 }} accessibilityLiveRegion="polite">{error}</Text>}
      {editing?.id && <Pressable accessibilityRole="button" style={{ minHeight: 44, justifyContent: 'center', alignItems: 'center' }}
        onPress={() => Alert.alert('Delete budget?', 'Your transactions are not affected.', [{ text: 'Cancel', style: 'cancel' },
          { text: 'Delete', style: 'destructive', onPress: () => { void deleteBudget(getServiceDb(), scope, editing.id!).then(async () => {
            setEditing(null); await load();
            if (month !== currentMonth()) setCurrentDashboard(await getBudgetDashboard(getServiceDb(), scope, currentMonth()));
          }).catch((reason) => setError(reason instanceof Error ? reason.message : 'Could not delete the budget.')); } }])}>
        <Text style={{ color: palette.expenseText, fontSize: 13, fontWeight: '500' }}>Delete budget</Text>
      </Pressable>}
    </Sheet>
  </View>;
}
