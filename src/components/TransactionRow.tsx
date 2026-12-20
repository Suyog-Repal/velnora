import { PaymentAppLogo, hasPaymentAppLogo } from '../ui/PaymentAppLogo';
import { CreditCard } from 'lucide-react-native';
import { reservedCategories, type Classification } from '../ui/transactionPresentation';
/**
 * The one transaction row of the app: the Transactions list, Home's recent list and a person's payments all use it.
 * Display only; formatting comes from transactionRowModel (unit tested).
 */
import { memo, useState, type ReactNode } from 'react';
import { Pressable, Text, View } from 'react-native';
import { palette, tint } from '../../theme';
import { type } from '../../typography';
import { ArrowDownLeft, CATEGORY_ICON_MAP, CloudOff, MapPin, MessageSquare, ReceiptIcon } from '../../icons';
import { RowMetaTag, ROW_META_TAG } from './RowMetaTag';
import { rowMetaParts, rowTagsWrap } from './transactionRowMetaModel';
import type { Colors } from '../ui/common';
import type { TransactionEntity } from '../db/types';
import { relativeDay, rowModel, timeOfDay, type RowDirection, type RowSyncState, type SourceTag } from './transactionRowModel';

export interface TransactionRowProps {
  name: string;
  category: string;
  /** Custom secondary text for histories that use the category as the title. */
  metadata?: string;
  classification?: Classification;
  /** Already signed and formatted ("−₹1,285", "+₹375"). */
  amount: string;
  direction: RowDirection;
  /** "9:41 pm" in the list, "Yesterday" / "6 Dec" in the compact variant. */
  when: string;
  source: SourceTag;
  sync: RowSyncState;
  /** Category colour and icon name (expense tile); income always uses the green tile. */
  categoryColor: string;
  categoryIcon?: string | null;
  needsReview?: boolean;
  hasLocation?: boolean;
  hasReceipt?: boolean;
  variant?: 'list' | 'compact';
  /** Divider under the row (inset to the text), off for the last row of a card. */
  divider?: boolean;
  colors: Colors;
  onPress?: () => void;
  /** Failed rows only: runs the app's normal sync again. */
  onRetry?: () => void;
}

const TILE = 42;

function CategoryTile({ direction, color, icon }: { direction: RowDirection; color: string; icon?: string | null }) {
  if (direction === 'income') {
    return <View style={{ width: TILE, height: TILE, borderRadius: 14, backgroundColor: tint(palette.income, 0.16), alignItems: 'center', justifyContent: 'center' }}>
      <ArrowDownLeft size={20} color={palette.incomeText} strokeWidth={2.2} />
    </View>;
  }
  const pascal = icon ? icon.split(/[-_\s]+/).map((w) => w.charAt(0).toUpperCase() + w.slice(1)).join('') : '';
  const Icon = pascal === 'CreditCard' ? CreditCard : (pascal && (CATEGORY_ICON_MAP[pascal] ?? CATEGORY_ICON_MAP[icon ?? ''])) || CATEGORY_ICON_MAP.Tag;
  return <View style={{ width: TILE, height: TILE, borderRadius: 14, backgroundColor: tint(color, 0.16), alignItems: 'center', justifyContent: 'center' }}>
    <Icon size={20} color={color} strokeWidth={2} />
  </View>;
}

