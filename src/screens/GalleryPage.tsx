/**
 * Gallery (Quick access > Gallery, or Profile > Gallery): every photo, receipt and PDF attached to a transaction, by month.
 * It only reads the existing attachments; adding and removing stays in the transaction itself. Attachments backed up from
 * another device appear once this device knows them, and their files are downloaded when they are looked at.
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, FlatList, Image, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import * as Sharing from 'expo-sharing';
import { ArrowUpRight, CloudOff, FileText, ImageOff, Share2 } from 'lucide-react-native';
import { palette, radius, space } from '../../theme';
import { type } from '../../typography';
import { ChevronLeft, CircleAlert, Images, ReceiptIcon } from '../../icons';
import { API_URL } from '../../auth';
import { AttachmentViewer } from '../components/AttachmentViewer';
import { TransactionRepository } from '../db/repositories/transactionRepository';
import type { Session, TransactionEntity } from '../db/types';
import { expoAttachmentApi, expoAttachmentFs, namedCopy } from '../services/attachmentFiles';
import { attachmentLabel, isPdf } from '../services/attachmentKinds';
import type { CategoryView } from '../services/categoryService';
import { formatDisplayDate, transactionDay } from '../services/dateUtils';
import {
  GALLERY_COLUMNS, filterGallery, galleryCategories, galleryRows, loadGallery, resolveGalleryFile,
  type GalleryItem, type GalleryKind, type GalleryRowItem,
} from '../services/galleryService';
import { downloadReceipt } from '../services/receiptFiles';
import { getServiceDb } from '../services/transactionService';
import { categoryIcon } from '../ui/categoryIcon';
import { FilterChip, SearchField, Segmented, type Colors } from '../ui/common';
import { amountDisplay } from '../ui/displayModel';
import { IconTile, PillButton, cardSurface } from '../ui/display';
import { SkeletonBlock, SkeletonGroup, useReduceMotion } from '../ui/motion';
import { reservedCategories } from '../ui/transactionPresentation';
import { categoryLabel, toTitleCase } from '../utils/format';
import { TransactionSheet } from './TransactionSheet';

/** Checked file per item: a path, or null when it cannot be had right now. Missing key = not checked yet. */
type Files = Record<string, string | null>;
const GAP = 6;
const MAX_FILE_JOBS = 3;
const shareMime = (path: string, stored: string | null) => stored ?? (/\.png$/i.test(path) ? 'image/png' : /\.webp$/i.test(path) ? 'image/webp' : 'image/jpeg');
const KINDS = [['all', 'All'], ['images', 'Images'], ['pdfs', 'PDFs']] as const;
const itemLabel = (item: GalleryItem) => attachmentLabel(item.type, item.mimeType);
const dateText = (item: GalleryItem) => formatDisplayDate(transactionDay(item.date));

