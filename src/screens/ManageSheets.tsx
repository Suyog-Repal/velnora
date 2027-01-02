import { ChevronDown, ChevronUp, EllipsisVertical, Link2, LockKeyhole, Plus, Store, Trash2 } from 'lucide-react-native';
import { categoryIcon } from '../ui/categoryIcon';
import { PayeeAvatar } from '../components/PayeeAvatar';
import { FormField } from '../ui/formFields';
import { IconTile, PillButton, SectionLabel, StatusChip, cardSurface } from '../ui/display';
import { Group } from '../ui/rows';
import { groupCategories, merchantGroups, type MerchantGroup } from '../ui/profileDisplayModel';
import { categoryLabel, toTitleCase } from '../utils/format';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { palette, tint } from '../../theme';
import { CategoryIcon, Chip, EmptyBlock, Labeled, SearchField, Segmented, Sheet, type Colors } from '../ui/common';
import { CATEGORY_COLORS, CATEGORY_ICONS, countCategoryUsage, createCategory, deleteCategory, listCategories, updateCategory, type CategoryView } from '../services/categoryService';
import { applyAliasChanges, countByPayee, dismissSuggestion, forgetIdentity, linkName, listAliases, listDuplicateSuggestions, renameIdentity, unlinkAlias, type AliasChange, type MerchantAlias } from '../services/merchantAliasService';
import { createNameResolver, samePayee, normalizeMerchantKey, type DuplicateSuggestion } from '../services/payeeIdentity';
import { PayeeSuggestions, useKnownPayees } from '../components/PayeeNameTools';
import { getServiceDb } from '../services/transactionService';

