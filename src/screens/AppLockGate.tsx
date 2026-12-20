import { Fingerprint, LockKeyhole } from 'lucide-react-native';
import { StatusBar } from 'expo-status-bar';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { palette } from '../../theme';

export function AppLockGate({ checking, readError, busy, error, onUnlock, onRetry }: {
  checking: boolean; readError: boolean; busy: boolean; error?: string; onUnlock: () => void; onRetry: () => void;
}) {
  return <SafeAreaView style={{ flex: 1, backgroundColor: palette.darkCanvas }}>
    <StatusBar style="light" />
    <View style={{ flex: 1, paddingHorizontal: 28, justifyContent: 'center', alignItems: 'center' }}>
      <View style={{ width: 84, height: 84, borderRadius: 28, backgroundColor: palette.darkElevated, alignItems: 'center', justifyContent: 'center' }}>
        {checking ? <LockKeyhole size={36} color={palette.purpleGradientBright} /> : <Fingerprint size={40} color={palette.purpleGradientBright} />}
      </View>
      <Text accessibilityRole="header" style={{ color: palette.darkText, fontSize: 27, fontWeight: '600', marginTop: 24, textAlign: 'center' }}>
        {checking ? 'Opening Velnora' : 'Unlock Velnora'}
      </Text>
      <Text style={{ color: palette.darkMuted, fontSize: 15, lineHeight: 23, textAlign: 'center', marginTop: 10 }}>
        {checking ? 'Checking your screen lock…' : 'Use your phone’s biometrics or screen lock PIN.'}
      </Text>
      {error ? <Text accessibilityRole="alert" style={{ color: palette.darkText, fontSize: 14, textAlign: 'center', marginTop: 18 }}>{error}</Text> : null}
      {checking ? <ActivityIndicator color={palette.purpleGradientBright} style={{ marginTop: 28 }} /> :
        <Pressable onPress={readError ? onRetry : onUnlock} disabled={busy}
          accessibilityRole="button" accessibilityLabel={readError ? 'Retry' : 'Unlock Velnora'}
          style={({ pressed }) => ({ backgroundColor: palette.purpleFill, borderRadius: 999, minHeight: 52, minWidth: 180,
            alignItems: 'center', justifyContent: 'center', marginTop: 30, opacity: busy ? 0.6 : pressed ? 0.85 : 1 })}>
          {busy ? <ActivityIndicator color={palette.onNavy} /> :
            <Text style={{ color: palette.onNavy, fontSize: 16, fontWeight: '600' }}>{readError ? 'Retry' : 'Unlock'}</Text>}
        </Pressable>}
    </View>
  </SafeAreaView>;
}