const Tile = memo(function Tile({ item, file, colors, onOpen, onNeed, onLeave }: {
  item: GalleryItem; file: string | null | undefined; colors: Colors;
  onOpen: (item: GalleryItem) => void; onNeed: (item: GalleryItem) => void; onLeave: (key: string) => void;
}) {
  const [broken, setBroken] = useState(false);
  const pdf = isPdf(item.mimeType); // shown by name: a cloud-only PDF is downloaded when it is opened, not when it scrolls by
  const uri = file === undefined ? item.uri : file;
  useEffect(() => {
    if (!pdf && !item.uri && file === undefined) onNeed(item);
  }, [item, pdf, file, onNeed]);
  useEffect(() => () => onLeave(item.key), [item.key, onLeave]);
  const unavailable = file === null || broken;
  return <Pressable onPress={() => onOpen(item)} accessibilityRole="imagebutton"
    accessibilityLabel={`${itemLabel(item)}${item.fileName ? ` ${item.fileName}` : ''}, ${toTitleCase(item.merchant)}, ${dateText(item)}, ${categoryLabel(item.category)}${unavailable ? ', not available right now' : ''}. Opens full screen.`}
    style={({ pressed }) => [s.tile, { backgroundColor: pdf ? palette.emeraldSoft : colors.canvas2 ?? colors.card, borderColor: colors.border, opacity: pressed ? 0.8 : 1 }]}>
    {pdf ? <View style={s.pdf}>
      <FileText size={30} strokeWidth={1.7} color={palette.report} />
      <Text numberOfLines={2} style={{ color: colors.text, fontSize: 11.5, lineHeight: 15, textAlign: 'center', marginTop: 6 }}>{item.fileName}</Text>
      <View style={s.pdfBadge}><Text style={s.pdfBadgeText}>PDF</Text></View>
      {unavailable ? <View style={{ position: 'absolute', left: 8, top: 8 }}><CloudOff size={14} color={colors.muted} /></View> : null}
    </View>
      : unavailable ? <View style={s.center}>
      {item.remoteId ? <CloudOff size={20} color={colors.muted} /> : <ImageOff size={20} color={colors.muted} />}
      <Text style={{ color: colors.muted, fontSize: 11, marginTop: 4 }}>Unavailable</Text>
    </View>
      : uri ? <Image key={file === undefined ? 'stored' : 'checked'} source={{ uri }} style={StyleSheet.absoluteFill} resizeMode="cover" resizeMethod="resize"
        onError={() => { if (file === undefined) onNeed(item); else setBroken(true); }} />
        : <Images size={20} color={colors.muted} />}
    {item.type === 'scan' ? <View style={s.badge}><ReceiptIcon size={12} color={palette.onNavy} /></View> : null}
  </Pressable>;
});

