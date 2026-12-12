import { CircleAlert, CircleCheck, ChevronRight, ExternalLink, ShieldAlert, ShieldCheck, TriangleAlert } from 'lucide-react-native';
import { cardSurface, IconTile, PillButton, SectionLabel, StatusChip } from '../ui/display';
import { captureOverall } from '../ui/profileDisplayModel';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Alert, AppState, Pressable, Share, StyleSheet, Text, View } from 'react-native';
import { palette, tint } from '../../theme';
import { FileText } from '../../icons';
import { getDisabledCaptureSources, openCaptureSettings, readCaptureHealth, requestListenerRebind } from '../../sms';
import {
  RESTRICTED_STEPS, STATUS_LABELS, buildHealthRows, buildQueueRows, manufacturerGuide, showRestrictedGuide,
  type CaptureHealthRaw, type QueueSummaryRaw, type SettingsPageId,
} from '../services/captureHealth';
import { REASON_LABELS, formatCaptureLog, originLabel, sanitizeLogRows, type CaptureLogRow } from '../services/captureLog';
import { resolveCaptureSources } from '../services/captureSources';
import { getStagingStore } from '../services/smsStagingService';
import { Button, Sheet, type Colors } from '../ui/common';
import { ActionRow, Group, InfoRow, NavRow } from '../ui/rows';
import { showToast } from '../ui/Toast';

const SHOWN_LOG_ROWS = 100;
const when = (at: number) => new Date(at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });

export function useCaptureOverview(active: boolean) {
  const [state, setState] = useState<ReturnType<typeof captureOverall> | null>(null);
  useEffect(() => {
    if (!active) return;
    const refresh = () => {
      const health = readCaptureHealth();
      setState(health ? captureOverall(buildHealthRows(health, resolveCaptureSources(getDisabledCaptureSources()), when)) : null);
    };
    refresh();
    const sub = AppState.addEventListener('change', (phase) => { if (phase === 'active') refresh(); });
    return () => sub.remove();
  }, [active]);
  return state;
}

