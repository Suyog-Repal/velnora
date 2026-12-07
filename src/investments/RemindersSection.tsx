/**
 * Investments > Reminders: whether Android will let reminders through on time, the optional extras, and when the next
 * check runs. Every status is re-read when the person comes back from system Settings.
 */
import { useCallback, useEffect, useState } from 'react';
import { AppState, Text, View } from 'react-native';
import { palette, radius, space } from '../../theme';
import { type } from '../../typography';
import { Bell, CircleAlert } from '../../icons';
import { Button, type Colors } from '../ui/common';
import { Group, SwitchRow } from '../ui/rows';
import { useCapturePermissions } from '../ui/useCapturePermissions';
import { investReminders } from '../../sms';
import { getServiceDb } from '../services/transactionService';
import { formatDisplayTime, localHm, localYmd } from '../services/dateUtils';
import { requestInvestmentAlarmSync } from './alarmMirror';
import { DEFAULT_NOTIFY_PREFS, getNotifyPrefs, setNotifyPref, type InvestNotifyPrefs } from './notifyPrefs';
import { reminderHealth, type HealthIssue, type InvestNativeStatus } from './reminderStatus';
import { relativeDayLabel } from './schedule';

export function RemindersSection({ scope, colors, hasActivePlans, refreshKey }: { scope: string | null; colors: Colors; hasActivePlans: boolean; /** Changes when plans change. */ refreshKey: number }) {
  const capture = useCapturePermissions();
  const available = investReminders.available();
  const [status, setStatus] = useState<InvestNativeStatus | null>(null);
  const [prefs, setPrefs] = useState<InvestNotifyPrefs>(DEFAULT_NOTIFY_PREFS);

  const refresh = useCallback(() => { void investReminders.status().then(setStatus).catch(() => setStatus(null)); }, []);
  useEffect(() => { void getNotifyPrefs(getServiceDb()).then(setPrefs).catch(() => undefined); }, []);
  useEffect(() => {
    refresh();
    // The hand-over after a change is debounced: read the new next-check time once it has landed.
    const t = setTimeout(refresh, 1200);
    const sub = AppState.addEventListener('change', (s) => { if (s === 'active') { requestInvestmentAlarmSync(scope, true); setTimeout(refresh, 1200); } });
    return () => { clearTimeout(t); sub.remove(); };
  }, [refresh, refreshKey, scope]);

  const change = (key: keyof InvestNotifyPrefs, value: boolean) => {
    setPrefs((p) => ({ ...p, [key]: value }));
    void setNotifyPref(getServiceDb(), key, value).then((saved) => { setPrefs(saved); requestInvestmentAlarmSync(scope, true); setTimeout(refresh, 1200); }).catch(() => undefined);
  };

  const act = (issue: HealthIssue) => {
    if (issue.id === 'notifications') void capture.toggleAppNotifications();
    else if (issue.id === 'exact') investReminders.openExactAlarmSettings();
    else investReminders.openBatterySettings();
  };

  if (!available) {
    return <View style={{ marginTop: space.xl }}>
      <Text style={{ color: colors.text, ...type.section, marginBottom: space.sm }}>Reminders</Text>
      <Text style={{ color: colors.muted, ...type.caption }}>Balance checks and reminders run in the Velnora Android app. Your plans are saved either way.</Text>
    </View>;
  }

  const issues = reminderHealth(status, capture.appNotifications, hasActivePlans);
  const next = status?.nextAtMs ? new Date(status.nextAtMs) : null;

  return <View style={{ marginTop: space.xl }}>
    <Text style={{ color: colors.text, ...type.section, marginBottom: space.sm }}>Reminders</Text>
    {hasActivePlans ? <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: space.md }}>
      <Bell color={colors.muted} size={16} />
      <Text style={{ color: colors.muted, ...type.caption, flex: 1 }}>
        {next ? `Next check: ${relativeDayLabel(localYmd(next), localYmd(new Date()))} at ${formatDisplayTime(localHm(next))}` : 'No check scheduled yet.'}
      </Text>
    </View> : null}

    {issues.map((issue) => <View key={issue.id} style={{ borderRadius: radius.lg, borderWidth: 1, borderColor: issue.serious ? `${palette.warning}88` : colors.border, backgroundColor: colors.card, padding: space.md, marginBottom: space.md }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <CircleAlert color={issue.serious ? palette.warning : colors.muted} size={18} />
        <Text style={{ color: colors.text, ...type.bodyStrong, flex: 1 }}>{issue.title}</Text>
      </View>
      <Text style={{ color: colors.muted, ...type.caption, marginTop: 4 }}>{issue.detail}</Text>
      <Button title={issue.action} kind="ghost" onPress={() => act(issue)} />
    </View>)}

    <Group colors={colors}>
      <SwitchRow title="Tell me when the balance can't be verified" subtitle="Smart check plans: a short note when the balance is missing, out of date or unverified" value={prefs.unknownAlert} onValueChange={(v) => change('unknownAlert', v)} colors={colors} />
      <SwitchRow title="Remind me even when the balance is enough" subtitle="Smart check plans are otherwise silent when there is enough money" value={prefs.generalReminder} onValueChange={(v) => change('generalReminder', v)} colors={colors} />
      <SwitchRow title="Also check the day before" subtitle="Same time, one day earlier, so there is time to add money" value={prefs.advanceReminder} onValueChange={(v) => change('advanceReminder', v)} colors={colors} last />
    </Group>
    <Text style={{ color: colors.muted, ...type.caption, marginTop: space.sm }}>Reminders only remind. Velnora never makes or confirms a payment, and a reminder being shown doesn’t mean the investment went through.</Text>
  </View>;
}