function TransactionRowMeta(p: TransactionRowProps & { reserved: (typeof reservedCategories)[Classification] | null }) {
  const { category, time } = rowMetaParts(p.category, p.when, p.metadata, !!p.reserved);
  const [widths, setWidths] = useState<{ available: number; time: number; tags: Record<string, number> }>({ available: 0, time: 0, tags: {} });
  const measure = (key: string, width: number) => setWidths((current) => {
    if (Math.abs((key === 'available' ? current.available : key === 'time' ? current.time : current.tags[key]) - width) < 0.5) return current;
    if (key === 'available') return { ...current, available: width };
    if (key === 'time') return { ...current, time: width };
    return { ...current, tags: { ...current.tags, [key]: width } };
  });
  const sourceIcon = hasPaymentAppLogo(p.source.label)
    ? <PaymentAppLogo appId={p.source.label} size={ROW_META_TAG.logoSize} colors={p.colors} />
    : p.source.kind === 'sms' ? <MessageSquare size={12} color={palette.report} strokeWidth={2.4} /> : undefined;
  const tags: { key: string; node: ReactNode }[] = [];
  if (p.reserved) tags.push({ key: 'classification', node: <RowMetaTag label={p.reserved.chip}
    color={p.classification === 'investment' ? palette.report : p.colors.muted}
    backgroundColor={p.classification === 'investment' ? palette.emeraldSoft : palette.neutralBg} /> });
  tags.push({ key: 'source', node: <RowMetaTag label={p.source.label}
    color={p.source.kind === 'sms' ? palette.report : p.colors.muted}
    backgroundColor={p.source.kind === 'sms' ? tint(palette.report, 0.14) : (p.colors.canvas2 ?? p.colors.border)} icon={sourceIcon} /> });
  if (p.hasLocation) tags.push({ key: 'location', node: <View accessibilityLabel="Has location"><MapPin size={12} color={p.colors.muted} /></View> });
  if (p.hasReceipt) tags.push({ key: 'receipt', node: <View accessibilityLabel="Has receipt"><ReceiptIcon size={12} color={p.colors.muted} /></View> });
  const ready = widths.available > 0 && (!time || widths.time > 0) && tags.every(({ key }) => widths.tags[key] > 0);
  const wrap = ready && rowTagsWrap(widths.available, widths.time, tags.map(({ key }) => widths.tags[key]), !!category);
  const renderTags = () => tags.map(({ key, node }) => <View key={key} style={{ flexShrink: 0 }}
    onLayout={(event) => measure(key, event.nativeEvent.layout.width)}>{node}</View>);
  const tagStyle = wrap
    ? { flexDirection: 'row' as const, flexWrap: 'wrap' as const, alignItems: 'center' as const, columnGap: 6, rowGap: 4, marginTop: 4 }
    : { flexDirection: 'row' as const, alignItems: 'center' as const, columnGap: 6, marginLeft: 6, flexShrink: 0 };
  return <View style={{ minWidth: 0, marginTop: 2 }} onLayout={(event) => measure('available', event.nativeEvent.layout.width)}>
    <View style={{ flexDirection: 'row', alignItems: 'center', minWidth: 0 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', flexShrink: 1, minWidth: 0 }}>
        {category ? <Text numberOfLines={1} ellipsizeMode="tail" style={{ ...type.caption, color: p.colors.muted, flexShrink: 1, minWidth: 0 }}>{category}</Text> : null}
        {time ? <Text onLayout={(event) => measure('time', event.nativeEvent.layout.width)}
          style={{ ...type.caption, color: p.colors.muted, flexShrink: 0 }}>{category ? ` · ${time}` : time}</Text> : null}
      </View>
      {!wrap ? <View style={tagStyle}>{renderTags()}</View> : null}
    </View>
    {wrap ? <View style={tagStyle}>{renderTags()}</View> : null}
  </View>;
}

function TransactionRowBase(p: TransactionRowProps) {
  const income = p.direction === 'income';
  const reserved = p.classification ? reservedCategories[p.classification] : null;
  const syncWords = p.sync === 'failed' ? ', sync failed' : p.sync === 'pending' ? ', pending sync' : '';
  const spokenAmount = p.amount.replace('−', 'minus ');
  const details = p.metadata === undefined ? `${p.category}, ${spokenAmount}, ${p.when}` : `${p.metadata}, ${spokenAmount}`;
  return <Pressable onPress={p.onPress} disabled={!p.onPress} accessibilityRole="button"
    accessibilityLabel={`${income ? 'Income' : 'Expense'}, ${p.name}, ${details}, ${p.source.label}${p.needsReview ? ', needs review' : ''}${syncWords}`}
    android_ripple={{ color: tint(palette.emerald, 0.1) }}
    style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', minHeight: 64, paddingVertical: 11, opacity: pressed ? 0.85 : 1 })}>
    <CategoryTile direction={reserved ? 'expense' : p.direction} color={reserved?.color ?? p.categoryColor} icon={reserved?.icon ?? p.categoryIcon} />
    <View style={{ flex: 1, minWidth: 0, marginLeft: 12, marginRight: 10 }}>
      <Text numberOfLines={1} style={{ fontSize: 15, lineHeight: 20, fontWeight: '500', color: p.colors.text }}>{p.name}</Text>
      <TransactionRowMeta {...p} reserved={reserved} />
    </View>
    <View style={{ alignItems: 'flex-end', flexShrink: 0, maxWidth: '40%' }}>
      <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}
        style={{ fontSize: 15, lineHeight: 20, fontWeight: '500', fontVariant: ['tabular-nums'], color: income && !reserved ? palette.incomeText : p.colors.text }}>{p.amount}</Text>
      {p.needsReview ? <View style={{ marginTop: 3, paddingHorizontal: 6, paddingVertical: 1, borderRadius: 6, backgroundColor: tint(palette.warning, 0.16) }}>
        <Text style={{ fontSize: 11, lineHeight: 15, fontWeight: '600', color: palette.amber }}>Review</Text>
      </View> : null}
      {p.sync === 'pending' ? <View style={{ marginTop: 3 }} accessible accessibilityLabel="Pending sync"><CloudOff size={15} color={palette.amber} strokeWidth={2} /></View> : null}
      {p.sync === 'failed' ? <Pressable onPress={p.onRetry} disabled={!p.onRetry} accessibilityRole="button" accessibilityLabel="Sync failed. Retry"
        hitSlop={{ top: 10, bottom: 10, left: 12, right: 8 }}
        style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', marginTop: 3, minHeight: 24, opacity: pressed ? 0.6 : 1 })}>
        <CloudOff size={15} color={palette.expenseText} strokeWidth={2} />
        {p.onRetry ? <Text style={{ fontSize: 12, lineHeight: 16, fontWeight: '600', color: palette.expenseText, marginLeft: 4 }}>Retry</Text> : null}
      </Pressable> : null}
    </View>
    {p.divider ? <View pointerEvents="none" style={{ position: 'absolute', left: TILE + 12, right: 0, bottom: 0, height: 1, backgroundColor: p.colors.border }} /> : null}
  </Pressable>;
}

export const TransactionRow = memo(TransactionRowBase);

/**
 * A row straight from a stored transaction. Keeps the memo working: pass a stable `onOpen(tx)` / `onRetry`, not inline closures.
 */
function TransactionEntityRowBase({ tx, categoryColor, categoryIcon, variant = 'list', divider, colors, onOpen, onRetry }: {
  tx: TransactionEntity; categoryColor: string; categoryIcon?: string | null; variant?: 'list' | 'compact'; divider?: boolean; colors: Colors;
  onOpen?: (tx: TransactionEntity) => void; onRetry?: (tx: TransactionEntity) => void;
}) {
  const m = rowModel(tx);
  return <TransactionRow {...m} category={tx.presentation_kind ? reservedCategories[tx.presentation_kind].name : m.category} classification={tx.presentation_kind} variant={variant} divider={divider} colors={colors}
    when={variant === 'compact' ? relativeDay(tx.transaction_date) : timeOfDay(tx.transaction_date)}
    categoryColor={categoryColor} categoryIcon={categoryIcon}
    needsReview={tx.verification_status === 'needs_review'}
    hasLocation={tx.location_lat != null && tx.location_lng != null}
    hasReceipt={!!(tx.receipt_local_path || tx.receipt_remote_id)}
    onPress={onOpen ? () => onOpen(tx) : undefined} onRetry={m.sync === 'failed' && onRetry ? () => onRetry(tx) : undefined} />;
}

export const TransactionEntityRow = memo(TransactionEntityRowBase);