/** Profile > Capture health: why a payment might not be captured, with the Android page that fixes each reason. */
export function CaptureHealthSheet({ visible, onClose, scope, colors }: { visible: boolean; onClose: () => void; scope: string | null; colors: Colors }) {
  const [view, setView] = useState<'health' | 'log'>('health');
  const [logFilter, setLogFilter] = useState<'waiting' | 'held' | 'ownerless' | 'dead' | null>(null);
  const [health, setHealth] = useState<CaptureHealthRaw | null>(null);
  const [sources, setSources] = useState(() => resolveCaptureSources([]));
  const [queue, setQueue] = useState<QueueSummaryRaw | null>(null);
  const [log, setLog] = useState<CaptureLogRow[]>([]);
  const [error, setError] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current); }, []);

  const refresh = useCallback(async () => {
    setHealth(readCaptureHealth());
    setSources(resolveCaptureSources(getDisabledCaptureSources()));
    try {
      const store = await getStagingStore();
      setQueue((await store?.queueSummary?.(scope)) ?? null);
      setLog(sanitizeLogRows((await store?.readCaptureLog?.()) ?? []));
      setError('');
    } catch { setError('Could not read the capture counts and log.'); }
  }, [scope]);

  // Every value is changed in Android's settings, so re-read whenever the person comes back.
  useEffect(() => {
    if (!visible) { setView('health'); return; }
    void refresh();
    const sub = AppState.addEventListener('change', (state) => { if (state === 'active') void refresh(); });
    return () => sub.remove();
  }, [visible, refresh]);

  const open = (page: SettingsPageId) => { if (!openCaptureSettings(page)) showToast('Open Android Settings, then Apps, then Velnora.', 'info', 'capture-settings'); };
  const reconnect = () => {
    if (!requestListenerRebind()) { showToast('Could not ask Android to reconnect.', 'warning', 'capture-rebind'); return; }
    showToast('Asked Android to reconnect', 'info', 'capture-rebind');
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => { timer.current = null; void refresh(); }, 1500);
  };
  const share = () => { void Share.share({ message: formatCaptureLog(log) }).catch(() => undefined); };
  const clear = () => Alert.alert('Clear the capture log?', 'Only the log is cleared. Messages waiting to be processed and your transactions stay.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Clear', style: 'destructive', onPress: () => { void getStagingStore().then((s) => s?.clearCaptureLog?.()).then(refresh).catch(() => setError('Could not clear the log.')); } },
  ]);

  const errorText = error ? <Text style={{ color: palette.expenseText, marginTop: 10 }} accessibilityLiveRegion="polite">{error}</Text> : null;
  const steps = (list: readonly string[]) => list.map((step, i) => <InfoRow key={step} text={`${i + 1}. ${step}`} colors={colors} />);

  const openLog = (filter: typeof logFilter = null) => { setLogFilter(filter); setView('log'); };
  const filteredLog = logFilter === 'dead' ? log.filter((row) => row.result === 'dead') :
    logFilter === 'held' ? log.filter((row) => row.reason === 'other_account') :
    logFilter === 'ownerless' ? log.filter((row) => row.reason === 'no_account' || row.reason === 'no_owner') :
    logFilter === 'waiting' ? log.filter((row) => row.result === 'retry' || row.reason === 'signed_out') : log;
  if (view === 'log') return <Sheet visible={visible} onClose={onClose} title="Capture log" colors={colors} handlesOnly>
    <Text style={{ color: colors.text, fontSize: 20, fontWeight: '500', marginBottom: 10 }}>Capture log</Text>
    <Text style={{ color: colors.muted, fontSize: 12, lineHeight: 18 }}>What happened to messages Velnora saw: times, sources and reasons only. No message text, amounts or names. Kept on this phone for 14 days, up to 500 entries.</Text>
    <View style={{ flexDirection: 'row', gap: 10, marginTop: 4 }}>
      <View style={{ flex: 1 }}><Button title="Back" kind="ghost" onPress={() => setView('health')} /></View>
      <View style={{ flex: 1 }}><Button title="Share" onPress={logFilter ? () => { void Share.share({ message: formatCaptureLog(filteredLog) }).catch(() => undefined); } : share} disabled={!filteredLog.length} /></View>
      {!logFilter && <View style={{ flex: 1 }}><PillButton label="Clear" kind="quiet" colors={colors} onPress={clear} disabled={!log.length} /></View>}
    </View>
    {errorText}
    {filteredLog.length === 0 ? <Text style={{ color: colors.muted, marginTop: 16 }}>Nothing logged yet.</Text> : <Group colors={colors}>
      {filteredLog.slice(0, SHOWN_LOG_ROWS).map((row, i) => <View key={`${row.at}-${i}`} style={{ paddingHorizontal: 14, paddingVertical: 10, borderBottomWidth: i === Math.min(filteredLog.length, SHOWN_LOG_ROWS) - 1 ? 0 : 1, borderBottomColor: colors.border }}>
        <Text style={{ color: colors.text, fontWeight: '700', fontSize: 14 }}>{REASON_LABELS[row.reason]}{row.count > 1 ? ` (${row.count} times)` : ''}</Text>
        <Text style={{ color: colors.muted, fontSize: 12, marginTop: 2 }}>{when(row.at)} · {originLabel(row)} · {row.stage}, {row.result}</Text>
      </View>)}
    </Group>}
    {filteredLog.length > SHOWN_LOG_ROWS ? <Text style={{ color: colors.muted, fontSize: 12, marginTop: 8 }}>Showing the newest {SHOWN_LOG_ROWS} of {filteredLog.length}. Share includes all of them.</Text> : null}
  </Sheet>;

  const guide = health ? manufacturerGuide(health.manufacturer, health.brand) : null;
  const rows = health ? buildHealthRows(health, sources, when) : [];
  const overall = health ? captureOverall(rows) : null;
  const tone = overall?.tone === 'danger' ? palette.expenseText : overall?.tone === 'warning' ? palette.amber :
    overall?.tone === 'success' ? palette.incomeText : colors.muted;
  const HeroIcon = overall?.tone === 'success' ? ShieldCheck : ShieldAlert;
  return <Sheet visible={visible} onClose={onClose} title="Capture health" colors={colors} handlesOnly>
    <Text style={{ color: colors.text, fontSize: 20, fontWeight: '500', marginBottom: 14 }}>Capture health</Text>
    {overall ? <View style={{ flexDirection: 'row', gap: 12, alignItems: 'center', padding: 14, borderRadius: 20, backgroundColor: tint(tone, 0.14) }}>
      <IconTile color={tone}><HeroIcon size={22} color={tone} /></IconTile>
      <View style={{ flex: 1 }}>
        <Text style={{ color: tone, fontSize: 17, fontWeight: '500' }}>{overall.title}</Text>
        <Text style={{ color: tone, fontSize: 12 }}>{[overall.detail, health?.listenerLastEventAt ? 'Last payment notification: ' + when(health.listenerLastEventAt) + '.' : ''].filter(Boolean).join(' ')}</Text>
      </View>
    </View> : <Text style={{ color: colors.muted }}>Capture health needs the latest version of the app on this phone.</Text>}
    {!!rows.length && <Group title="Checklist" colors={colors}>
      {rows.map((row, i) => {
        const attention = row.status === 'attention';
        const critical = attention && ['sms_permission', 'notification_access', 'listener'].includes(row.id);
        const color = critical ? palette.expenseText : attention ? palette.amber : row.status === 'ok' ? palette.incomeText : colors.muted;
        const Icon = critical ? TriangleAlert : row.status === 'ok' ? CircleCheck : CircleAlert;
        const detail = row.id === 'listener' ? row.detail.split(/ Last notification| No notification/)[0] : row.detail;
        return <View key={row.id}>
          <Pressable onPress={() => open(row.page)} accessibilityRole="button" accessibilityLabel={row.title + ', ' + STATUS_LABELS[row.status]}
            accessibilityHint={detail} style={{ minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 12, padding: 12,
              backgroundColor: attention ? tint(color, 0.11) : colors.card, borderBottomColor: colors.border, borderBottomWidth: i === rows.length - 1 ? 0 : StyleSheet.hairlineWidth }}>
            <Icon size={22} color={color} />
            <View style={{ flex: 1 }}><Text style={{ color: colors.text, fontSize: 15, fontWeight: '500' }}>{row.title}</Text>
              <Text style={{ color: attention ? color : colors.muted, fontSize: 12 }}>{detail}</Text></View>
            {attention ? <Text style={{ color: palette.onNavy, backgroundColor: palette.purpleFill, borderRadius: 99, paddingHorizontal: 13, paddingVertical: 6, overflow: 'hidden' }}>Fix</Text>
              : <ChevronRight size={19} color={colors.muted} />}
          </Pressable>
          {row.reconnect && <ActionRow title="Reconnect the listener" action="Reconnect" onPress={reconnect} colors={colors} />}
        </View>;
      })}
    </Group>}
    {health && showRestrictedGuide(health) ? <Group title="If Android says Restricted setting" colors={colors}>
      {steps(RESTRICTED_STEPS)}
      <ActionRow title="Open App info" action="Open" onPress={() => open('app_info')} last colors={colors} />
    </Group> : null}
    {guide && <Group title={'Keep it running · ' + guide.title} colors={colors}>
      <View style={{ padding: 14, gap: 8 }}>
        {guide.steps.map((step, index) => <Text key={step} style={{ color: colors.text, fontSize: 13, lineHeight: 20 }}>{index + 1}. {step}</Text>)}
        <Text style={{ color: colors.muted, fontSize: 12 }}>Menu names differ between phone software versions.</Text>
        <PillButton label="Open app info" colors={colors} icon={<ExternalLink size={16} color={palette.report} />} onPress={() => open('app_info')} />
      </View>
    </Group>}
    {queue && <>
      <SectionLabel colors={colors}>Messages on this phone</SectionLabel>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', rowGap: 8 }}>
        {buildQueueRows(queue, !!scope).map((row) => <Pressable key={row.id} onPress={() => openLog(row.id)} accessibilityRole="button" accessibilityHint={row.detail}
          style={[cardSurface(colors), { width: '49%', padding: 12, borderRadius: 16 }]}>
          <Text style={{ color: colors.text, fontSize: 24, fontWeight: '500' }}>{row.count}</Text>
          <Text style={{ color: colors.muted, fontSize: 12 }}>{row.title}</Text>
        </Pressable>)}
      </View>
      <Text style={{ color: colors.muted, fontSize: 12, marginTop: 8 }}>Waiting messages are processed when Velnora is open.</Text>
    </>}
    <Group colors={colors}>
      <NavRow icon={<FileText size={18} color={palette.report} />} title="Capture log" subtitle="What happened to each message, without its contents"
        trailing={<StatusChip colors={colors} label="Advanced" />} onPress={() => openLog()} last colors={colors} />
    </Group>
    {errorText}
  </Sheet>;
}