export function CategoryManager({ visible, scope, colors, onClose, onChanged }: { visible: boolean; scope: string | null; colors: Colors; onClose: () => void; onChanged: () => void }) {
  const [type, setType] = useState<'expense' | 'income'>('expense');
  const [cats, setCats] = useState<CategoryView[]>([]);
  const [form, setForm] = useState<{ id?: string; name: string; type: 'income' | 'expense'; icon: string; color: string } | null>(null);
  const [error, setError] = useState('');
  const [moveFrom, setMoveFrom] = useState<{ cat: CategoryView; count: number } | null>(null);

  const load = useCallback(async () => setCats(await listCategories(getServiceDb(), scope)), [scope]);
  useEffect(() => { if (visible) void load(); }, [visible, load]);

  const save = async () => {
    if (!form) return;
    setError('');
    try {
      const db = getServiceDb();
      if (form.id) await updateCategory(db, scope, form.id, { name: form.name, icon: form.icon, color: form.color });
      else await createCategory(db, scope, { name: form.name, type: form.type, icon: form.icon, color: form.color });
      setForm(null); await load(); onChanged();
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save the category.'); }
  };
  const askDelete = async (cat: CategoryView) => {
    const count = await countCategoryUsage(getServiceDb(), scope, cat.name);
    if (count > 0) { setMoveFrom({ cat, count }); return; }
    Alert.alert(`Delete "${cat.name}"?`, 'No transactions use it.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Delete', style: 'destructive', onPress: () => { void deleteCategory(getServiceDb(), scope, cat.id).then(async () => { await load(); onChanged(); }); } }]);
  };

  const groups = groupCategories(cats, type);
  const edit = (c: CategoryView) => {
    setError(''); setForm({ id: c.id, name: c.name, type: c.type, icon: c.icon, color: c.color });
  };
  return <>
    <Sheet visible={visible && !form && !moveFrom} onClose={onClose} title="Categories" colors={colors} handlesOnly
      footer={<PillButton label="New category" kind="filled" height={50} colors={colors} icon={<Plus size={19} color={palette.onNavy} />}
        onPress={() => { setError(''); setForm({ name: '', type: 'expense', icon: 'Tag', color: CATEGORY_COLORS[0] }); }} />}>
      <Text style={sheetTitle(colors)}>Categories</Text>
      <Segmented purple colors={colors} value={type} onChange={setType} options={DIRECTIONS} />
      {groups.map((group) => <Group key={group.title} title={group.title} colors={colors}>
        {group.rows.map((c, index) => <View key={c.id} style={rowStyle(colors, index === group.rows.length - 1)}>
          <CategoryTile category={c} />
          <Text style={{ color: colors.text, flex: 1, fontSize: 15, fontWeight: '500' }}>{categoryLabel(c.name)}</Text>
          {group.system ? <LockKeyhole size={17} color={colors.muted} /> : c.isCustom ? <>
            <StatusChip label="Custom" tone="accent" colors={colors} />
            <Pressable accessibilityRole="button" accessibilityLabel={'Edit or delete ' + categoryLabel(c.name)} style={iconButton}
              onPress={() => Alert.alert(categoryLabel(c.name), undefined, [
                { text: 'Cancel', style: 'cancel' }, { text: 'Edit', onPress: () => edit(c) },
                { text: 'Delete', style: 'destructive', onPress: () => void askDelete(c) },
              ])}>
              <EllipsisVertical size={20} color={colors.muted} />
            </Pressable>
          </> : null}
        </View>)}
      </Group>)}
      {type === 'expense' && <Text style={{ color: colors.muted, fontSize: 12, marginTop: 10 }}>Used when you mark a payment as an investment or a card bill. They can’t be edited.</Text>}
    </Sheet>

    <Sheet visible={form !== null} onClose={() => setForm(null)} title={form?.id ? 'Edit category' : 'New category'} colors={colors} handlesOnly
      footer={<PillButton label="Save category" kind="filled" height={50} colors={colors} onPress={() => void save()} />}>
      <Text style={sheetTitle(colors)}>{form?.id ? 'Edit category' : 'New category'}</Text>
      <FormField label="Name" colors={colors} value={form?.name ?? ''} onChangeText={(name) => form && setForm({ ...form, name })} placeholder="For example, Pets" maxLength={40} />
      {!form?.id ? <Labeled sentence label="Type" colors={colors}><View style={{ flexDirection: 'row' }}>
        <Chip label="Expense" active={form?.type === 'expense'} onPress={() => form && setForm({ ...form, type: 'expense' })} colors={colors} />
        <Chip label="Income" active={form?.type === 'income'} onPress={() => form && setForm({ ...form, type: 'income' })} colors={colors} /></View></Labeled> : null}
      <Labeled sentence label="Icon" colors={colors}><View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{CATEGORY_ICONS.map((ic) =>
        <Pressable key={ic} onPress={() => form && setForm({ ...form, icon: ic })} accessibilityRole="button" accessibilityLabel={ic} accessibilityState={{ selected: form?.icon === ic }} style={{ borderWidth: 2, borderColor: form?.icon === ic ? palette.purpleFill : 'transparent', borderRadius: 24, minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}>
          <CategoryIcon icon={ic} color={form?.color ?? palette.report} label={ic} size={40} /></Pressable>)}</View></Labeled>
      <Labeled sentence label="Colour" colors={colors}><View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>{CATEGORY_COLORS.map((c) =>
        <Pressable key={c} onPress={() => form && setForm({ ...form, color: c })} accessibilityRole="button" accessibilityState={{ selected: form?.color === c }} accessibilityLabel={`Color ${c}`} style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: c, borderWidth: 3, borderColor: form?.color === c ? colors.text : 'transparent' }} />)}</View></Labeled>
      {error ? <Text style={{ color: palette.expenseText, marginBottom: 8 }}>{error}</Text> : null}
    </Sheet>

    <Sheet visible={moveFrom !== null} onClose={() => setMoveFrom(null)} title="Move transactions first" colors={colors}>
      <Text style={{ color: colors.muted, marginBottom: 12 }}>{moveFrom?.count} transaction{moveFrom?.count === 1 ? ' uses' : 's use'} "{moveFrom?.cat.name}". Choose a category to move them to; your history is kept. Budgets for this category are removed.</Text>
      {cats.filter((c) => c.type === moveFrom?.cat.type && c.id !== moveFrom?.cat.id).map((c) => <Pressable key={c.id} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 10 }} accessibilityRole="button"
        onPress={() => { const from = moveFrom!.cat; void deleteCategory(getServiceDb(), scope, from.id, c.id).then(async () => { setMoveFrom(null); await load(); onChanged(); }).catch((e) => Alert.alert('Could not delete', e instanceof Error ? e.message : '')); }}>
        <CategoryIcon icon={c.icon} color={c.color} label={c.name} size={36} /><Text style={{ color: colors.text, marginLeft: 12, fontWeight: '600' }}>Move to {c.name}</Text></Pressable>)}
    </Sheet>
  </>;
}

