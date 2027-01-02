/**
 * One PDF inside the full-screen attachment viewer. The pages are drawn by Android's own PDF engine from the app-private
 * file: nothing is uploaded and no network is needed. Scrolling, pinch and double-tap zoom belong to the native reader; a
 * single tap shows / hides the viewer's controls. A PDF it cannot open offers another app instead.
 */
import { memo, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, StyleSheet, Text, View, type GestureResponderEvent } from 'react-native';
import { ExternalLink, FileText, FileWarning, LockKeyhole } from 'lucide-react-native';
import PdfRendererView from 'react-native-pdf-renderer';
import { palette } from '../../theme';
import { openPdfWith } from '../services/attachmentFiles';
import { isZoomed, type Size } from '../ui/zoomMath';
import type { ViewerItem } from './AttachmentViewer';

/** Height of the viewer's top bar and, under it, of the page number: both kept free so they never cover the document. */
const TOP = 98;
const PAGE_ROW = 30;
const DOUBLE_TAP_MS = 300;
const PROBLEMS = {
  password: { title: 'This PDF is password protected', text: 'Velnora cannot unlock it. Open it in a PDF app that asks for the password.' },
  invalid: { title: 'This PDF could not be opened', text: 'The file may be damaged. You can try it in another app.' },
};

export const PdfPage = memo(function PdfPage({ item, view, active, resets, onZoomChange, onPinchStart, onTap, onScrolled }: {
  item: ViewerItem; view: Size; active: boolean; resets: Map<string, () => void>;
  onZoomChange: (zoomed: boolean) => void; onPinchStart: () => void; onTap: () => void; /** Another page came on screen. */ onScrolled: () => void;
}) {
  const [problem, setProblem] = useState<keyof typeof PROBLEMS | null>(null);
  const [page, setPage] = useState<{ at: number; of: number } | null>(null);
  const [opening, setOpening] = useState(0);
  const at = useRef(-1);
  // Only the document on screen is open; leaving it frees its pages and it starts again at page one.
  useEffect(() => { if (!active) { at.current = -1; setPage(null); setProblem(null); } }, [active]);
  useEffect(() => {
    // Fit to screen reopens the reader on the same page. Its own zoom reset keeps hold of the next sideways swipe after a pinch.
    resets.set(item.key, () => { setOpening((n) => n + 1); onZoomChange(false); });
    return () => { resets.delete(item.key); };
  }, [item.key, resets, onZoomChange]);

  const onPageChange = (index: number, total: number) => {
    if (index < 0 || total < 1) return;
    if (at.current >= 0 && at.current !== index) onScrolled();
    at.current = index;
    setPage({ at: index, of: total });
  };

  // Single tap, read from the raw touches so the native reader keeps every gesture. Waits for a possible double tap (zoom).
  const lastTap = useRef(0);
  const down = useRef({ x: 0, y: 0, at: 0, multi: false, second: false });
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), [active]);
  const onTouchStart = (e: GestureResponderEvent) => {
    const t = e.nativeEvent;
    clearTimeout(timer.current);
    if (t.touches.length >= 2) { down.current.multi = true; onPinchStart(); return; }
    down.current = { x: t.pageX, y: t.pageY, at: Date.now(), multi: false, second: Date.now() - lastTap.current < DOUBLE_TAP_MS }; // timed like Android's own double tap
  };
  const onTouchEnd = (e: GestureResponderEvent) => {
    const t = e.nativeEvent; const d = down.current; const now = Date.now();
    if (d.multi || t.touches.length || Math.hypot(t.pageX - d.x, t.pageY - d.y) > 12 || now - d.at > 300) { lastTap.current = 0; return; }
    if (d.second) { lastTap.current = 0; return; }
    lastTap.current = now;
    timer.current = setTimeout(onTap, DOUBLE_TAP_MS);
  };

  const openWith = () => {
    if (item.uri) openPdfWith(item.uri, item.fileName).catch(() => Alert.alert('No app could open this PDF', 'Install a PDF app and try again.'));
  };

  const message = problem ? PROBLEMS[problem] : null;
  return <View style={{ width: view.width, height: view.height, paddingTop: TOP + PAGE_ROW }} onTouchStart={onTouchStart} onTouchEnd={onTouchEnd}>
    {message ? <View style={styles.center}>
      <View style={styles.icon}>{problem === 'password' ? <LockKeyhole size={30} color={palette.onNavy} /> : <FileWarning size={30} color={palette.onNavy} />}</View>
      <Text accessibilityRole="header" style={styles.title}>{message.title}</Text>
      <Text style={styles.text}>{message.text}</Text>
      <Pressable onPress={openWith} accessibilityRole="button" accessibilityLabel="Open with another app" style={({ pressed }) => [styles.button, { opacity: pressed ? 0.8 : 1 }]}>
        <ExternalLink size={17} color={palette.onNavy} /><Text style={styles.buttonText}>Open with…</Text>
      </Pressable>
    </View>
      : item.unavailable ? <View style={styles.center}>
        <View style={styles.icon}><FileText size={30} color={palette.onNavy} /></View>
        <Text style={styles.text}>This PDF is not on this device right now. If it was backed up, connect to the internet and open it again.</Text>
      </View>
        : <>
          {item.uri && active ? <PdfRendererView key={opening} source={item.uri} initialPageIndex={Math.max(0, at.current)} style={styles.reader} distanceBetweenPages={10} maxZoom={4}
            onPageChange={onPageChange} onScaleChange={(s) => onZoomChange(isZoomed(s))} onError={(e) => { onZoomChange(false); setProblem(e.reason); }} /> : null}
          {page ? <View pointerEvents="none" style={styles.pill} accessibilityLiveRegion="polite"><Text style={styles.pillText}>Page {page.at + 1} of {page.of}</Text></View>
            : <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.center]}><ActivityIndicator color={palette.onNavy} /><Text style={styles.text}>Opening PDF…</Text></View>}
        </>}
  </View>;
});

const styles = StyleSheet.create({
  reader: { flex: 1, backgroundColor: '#000000' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 36, paddingBottom: 120 },
  icon: { width: 68, height: 68, borderRadius: 34, alignItems: 'center', justifyContent: 'center', backgroundColor: palette.purpleFill, marginBottom: 16 },
  title: { color: palette.onNavy, fontSize: 18, fontWeight: '500', textAlign: 'center' },
  text: { color: 'rgba(255,255,255,0.72)', fontSize: 14, lineHeight: 20, textAlign: 'center', marginTop: 8 },
  button: { minHeight: 48, marginTop: 20, paddingHorizontal: 22, borderRadius: 24, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: palette.purpleFill },
  buttonText: { color: palette.onNavy, fontSize: 15, fontWeight: '500' },
  pill: { position: 'absolute', top: TOP, height: PAGE_ROW, alignSelf: 'center', justifyContent: 'center' },
  pillText: { color: palette.onNavy, fontSize: 12.5, fontWeight: '500', fontVariant: ['tabular-nums'] },
});