export function GalleryPage({ visible, scope, session, categories, colors, refreshKey, online, onClose, onChanged, onRetry }: {
  visible: boolean; scope: string | null; session: Session | null; categories: CategoryView[]; colors: Colors;
  /** Changes whenever saved transactions may have changed (edit, delete, sync). */
  refreshKey: number; online: boolean;
  onClose: () => void; onChanged: () => void; onRetry: (tx: TransactionEntity) => Promise<void>;
}) {
  const [items, setItems] = useState<GalleryItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<string | null>(null);
  const [kind, setKind] = useState<GalleryKind>('all');
  const [files, setFiles] = useState<Files>({});
  /** The viewer keeps the order it was opened with, so a sync in the background never swaps the photo on screen. */
  const [viewer, setViewer] = useState<{ keys: string[]; index: number } | null>(null);
  const [tx, setTx] = useState<TransactionEntity | null>(null);
  const reduce = useReduceMotion();
  const insets = useSafeAreaInsets();

  const loadRun = useRef(0);
  const load = useCallback(async () => {
    const run = ++loadRun.current;
    try {
      const next = await loadGallery(getServiceDb(), scope);
      if (run !== loadRun.current) return;
      setItems(next); setFailed(false);
      setFiles((f) => Object.fromEntries(Object.entries(f).filter(([, path]) => path !== null))); // try unavailable files again
    } catch { if (run === loadRun.current) setFailed(true); }
  }, [scope]);
  useEffect(() => {
    if (visible) { void load(); return; }
    loadRun.current += 1;
    setItems(null); setFailed(false); setQuery(''); setCategory(null); setKind('all'); setFiles({}); setViewer(null); setTx(null);
  }, [visible, load, refreshKey, online]);

  // File checks and downloads: a few at a time, the most recently shown first, dropped again when scrolled past unstarted.
  const sessionRef = useRef(session); sessionRef.current = session;
  const waiting = useRef(new Map<string, GalleryItem>());
  const running = useRef(new Map<string, Promise<string | null>>());
  const fetchFile = useCallback((item: GalleryItem): Promise<string | null> => {
    const active = running.current.get(item.key);
    if (active) return active;
    waiting.current.delete(item.key);
    const job = resolveGalleryFile(getServiceDb(), expoAttachmentFs, expoAttachmentApi(API_URL), sessionRef.current, item, (owner, id, remote) => downloadReceipt(API_URL, owner, id, remote))
      .then((path) => { setFiles((f) => ({ ...f, [item.key]: path })); return path; })
      .finally(() => { running.current.delete(item.key); pump.current(); });
    running.current.set(item.key, job);
    return job;
  }, []);
  const pump = useRef(() => undefined as void);
  pump.current = () => {
    while (running.current.size < MAX_FILE_JOBS && waiting.current.size) void fetchFile([...waiting.current.values()].pop()!);
  };
  const need = useCallback((item: GalleryItem) => {
    if (running.current.has(item.key)) return;
    waiting.current.delete(item.key); waiting.current.set(item.key, item);
    pump.current();
  }, []);
  const leave = useCallback((key: string) => { waiting.current.delete(key); }, []);

  const all = items ?? [];
  const chips = useMemo(() => galleryCategories(filterGallery(items ?? [], null, '', kind)), [items, kind]);
  const looks = useMemo(() => new Map([...Object.values(reservedCategories), ...categories].map((c) => [c.name.trim().toLowerCase(), c] as const)), [categories]);
  const selected = category && chips.some((c) => c.toLowerCase() === category.toLowerCase()) ? category : null;
  const shown = useMemo(() => filterGallery(items ?? [], selected, query, kind), [items, selected, query, kind]);
  const rows = useMemo(() => galleryRows(shown), [shown]);

  const byKey = useMemo(() => new Map((items ?? []).map((i) => [i.key, i])), [items]);
  const viewed = useMemo(() => (viewer?.keys ?? []).map((k) => byKey.get(k)).filter((i): i is GalleryItem => !!i), [viewer, byKey]);
  const viewerItems = useMemo(() => viewed.map((i) => ({ key: i.key, uri: files[i.key] ?? null, unavailable: files[i.key] === null, type: i.type, width: i.width, height: i.height, mimeType: i.mimeType, fileName: i.fileName, sizeBytes: i.sizeBytes })), [viewed, files]);
  const open = useCallback((item: GalleryItem) => setViewer({ keys: shown.map((i) => i.key), index: shown.indexOf(item) }), [shown]);
  const closeViewer = useCallback(() => setViewer(null), []);
  const onShow = (index: number) => {
    // The neighbours too, so the next swipe is ready; the one on screen goes last because the newest request runs first.
    for (const i of [viewed[index - 1], viewed[index + 1], viewed[index]]) if (i && typeof files[i.key] !== 'string') need(i);
  };

  const sharing = useRef(false);
  const share = async (item: GalleryItem) => {
    if (sharing.current) return;
    sharing.current = true;
    try {
      const path = await fetchFile(item);
      if (!path) { Alert.alert('Not available to share', 'This file is not on this device right now. Connect to the internet and try again.'); return; }
      if (!(await Sharing.isAvailableAsync())) { Alert.alert('Sharing is unavailable on this device.'); return; }
      const pdf = isPdf(item.mimeType);
      await Sharing.shareAsync(pdf ? await namedCopy(path, item.fileName) : path, { mimeType: shareMime(path, item.mimeType), dialogTitle: `Share ${pdf ? 'PDF' : itemLabel(item).toLowerCase()}` });
    } catch { Alert.alert('Could not share', 'Please try again.'); } finally { sharing.current = false; }
  };
  const openTransaction = async (item: GalleryItem) => {
    const found = await new TransactionRepository(getServiceDb()).getById(item.transactionId).catch(() => null);
    if (!found || found.deleted_at || (found.user_id ?? null) !== scope) { Alert.alert('This transaction is no longer available.'); void load(); return; }
    setViewer(null); setTx(found);
  };

  const details = (key: string) => {
    const item = byKey.get(key);
    if (!item) return null;
    const amount = amountDisplay(item.direction === 'income' ? item.amountPaise : -item.amountPaise).text;
    const note = item.description.trim();
    return <View style={[s.details, isPdf(item.mimeType) && s.overPage, { paddingBottom: Math.max(insets.bottom, 12) + 12 }]}>
      <View accessible>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: space.md }}>
          <Text style={[s.detailTitle, { flex: 1 }]} numberOfLines={2}>{toTitleCase(item.merchant)}</Text>
          <Text style={[s.detailTitle, { fontVariant: ['tabular-nums'] }]}>{amount}</Text>
        </View>
        <Text style={s.detailText}>{dateText(item)} · {categoryLabel(item.category)}</Text>
        {note && note.toLowerCase() !== item.merchant.trim().toLowerCase() ? <Text style={s.detailText} numberOfLines={2}>{note}</Text> : null}
      </View>
      <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
        <PillButton grow height={48} kind="tonal" colors={colors} label="Share" icon={<Share2 size={17} color={palette.report} />} onPress={() => void share(item)} />
        <PillButton grow height={48} kind="filled" colors={colors} label="Open transaction" icon={<ArrowUpRight size={17} color={palette.onNavy} />} onPress={() => void openTransaction(item)} />
      </View>
    </View>;
  };

  const renderRow = ({ item: row }: { item: GalleryRowItem }) => row.kind === 'month'
    ? <View style={s.month}><Text accessibilityRole="header" style={{ color: colors.text, fontSize: 16, fontWeight: '500' }}>{row.label}</Text>
      <Text style={{ color: colors.muted, fontSize: 12 }}>{row.count} {row.count === 1 ? 'item' : 'items'}</Text></View>
    : <View style={s.row}>
      {row.items.map((i) => <Tile key={i.key} item={i} file={files[i.key]} colors={colors} onOpen={open} onNeed={need} onLeave={leave} />)}
      {Array.from({ length: GALLERY_COLUMNS - row.items.length }, (_, n) => <View key={n} style={{ flex: 1 }} />)}
    </View>;

  return <Modal visible={visible} animationType={reduce ? 'none' : 'slide'} onRequestClose={onClose}>
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.canvas }}>
      <StatusBar style={colors.canvas === palette.darkCanvas ? 'light' : 'dark'} />
      <View style={s.header}>
        <Pressable onPress={onClose} accessibilityRole="button" accessibilityLabel="Back" style={[cardSurface(colors), s.back]}><ChevronLeft size={22} color={colors.text} /></Pressable>
        <View style={{ flex: 1 }}>
          <Text accessibilityRole="header" style={[type.heading, { color: colors.text }]}>Gallery</Text>
          <Text style={{ color: colors.muted, fontSize: 12 }}>Photos, receipts and PDFs from your transactions</Text>
        </View>
      </View>
      {all.length ? <>
        <View style={{ paddingHorizontal: space.lg }}>
          <SearchField purple pill colors={colors} value={query} onChangeText={setQuery} placeholder="Search merchant, note or file name" accessibilityLabel="Search gallery" />
          <View style={{ marginTop: space.md }}><Segmented purple options={KINDS} value={kind} onChange={setKind} colors={colors} /></View>
        </View>
        <ScrollView horizontal showsHorizontalScrollIndicator={false} keyboardShouldPersistTaps="handled" style={{ flexGrow: 0, flexShrink: 0 }} contentContainerStyle={s.chips}>
          <FilterChip label="All" accessibilityLabel="All categories" selected={selected === null} onPress={() => setCategory(null)} colors={colors} />
          {chips.map((c) => {
            const look = looks.get(c.toLowerCase());
            return <FilterChip key={c.toLowerCase()} label={categoryLabel(c)} accessibilityLabel={`${categoryLabel(c)} category`} icon={categoryIcon(look)} color={look?.color}
              selected={selected?.toLowerCase() === c.toLowerCase()} onPress={() => setCategory(c)} colors={colors} />;
          })}
        </ScrollView>
      </> : null}

      {failed && !items ? <Message colors={colors} icon={<CircleAlert size={26} color={palette.report} />} title="Couldn’t load your gallery" text="Your files are safe. Please try again." action="Try again" onAction={() => void load()} />
        : items === null ? <View style={{ paddingHorizontal: space.lg }}><SkeletonGroup label="Loading gallery">
          {[0, 1, 2, 3].map((r) => <View key={r} style={s.row}>{[0, 1, 2].map((c) => <SkeletonBlock key={c} style={{ flex: 1, height: undefined, aspectRatio: 1, borderRadius: radius.md }} />)}</View>)}
        </SkeletonGroup></View>
          : !items.length ? <Message colors={colors} icon={<Images size={26} color={palette.report} />} title="Nothing here yet" text="Add a photo, receipt or PDF to any transaction and it shows up here." />
            : !rows.length ? <Message colors={colors} icon={<Images size={26} color={palette.report} />} title="No matches" text="Nothing matches these filters." action="Clear filters" onAction={() => { setQuery(''); setCategory(null); setKind('all'); }} />
              : <FlatList data={rows} keyExtractor={(r) => `${r.kind}-${r.key}`} renderItem={renderRow} extraData={files}
                initialNumToRender={9} maxToRenderPerBatch={6} windowSize={7} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag"
                contentContainerStyle={{ paddingHorizontal: space.lg, paddingBottom: 32 }} />}

      <AttachmentViewer visible={viewer !== null} items={viewerItems} initialIndex={viewer?.index ?? 0} onClose={closeViewer} onShow={onShow} footer={details} />
      <TransactionSheet key={tx?.id ?? 'none'} tx={tx} session={session} categories={categories} colors={colors} onRetry={onRetry}
        onClose={() => { setTx(null); void load(); }} onChanged={onChanged} />
    </SafeAreaView>
  </Modal>;
}

