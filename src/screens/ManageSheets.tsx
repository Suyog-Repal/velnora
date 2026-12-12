import { EllipsisVertical, LockKeyhole, Plus, Store, Tag, Trash2 } from 'lucide-react-native';
import { CATEGORY_ICON_MAP } from '../../icons';
import { PayeeAvatar } from '../components/PayeeAvatar';
import { FormField } from '../ui/formFields';
import { IconTile, PillButton, SectionLabel, StatusChip, cardSurface } from '../ui/display';
import { Group } from '../ui/rows';
import { groupCategories, merchantDisplayRows } from '../ui/profileDisplayModel';
import { categoryLabel, toTitleCase } from '../utils/format';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { palette, tint } from '../../theme';
import { CategoryIcon, Chip, EmptyBlock, Labeled, SearchField, Segmented, Sheet, type Colors } from '../ui/common';
import { CATEGORY_COLORS, CATEGORY_ICONS, countCategoryUsage, createCategory, deleteCategory, listCategories, updateCategory, type CategoryView } from '../services/categoryService';
import { listAliases, removeAlias, type MerchantAlias } from '../services/merchantAliasService';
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
function categoryIcon(category?: Pick<CategoryView, 'name' | 'icon'>) {
  if (category?.name.toLowerCase() === 'utilities') return CATEGORY_ICON_MAP.Utilities;
  if (category?.name.toLowerCase() === 'credit card payment') return CATEGORY_ICON_MAP.CreditCard;
  if (category?.name.toLowerCase() === 'investment') return CATEGORY_ICON_MAP.TrendingUp;
  const key = category?.icon.split(/[-_\s]+/).map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join('') ?? '';
  return CATEGORY_ICON_MAP[key] ?? Tag;
}
function CategoryTile({ category }: { category: CategoryView }) {
  const Icon = categoryIcon(category);
  return <IconTile size={40} color={category.color}><Icon size={19} color={category.color} /></IconTile>;
}

export function MerchantNamesManager({ visible, userId, colors, onClose }: { visible: boolean; userId: string | null; colors: Colors; onClose: () => void }) {
  const [rows, setRows] = useState<MerchantAlias[]>([]);
  const [categories, setCategories] = useState<CategoryView[]>([]);
  const [search, setSearch] = useState('');
  const [error, setError] = useState('');
  const [pending, setPending] = useState<string[]>([]);
  const timers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  useEffect(() => {
    if (!visible) return;
    let live = true;
    setSearch(''); setError(''); setRows([]); setCategories([]);
    if (userId) void Promise.all([listAliases(getServiceDb(), userId), listCategories(getServiceDb(), userId)])
      .then(([aliases, cats]) => { if (live) { setRows(aliases); setCategories(cats); } })
      .catch(() => { if (live) setError('Could not load merchant names.'); });
    return () => { live = false; };
  }, [visible, userId]);
  const categoryByName = useMemo(() => new Map(categories.map((category) => [category.name.toLowerCase(), category])), [categories]);
  const shown = useMemo(() => merchantDisplayRows(rows, search).filter((row) => !pending.includes(row.id)), [rows, search, pending]);
  const undo = () => {
    const id = pending[pending.length - 1];
    const timer = timers.current.get(id);
    if (!timer) return;
    clearTimeout(timer); timers.current.delete(id); setPending((ids) => ids.filter((value) => value !== id));
  };
  const remove = (row: MerchantAlias) => {
    if (!userId || timers.current.has(row.id)) return;
    setPending((ids) => [...ids, row.id]);
    timers.current.set(row.id, setTimeout(() => {
      void Promise.resolve().then(() => removeAlias(getServiceDb(), userId, row.id))
        .then(() => setRows((current) => current.filter((item) => item.id !== row.id)))
        .catch(() => setError('Could not remove that merchant.'))
        .finally(() => { timers.current.delete(row.id); setPending((ids) => ids.filter((value) => value !== row.id)); });
    }, 5000));
  };
  return <Sheet visible={visible} onClose={onClose} title="Merchant names" colors={colors} handlesOnly virtualized
    footer={pending.length ? <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
      <Text accessibilityLiveRegion="polite" style={{ color: colors.text }}>Merchant removed</Text>
      <PillButton label="Undo" colors={colors} onPress={undo} />
    </View> : undefined}>
    <FlatList style={{ flexShrink: 1 }} contentContainerStyle={{ padding: 20, paddingTop: 0 }} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
      data={shown} keyExtractor={(row) => row.id}
      ListHeaderComponent={<>
        <Text style={sheetTitle(colors)}>Merchant names</Text>
        <Text style={{ color: colors.muted, fontSize: 13, marginBottom: 14 }}>Velnora remembers the name and category you chose for a merchant and fills them in next time.</Text>
        {!!userId && <View style={{ marginBottom: 14 }}><SearchField pill purple colors={colors} value={search} onChangeText={setSearch} placeholder="Search merchants" /></View>}
        {!!error && <Text style={{ color: palette.expenseText }}>{error}</Text>}
      </>}
      ListEmptyComponent={!userId ? <EmptyBlock title="Sign in to use this" text="Merchant names are remembered per account. Create an account to teach Velnora your corrections." colors={colors} />
        : <View style={{ alignItems: 'center' }}><IconTile color={palette.report}><Store size={20} color={palette.report} /></IconTile>
          <EmptyBlock title={search ? 'No matching merchants' : 'No saved merchants yet'} text={search ? 'Try another name or category.' : 'Corrections you choose to remember appear here.'} colors={colors} /></View>}
      renderItem={({ item, index }) => {
        const category = categoryByName.get(item.category?.toLowerCase() ?? '');
        const Icon = categoryIcon(category);
        const color = category?.color ?? colors.muted;
        const first = index === 0; const last = index === shown.length - 1;
        return <View style={[cardSurface(colors), rowStyle(colors, last), {
          borderTopWidth: first ? StyleSheet.hairlineWidth : 0, borderBottomWidth: StyleSheet.hairlineWidth,
          borderTopLeftRadius: first ? 20 : 0, borderTopRightRadius: first ? 20 : 0,
          borderBottomLeftRadius: last ? 20 : 0, borderBottomRightRadius: last ? 20 : 0,
        }]}>
          <PayeeAvatar name={item.name} size={40} dark={colors.canvas === palette.darkCanvas} />
          <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
            <Text style={{ color: colors.text, fontSize: 15, fontWeight: '500' }}>{item.name}</Text>
            {!!item.renamedFrom && <Text style={{ color: colors.muted, fontSize: 12 }}>Renamed from “{item.renamedFrom}”</Text>}
            <View style={{ alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 3,
              borderRadius: 999, backgroundColor: tint(color, 0.15) }}>
              {!!item.category && <Icon size={12} color={color} />}
              <Text style={{ color: colors.text, fontSize: 11 }}>{item.category ? categoryLabel(item.category) : 'No category'}</Text>
            </View>
          </View>
          <Pressable style={iconButton} accessibilityRole="button" accessibilityLabel={'Remove ' + item.name} onPress={() => remove(item)}>
            <Trash2 size={19} color={colors.muted} />
          </Pressable>
        </View>;
      }} />
  </Sheet>;
}