const DIRECTIONS = [['expense', 'Expense'], ['income', 'Income']] as const;
const sheetTitle = (colors: Colors) => ({ color: colors.text, fontSize: 20, fontWeight: '500' as const, marginBottom: 12 });
const iconButton = { minWidth: 44, minHeight: 44, alignItems: 'center' as const, justifyContent: 'center' as const };
const rowStyle = (colors: Colors, last: boolean) => ({ minHeight: 56, paddingHorizontal: 14, paddingVertical: 10, gap: 12,
  flexDirection: 'row' as const, alignItems: 'center' as const, borderBottomWidth: last ? 0 : StyleSheet.hairlineWidth, borderBottomColor: colors.border });
function CategoryTile({ category }: { category: CategoryView }) {
  const Icon = categoryIcon(category);
  return <IconTile size={40} color={category.color}><Icon size={19} color={category.color} /></IconTile>;
}

const REASONS: Record<DuplicateSuggestion['reason'], string> = {
  upi: 'Same UPI ID', phone: 'Same phone number', name: 'Similar names',
};
const paymentCount = (n: number) => `${n} payment${n === 1 ? '' : 's'}`;
const UNCHANGED = 'Amounts, balances and expected payments do not change, and you can undo this.';

/** Names Velnora shows for merchants and people: rename, link or separate names, and check possible duplicates. */
export function MerchantNamesManager({ visible, userId, colors, onClose, onChanged }: { visible: boolean; userId: string | null; colors: Colors; onClose: () => void; onChanged: () => void }) {
  const [rows, setRows] = useState<MerchantAlias[]>([]);
  const [payees, setPayees] = useState<Map<string, { name: string; count: number }>>(new Map());
  const [suggestions, setSuggestions] = useState<DuplicateSuggestion[]>([]);
  const [categories, setCategories] = useState<CategoryView[]>([]);
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [open, setOpen] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [history, setHistory] = useState<{ label: string; changes: AliasChange[] }[]>([]);
  // A slower load for an earlier account (or an earlier change) must never replace a newer one.
  const ticket = useRef(0);
  const load = useCallback(async () => {
    const mine = ++ticket.current;
    const db = getServiceDb();
    const [aliases, counts, pairs, cats] = await Promise.all([listAliases(db, userId), countByPayee(db, userId), listDuplicateSuggestions(db, userId), listCategories(db, userId)]);
    if (mine !== ticket.current) return;
    setRows(aliases); setPayees(counts); setSuggestions(pairs); setCategories(cats);
  }, [userId]);
  useEffect(() => {
    if (!visible) return;
    setSearch(''); setError(''); setOpen(null); setHistory([]); setRows([]); setPayees(new Map()); setSuggestions([]); setCategories([]);
    void Promise.resolve().then(load).catch(() => setError('Could not load merchant names.'));
    return () => { ticket.current += 1; };
  }, [visible, load]);
  const categoryByName = useMemo(() => new Map(categories.map((category) => [category.name.toLowerCase(), category])), [categories]);
  const shown = useMemo(() => merchantGroups(rows, payees, search), [rows, payees, search]);

  const run = async (label: string, change: () => Promise<AliasChange[]>, openNext?: string) => {
    if (busy) return;
    setBusy(true); setError('');
    try {
      const changes = await change();
      if (changes.length) setHistory((list) => [...list, { label, changes }]);
      if (openNext !== undefined) setOpen(normalizeMerchantKey(openNext));
      await load(); onChanged();
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save that change.'); } finally { setBusy(false); }
  };
  const undo = async () => {
    const last = history[history.length - 1];
    if (!last || busy) return;
    setBusy(true); setError('');
    try { await applyAliasChanges(getServiceDb(), userId, last.changes); setHistory((list) => list.slice(0, -1)); await load(); onChanged(); }
    catch { setError('Could not undo that change.'); } finally { setBusy(false); }
  };
  const countOf = (name: string) => payees.get(normalizeMerchantKey(name))?.count ?? 0;
  const rename = (group: MerchantGroup, name: string) => {
    const go = () => void run(`Renamed to ${toTitleCase(name)}`, () => renameIdentity(getServiceDb(), userId, group.name, name), name);
    // A name already linked to another payee means that payee.
    const target = createNameResolver(rows).resolveName(name);
    const taken = !samePayee(target, group.name) && (countOf(target) > 0 || merchantGroups(rows, payees, '').some((other) => other.key === normalizeMerchantKey(target)));
    if (!taken) { go(); return; }
    Alert.alert(`Link with ${toTitleCase(target)}?`, `${toTitleCase(target)} already has ${paymentCount(countOf(target))}. Both will be shown as one. ${UNCHANGED}`,
      [{ text: 'Cancel', style: 'cancel' }, { text: 'Link', onPress: go }]);
  };
  const link = (group: MerchantGroup, name: string) => Alert.alert(`Is ${toTitleCase(name)} the same as ${group.name}?`,
    `${countOf(name) ? `${paymentCount(countOf(name))} from` : 'Payments from'} ${toTitleCase(name)} will be shown as ${group.name}. ${UNCHANGED}`,
    [{ text: 'Cancel', style: 'cancel' }, { text: 'Link', onPress: () => void run(`Linked ${toTitleCase(name)}`, () => linkName(getServiceDb(), userId, name, group.name), group.name) }]);
  const confirmPair = (pair: DuplicateSuggestion) => {
    const use = (keep: string, other: string) => ({ text: `Use “${toTitleCase(keep)}”`, onPress: () => void run(`Linked ${toTitleCase(other)}`, () => linkName(getServiceDb(), userId, other, keep)) });
    Alert.alert('Which name should be shown?', `${toTitleCase(pair.a.name)} and ${toTitleCase(pair.b.name)} will be shown as one.${pair.caution ? ` ${pair.caution}` : ''} ${UNCHANGED}`,
      [{ text: 'Cancel', style: 'cancel' }, use(pair.a.name, pair.b.name), use(pair.b.name, pair.a.name)]);
  };
  const notSame = (pair: DuplicateSuggestion) => {
    setSuggestions((list) => list.filter((item) => item.key !== pair.key));
    void dismissSuggestion(getServiceDb(), userId, pair.key).catch(() => setError('Could not save that choice.'));
  };

  const last = history[history.length - 1];
  return <Sheet visible={visible} onClose={onClose} title="Merchant names" colors={colors} handlesOnly virtualized
    footer={last ? <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
      <Text accessibilityLiveRegion="polite" numberOfLines={2} style={{ color: colors.text, flex: 1 }}>{last.label}</Text>
      <PillButton label="Undo" colors={colors} disabled={busy} onPress={() => void undo()} />
    </View> : undefined}>
    <FlatList style={{ flexShrink: 1 }} contentContainerStyle={{ padding: 20, paddingTop: 0 }} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
      data={shown} keyExtractor={(row) => row.key} extraData={`${open}|${busy}`}
      ListHeaderComponent={<>
        <Text style={sheetTitle(colors)}>Merchant names</Text>
        <Text style={{ color: colors.muted, fontSize: 13, marginBottom: 14 }}>Choose how merchants and people are shown, and link the different names a bank uses for them. The bank’s own name is always kept.</Text>
        {suggestions.length > 0 && <View style={{ marginBottom: 14 }}>
          <SectionLabel colors={colors}>{`Possible duplicates · ${suggestions.length}`}</SectionLabel>
          {suggestions.slice(0, 3).map((pair) => <View key={pair.key} style={[cardSurface(colors), { padding: 14, gap: 8, marginBottom: 8 }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Link2 size={16} color={palette.report} />
              <Text style={{ color: colors.text, fontSize: 14, fontWeight: '500', flex: 1 }}>{toTitleCase(pair.a.name)} and {toTitleCase(pair.b.name)}</Text>
            </View>
            <Text style={{ color: colors.muted, fontSize: 12 }}>{REASONS[pair.reason]} · {pair.a.count} and {paymentCount(pair.b.count)}</Text>
            {!!pair.caution && <Text style={{ color: palette.amber, fontSize: 12 }}>{pair.caution}</Text>}
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <PillButton grow label="Same, link them" colors={colors} disabled={busy} onPress={() => confirmPair(pair)} />
              <PillButton grow kind="quiet" label="Not the same" colors={colors} disabled={busy} onPress={() => notSame(pair)} />
            </View>
          </View>)}
        </View>}
        <View style={{ marginBottom: 14 }}><SearchField pill purple colors={colors} value={search} onChangeText={setSearch} placeholder="Search merchants and people" /></View>
        {!!error && <Text accessibilityRole="alert" style={{ color: palette.expenseText, marginBottom: 10 }}>{error}</Text>}
      </>}
      ListEmptyComponent={<View style={{ alignItems: 'center' }}><IconTile color={palette.report}><Store size={20} color={palette.report} /></IconTile>
        <EmptyBlock title={search ? 'No matching merchants' : 'No saved names yet'} text={search ? 'Try another name or category.' : 'Search for a merchant or person to rename them, or tap Change name on a transaction.'} colors={colors} /></View>}
      renderItem={({ item, index }) => {
        const category = categoryByName.get(item.category?.toLowerCase() ?? '');
        const Icon = categoryIcon(category);
        const color = category?.color ?? colors.muted;
        const first = index === 0; const bottom = index === shown.length - 1;
        const expanded = open === item.key;
        const Chevron = expanded ? ChevronUp : ChevronDown;
        return <View style={[cardSurface(colors), {
          borderTopWidth: first ? StyleSheet.hairlineWidth : 0, borderBottomWidth: StyleSheet.hairlineWidth,
          borderTopLeftRadius: first ? 20 : 0, borderTopRightRadius: first ? 20 : 0,
          borderBottomLeftRadius: bottom ? 20 : 0, borderBottomRightRadius: bottom ? 20 : 0,
        }]}>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded }} accessibilityLabel={item.name} onPress={() => setOpen(expanded ? null : item.key)} style={[rowStyle(colors, true)]}>
            <PayeeAvatar name={item.name} size={40} dark={colors.canvas === palette.darkCanvas} />
            <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
              <Text style={{ color: colors.text, fontSize: 15, fontWeight: '500' }}>{item.name}</Text>
              {item.links.length > 0 && <Text numberOfLines={2} style={{ color: colors.muted, fontSize: 12 }}>Also {item.links.map((entry) => entry.text).join(', ')}</Text>}
              <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
                {!!item.category && <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 3, borderRadius: 999, backgroundColor: tint(color, 0.15) }}>
                  <Icon size={12} color={color} /><Text style={{ color: colors.text, fontSize: 11 }}>{categoryLabel(item.category)}</Text>
                </View>}
                <Text style={{ color: colors.muted, fontSize: 11 }}>{paymentCount(item.count)}</Text>
              </View>
            </View>
            <Chevron size={18} color={colors.muted} />
          </Pressable>
          {expanded && <MerchantEditor key={item.key} group={item} scope={userId} busy={busy} colors={colors} onRename={(name) => rename(item, name)} onLink={(name) => link(item, name)}
            onUnlink={(entry) => void run(`Separated ${entry.text}`, () => unlinkAlias(getServiceDb(), userId, entry.key))}
            onForget={() => void run(`Forgot ${item.name}`, () => forgetIdentity(getServiceDb(), userId, item.name))} />}
        </View>;
      }} />
  </Sheet>;
}

