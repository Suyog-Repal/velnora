import type { ReactNode } from 'react';
import { Text, View, type LayoutChangeEvent } from 'react-native';

/** The same 20px tag for classification, source, and payment apps in transaction rows. */
export const ROW_META_TAG = { minHeight: 20, fontSize: 11, paddingHorizontal: 8, radius: 6, iconGap: 4, logoSize: 14 } as const;

export function RowMetaTag({ label, color, backgroundColor, icon, onLayout }: {
  label: string; color: string; backgroundColor: string; icon?: ReactNode; onLayout?: (event: LayoutChangeEvent) => void;
}) {
  return <View accessible accessibilityLabel={label} onLayout={onLayout} style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center',
    minHeight: ROW_META_TAG.minHeight, borderRadius: ROW_META_TAG.radius, backgroundColor,
    paddingHorizontal: ROW_META_TAG.paddingHorizontal, gap: ROW_META_TAG.iconGap, flexShrink: 0 }}>
    {icon}
    <Text numberOfLines={1} style={{ color, fontSize: ROW_META_TAG.fontSize, lineHeight: 12, fontWeight: '600', includeFontPadding: false }}>{label}</Text>
  </View>;
}
