import { Fingerprint } from 'lucide-react-native';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { isDarkScheme, palette } from '../../theme';

/** Optional, one-time app lock choice after a new account or guest setup. */
export function AppLockSetup({ visible, busy, onEnable, onNotNow }: {
  visible: boolean; busy: boolean; onEnable: () => void; onNotNow: () => void;
}) {
  const dark = isDarkScheme();
  const ink = dark ? palette.darkText : palette.ink;
  const muted = dark ? palette.darkMuted : palette.muted;
  return <Modal visible={visible} transparent animationType="fade" statusBarTranslucent onRequestClose={() => { if (!busy) onNotNow(); }}>
    <View style={styles.backdrop}>
      <View style={[styles.card, { backgroundColor: dark ? palette.darkElevated : palette.card,
        borderColor: dark ? palette.darkBorder : palette.border }]} accessibilityViewIsModal>
        <View style={styles.icon}><Fingerprint size={32} color={palette.purpleFill} /></View>
        <Text accessibilityRole="header" style={[styles.title, { color: ink }]}>Enable biometric & screen lock?</Text>
        <Text style={[styles.body, { color: muted }]}>Use your phone’s biometrics or screen lock PIN when you open Velnora after closing it.</Text>
        <Text style={[styles.note, { color: muted }]}>You can change this any time in Profile → Security.</Text>
        <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy }} disabled={busy} onPress={onEnable}
          style={({ pressed }) => [styles.primary, { opacity: busy ? 0.6 : pressed ? 0.85 : 1 }]}>
          <Text style={styles.primaryText}>{busy ? 'Setting up…' : 'Enable app lock'}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy }} disabled={busy} onPress={onNotNow} style={styles.secondary}>
          <Text style={[styles.secondaryText, { color: muted }]}>Not now</Text>
        </Pressable>
      </View>
    </View>
  </Modal>;
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(5, 4, 12, 0.67)', alignItems: 'center', justifyContent: 'center', padding: 22 },
  card: { width: '100%', maxWidth: 380, borderRadius: 26, borderWidth: 1, padding: 24, alignItems: 'center' },
  icon: { width: 64, height: 64, borderRadius: 22, backgroundColor: 'rgba(108, 76, 241, 0.13)', alignItems: 'center', justifyContent: 'center', marginBottom: 16 },
  title: { fontSize: 21, fontWeight: '700', textAlign: 'center' },
  body: { fontSize: 15, lineHeight: 22, textAlign: 'center', marginTop: 10 },
  note: { fontSize: 12, lineHeight: 18, textAlign: 'center', marginTop: 12 },
  primary: { alignSelf: 'stretch', minHeight: 52, borderRadius: 14, backgroundColor: palette.purpleFill, alignItems: 'center', justifyContent: 'center', marginTop: 22 },
  primaryText: { color: palette.onNavy, fontWeight: '600', fontSize: 15 },
  secondary: { alignSelf: 'stretch', minHeight: 46, alignItems: 'center', justifyContent: 'center', marginTop: 6 },
  secondaryText: { fontWeight: '700', fontSize: 14 },
});