function MerchantEditor({ group, scope, busy, colors, onRename, onLink, onUnlink, onForget }: {
  group: MerchantGroup; scope: string | null; busy: boolean; colors: Colors;
  onRename: (name: string) => void; onLink: (name: string) => void; onUnlink: (entry: MerchantGroup['links'][number]) => void; onForget: () => void;
}) {
  const [name, setName] = useState(group.name);
  const [other, setOther] = useState('');
  const known = useKnownPayees(true, scope);
  return <View style={{ paddingHorizontal: 14, paddingBottom: 14, gap: 12 }}>
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
      <View style={{ flex: 1 }}><FormField compact label="Name to show" colors={colors} value={name} onChangeText={setName} maxLength={80} /></View>
      <PillButton label="Rename" height={48} colors={colors} disabled={busy || !name.trim() || name.trim() === group.name} onPress={() => onRename(name.trim())} />
    </View>
    {group.links.map((entry) => <View key={entry.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <View style={{ flex: 1 }}><Text style={{ color: colors.text, fontSize: 14 }}>{entry.text}</Text>
        <Text style={{ color: colors.muted, fontSize: 11 }}>{entry.upi ? 'UPI ID' : 'Linked name'}</Text></View>
      <PillButton kind="quiet" label="Unlink" accessibilityLabel={`Unlink ${entry.text}`} colors={colors} disabled={busy} onPress={() => onUnlink(entry)} />
    </View>)}
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 8 }}>
        <View style={{ flex: 1 }}><FormField compact label="Add another name" colors={colors} value={other} onChangeText={setOther} maxLength={80} placeholder="As the bank writes it" /></View>
        <PillButton label="Link" height={48} colors={colors} disabled={busy || !other.trim() || samePayee(other, group.name)} onPress={() => onLink(other.trim())} />
      </View>
      {!!other.trim() && <PayeeSuggestions query={other} known={known} exclude={group.name} colors={colors} onPick={setOther} />}
    </View>
    {group.saved && <PillButton kind="quiet" icon={<Trash2 size={16} color={palette.expenseText} />} label="Forget saved names and category" colors={colors} disabled={busy} onPress={onForget} />}
  </View>;
}