function Message({ icon, title, text, action, onAction, colors }: { icon: React.ReactNode; title: string; text: string; action?: string; onAction?: () => void; colors: Colors }) {
  return <View style={s.message}>
    <IconTile circle size={60} color={palette.report}>{icon}</IconTile>
    <Text style={{ color: colors.text, ...type.cardTitle, marginTop: space.md }}>{title}</Text>
    <Text style={{ color: colors.muted, textAlign: 'center', marginTop: 6, marginBottom: space.lg }}>{text}</Text>
    {action && onAction ? <PillButton label={action} colors={colors} onPress={onAction} /> : null}
  </View>;
}

const s = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingHorizontal: space.lg, paddingVertical: space.md },
  back: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
  chips: { paddingHorizontal: space.lg, paddingVertical: space.md, gap: 8 },
  month: { flexDirection: 'row', alignItems: 'baseline', justifyContent: 'space-between', paddingTop: space.md, paddingBottom: 10 },
  row: { flexDirection: 'row', gap: GAP, marginBottom: GAP },
  tile: { flex: 1, aspectRatio: 1, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, overflow: 'hidden', alignItems: 'center', justifyContent: 'center' },
  pdf: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8, paddingBottom: 12 },
  pdfBadge: { position: 'absolute', right: 6, bottom: 6, paddingHorizontal: 7, paddingVertical: 2, borderRadius: 8, backgroundColor: palette.purpleFill },
  pdfBadgeText: { color: palette.onNavy, fontSize: 9.5, fontWeight: '700' },
  center: { alignItems: 'center', justifyContent: 'center' },
  badge: { position: 'absolute', right: 6, bottom: 6, width: 22, height: 22, borderRadius: 11, alignItems: 'center', justifyContent: 'center', backgroundColor: palette.purpleFill },
  message: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32, paddingBottom: 80 },
  details: { backgroundColor: 'rgba(0,0,0,0.72)', paddingHorizontal: space.lg, paddingTop: 14 },
  overPage: { backgroundColor: 'rgba(16,15,22,0.96)' }, // readable over a white page
  detailTitle: { color: palette.onNavy, fontSize: 17, fontWeight: '500' },
  detailText: { color: 'rgba(255,255,255,0.78)', fontSize: 13, marginTop: 4 },
});
