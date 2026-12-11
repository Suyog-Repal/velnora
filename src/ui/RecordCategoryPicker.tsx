import { memo, useEffect, useRef, useState, type ComponentRef } from 'react';
import { Keyboard, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { CATEGORY_ICON_MAP } from '../../icons';
import { palette, radius } from '../../theme';
import type { CategoryView } from '../services/categoryService';
import { categoryLabel } from '../utils/format';
import { Sheet, type Colors } from './common';
import { SectionLabel } from './display';
import { useReduceMotion } from './motion';

export const RecordCategoryPicker = memo(function RecordCategoryPicker({ names, categories, value, onChange, colors }: {
  names: string[]; categories: CategoryView[]; value: string; onChange: (name: string) => void; colors: Colors;
}) {
  const [open, setOpen] = useState(false);
  const [left, setLeft] = useState<number | null>(null);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const reduce = useReduceMotion();
  useEffect(() => { if (left !== null) scroll.current?.scrollTo({ x: Math.max(0, left - 8), animated: !reduce }); }, [left, value, reduce]);
  const render = (name: string, full: boolean) => {
    const category = categories.find((item) => item.name.toLowerCase() === name.toLowerCase());
    const key = category?.icon?.split(/[-_\s]+/).map((word) => word.charAt(0).toUpperCase() + word.slice(1)).join('') ?? '';
    const Icon = CATEGORY_ICON_MAP[key] ?? CATEGORY_ICON_MAP.Tag;
    const active = name.toLowerCase() === value.toLowerCase();
    return <Pressable key={name} accessibilityRole="radio" accessibilityState={{ checked: active }}
      onLayout={!full && active ? ({ nativeEvent }) => setLeft(nativeEvent.layout.x) : undefined}
      onPress={() => { onChange(name); if (full) setOpen(false); }}
      style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, borderRadius: radius.pill, borderWidth: StyleSheet.hairlineWidth, borderColor: active ? palette.purpleFill : colors.border, backgroundColor: active ? palette.purpleFill : colors.card }}>
      <Icon size={17} color={active ? palette.onNavy : category?.color ?? palette.report} />
      <Text style={{ color: active ? palette.onNavy : colors.text, fontSize: 13, fontWeight: '500' }}>{categoryLabel(name)}</Text>
    </Pressable>;
  };
  return <>
    <View style={{ flexDirection: 'row', alignItems: 'flex-end', justifyContent: 'space-between' }}>
      <SectionLabel colors={colors}>Category</SectionLabel>
      <Pressable onPress={() => { Keyboard.dismiss(); setOpen(true); }} accessibilityRole="button" style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 }}>
        <Text style={{ color: palette.report, fontSize: 13 }}>See all</Text>
      </Pressable>
    </View>
    <ScrollView ref={scroll} horizontal keyboardShouldPersistTaps="handled" showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 8 }}>{names.map((name) => render(name, false))}</ScrollView>
    {open && <Sheet visible colors={colors} title="Categories" handlesOnly onClose={() => setOpen(false)}>
      <SectionLabel colors={colors}>Categories</SectionLabel>
      <View style={{ gap: 7 }}>{names.map((name) => render(name, true))}</View>
    </Sheet>}
  </>;
});
