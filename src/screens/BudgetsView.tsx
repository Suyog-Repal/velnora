import { CircleCheck, Info, Plus } from 'lucide-react-native';
import { AmountText, PillButton, StatusChip } from '../ui/display';
import { budgetBarPercent, summarizeBudgets } from '../ui/dashboardModel';
import { categoryLabel } from '../utils/format';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Alert, ScrollView, Text, View } from 'react-native';
import { SkeletonDashboard } from '../ui/motion';
import { palette, tint } from '../../theme';
import { type } from '../../typography';
import { Button, Card, CategoryIcon, Chip, EmptyBlock, Input, Labeled, Segmented, Sheet, currencySymbol, formatPaise, type Colors } from '../ui/common';
import { currentMonth, deleteBudget, getBudgetDashboard, saveBudget, type BudgetProgress, type BudgetState } from '../services/budgetService';
import { previousMonth } from '../services/analyticsService';
import { getServiceDb } from '../services/transactionService';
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
  const [{ rows, totalSpent }, setDashboard] = useState<{ rows: BudgetProgress[]; totalSpent: number }>({ rows: [], totalSpent: 0 });
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [editing, setEditing] = useState<{ id?: string; category: string | null; amount: string } | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    setLoadError('');
    try { setDashboard(await getBudgetDashboard(getServiceDb(), scope, month)); }
    catch { setLoadError('Your budgets could not be loaded. Please try again.'); }
    finally { setLoading(false); }
  }, [scope, month]);
  useEffect(() => { void load(); }, [load, refreshKey]);

  const iconOf = useMemo(() => new Map(categories.map((c) => [c.name.toLowerCase(), c])), [categories]);
  const label = new Date(Number(month.slice(0, 4)), Number(month.slice(5)) - 1, 1).toLocaleDateString('en-IN', { month: 'long', year: 'numeric' });
  const overall = rows.find((p) => p.budget.category === null) ?? null;
  const summary = useMemo(() => summarizeBudgets(rows, totalSpent), [rows, totalSpent]);
  const add = () => { setError(''); setEditing({ category: null, amount: '' }); };
  const edit = (p: BudgetProgress) => setEditing({ id: p.budget.id, category: p.budget.category, amount: String(p.budget.amount_paise / 100) });

  const save = async () => {
    if (!editing) return;
    setError('');
    const rupees = Number(editing.amount);
    if (!Number.isFinite(rupees) || rupees <= 0) { setError('Enter an amount greater than zero.'); return; }
    try { await saveBudget(getServiceDb(), scope, { id: editing.id, category: editing.category, amountPaise: Math.round(rupees * 100) }); setEditing(null); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : 'Could not save the budget.'); }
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
          <Text style={{ color: colors.muted, fontSize: 13 }}>{label} · Budgets</Text>
          <StatePill colors={colors} state={summary.state} label={summary.stateCount + ' ' + STATE_TEXT[summary.state].toLowerCase()} />
        </View>
        <AmountText paise={summary.used} colors={colors} sign="plain" style={{ fontSize: 30 }} />
        <Text style={{ color: colors.muted, fontSize: 12 }}>used of {formatPaise(summary.limit)} across {summary.count} {summary.count === 1 ? 'budget' : 'budgets'}</Text>
        <Bar percent={budgetBarPercent(summary.used, summary.limit)} state={summary.state} label="Category budgets used" />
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
      {rows.map((p) => {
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

    <Sheet visible={editing !== null} onClose={() => setEditing(null)} title={editing?.id ? 'Edit budget' : 'New monthly budget'} colors={colors}>
      <Labeled sentence label="Applies to" colors={colors}>
        <ScrollView horizontal showsHorizontalScrollIndicator={false}>
          <Chip color={palette.purpleFill} label="Overall" active={editing?.category == null} onPress={() => editing && setEditing({ ...editing, category: null })} colors={colors} />
          {categories.filter((c) => c.type === 'expense').map((c) => <Chip key={c.id} label={categoryLabel(c.name)} color={palette.purpleFill} active={editing?.category?.toLowerCase() === c.name.toLowerCase()} onPress={() => editing && setEditing({ ...editing, category: c.name })} colors={colors} />)}
        </ScrollView>
      </Labeled>
      <Labeled sentence label={`Monthly limit (${currencySymbol()})`} colors={colors}><Input purple colors={colors} value={editing?.amount ?? ''} onChangeText={(t) => editing && setEditing({ ...editing, amount: t })} keyboardType="decimal-pad" placeholder="e.g. 5000" /></Labeled>
      {error ? <Text style={{ color: palette.expenseText, marginBottom: 8 }}>{error}</Text> : null}
      <Button purple title="Save budget" onPress={() => void save()} />
      {editing?.id ? <Button purple title="Delete budget" kind="danger" onPress={() => Alert.alert('Delete budget?', 'Your transactions are not affected.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: () => { void deleteBudget(getServiceDb(), scope, editing.id!).then(() => { setEditing(null); return load(); }); } }])} /> : null}
    </Sheet>
  </View>;
}
