import { CircleCheck, Store, QrCode, ChevronRight, Fingerprint } from 'lucide-react-native';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { BankLogo } from '../ui/BankLogo';
import { payeeInitials } from '../components/payeeRowModel';
import { toTitleCase } from '../utils/format';
import { useCaptureOverview } from './CaptureHealthView';
import { useAccountsTotal } from './HomeDashboard';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { Alert, Animated, Easing, Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { palette, type ThemeMode } from '../../theme';
import { FileText, Images, LogOut, ReceiptIcon, Settings, Landmark, ShieldCheck, TagIcon as Tag, TrendingUp, UserRound } from '../../icons';
import { isSmsDetectionAvailable } from '../../sms';
import { CaptureHealthSheet } from './CaptureHealthView';
import { Segmented, Sheet, type Colors } from '../ui/common';
import { AmountText, cardSurface, StatusChip } from '../ui/display';
import { Group, NavRow, SwitchRow, Tap } from '../ui/rows';
import { PaymentDetailsSheet } from './PaymentDetails';
import { useReduceMotion } from '../ui/motion';
import { profileCashFigures, type CashFlowSummary, type LedgerHealth } from '../services/cashFlowService';
import type { Session, TransactionEntity } from '../db/types';
import { APP_BUILD_LABEL } from '../services/buildInfo';

// Tap and Group now live with the shared rows; re-exported so existing imports keep working.
export { Group, Tap };

/** Fades + lifts a block in; blocks are staggered by `index` so the page assembles instead of popping in. */
export function Reveal({ index, children }: { index: number; children: ReactNode }) {
  const reduce = useReduceMotion();
  const v = useRef(new Animated.Value(reduce ? 1 : 0)).current;
  useEffect(() => {
    if (reduce) { v.setValue(1); return; }
    Animated.timing(v, { toValue: 1, duration: 420, delay: 60 + index * 70, easing: Easing.out(Easing.cubic), useNativeDriver: true }).start();
  }, [v, index, reduce]);
  return <Animated.View style={{ opacity: v, transform: [{ translateY: v.interpolate({ inputRange: [0, 1], outputRange: [18, 0] }) }] }}>{children}</Animated.View>;
}

const MODES = [['light', 'Light'], ['dark', 'Dark'], ['system', 'System']] as const;

export function ProfileAvatar({ name, photoUri, size }: { name: string | null; photoUri: string | null; size: number }) {
  return <View style={{ width: size, height: size, borderRadius: size / 2, overflow: 'hidden', alignItems: 'center', justifyContent: 'center', backgroundColor: palette.purpleFill }}>
    {photoUri ? <Image source={{ uri: photoUri }} style={{ width: size, height: size }} accessibilityIgnoresInvertColors /> : <>
      <View style={StyleSheet.absoluteFill} pointerEvents="none"><Svg width={size} height={size}>
        <Defs><LinearGradient id="avatarGradient" x1="0%" y1="0%" x2="100%" y2="100%">
          <Stop offset="0%" stopColor={palette.purpleFill} /><Stop offset="100%" stopColor={palette.purpleHeroStart} />
        </LinearGradient></Defs><Rect width={size} height={size} fill="url(#avatarGradient)" />
      </Svg></View>
      {name ? <Text allowFontScaling={false} style={{ color: palette.onNavy, fontSize: size * 0.33, fontWeight: '600' }}>{payeeInitials(name)}</Text>
        : <UserRound size={size * 0.45} color={palette.onNavy} />}
    </>}
  </View>;
}

function Stat({ label, value, colors, divided }: { label: string; value: ReactNode; colors: Colors; divided?: boolean }) {
  return <View style={{ flex: 1, minWidth: 0, gap: 4, paddingLeft: divided ? 14 : 0, borderLeftWidth: divided ? StyleSheet.hairlineWidth : 0, borderLeftColor: colors.border }}>
    <Text style={{ color: colors.muted, fontSize: 12 }}>{label}</Text>
    {typeof value === 'string' ? <Text style={{ color: colors.text, fontSize: 18, fontWeight: '500' }}>{value}</Text> : value}
  </View>;
}

export function AppearanceCard({ mode, setMode, colors }: { mode: ThemeMode; setMode: (m: ThemeMode) => void; colors: Colors }) {
  return <Group title="Appearance" colors={colors}><View style={{ padding: 14, gap: 10 }}>
    <Text style={{ color: colors.text, fontSize: 15, fontWeight: '500' }}>Theme</Text>
    <Segmented purple colors={colors} value={mode} onChange={setMode} options={MODES} />
    <Text style={{ color: colors.muted, fontSize: 12 }}>Saved on this phone. System follows your phone’s setting.</Text>
  </View></Group>;
}

/** Sync status of the loaded rows. Money and the transaction total are not worked out here: see profileCashFigures. */
export function profileStats(transactions: TransactionEntity[]) {
  let pending = 0; let failed = 0;
  for (const t of transactions) {
    if (t.deleted_at) continue;
    if (t.sync_status !== 'synced' && t.user_id) pending += 1;
    if (t.sync_status === 'failed' && t.user_id) failed += 1; // rejected by the server: also counted in `pending`
  }
  return { pending, failed };
}

export function ProfileView({ refreshKey, active, onEditProfile, session, displayName, photoUri, colors, transactions, cashFlow, health, online, lockEnabled, lockBusy, onLockChange, onOpenSettings, onOpenPrivacy, onOpenCategories, onOpenAliases, onOpenReview, onOpenAccounts, onOpenInvestments, onOpenGallery, onOpenImport, onOpenImportPdf, reviewCount, onSignIn, onCreate, onLogout }: {
  /** Name and photo are changed in Settings › Profile. */
  refreshKey: number; active: boolean; onEditProfile: () => void; session: Session | null; displayName: string | null; photoUri: string | null; colors: Colors;
  transactions: TransactionEntity[]; cashFlow: CashFlowSummary; health: LedgerHealth; online: boolean;
  lockEnabled: boolean; lockBusy: boolean; onLockChange: (enabled: boolean) => void;
  onOpenSettings: () => void; onOpenPrivacy: () => void; onOpenCategories: () => void; onOpenAliases: () => void; onOpenReview: () => void; onOpenAccounts: () => void; onOpenInvestments: () => void; onOpenGallery: () => void; onOpenImport: () => void; onOpenImportPdf: () => void; reviewCount: number; onSignIn: () => void; onCreate: () => void; onLogout: () => void;
}) {
  const cash = profileCashFigures(cashFlow, health);
  const accounts = useAccountsTotal(session?.user.id ?? null, refreshKey, active, true);
  let i = 0;
  const [importChoice, setImportChoice] = useState(false);
  const [showPay, setShowPay] = useState(false);
  const [showHealth, setShowHealth] = useState(false);
  const capture = useCaptureOverview(active && !showHealth);
  // Close the choice first, then open the chosen import flow (both are modal sheets).
  const chooseImport = (open: () => void) => { setImportChoice(false); open(); };

  return <View>
    <Reveal index={i++}>
      <View style={[cardSurface(colors), { borderRadius: 20, padding: 16 }]}>
        <Pressable onPress={onEditProfile} accessibilityRole="button" accessibilityLabel="Edit profile"
          style={{ flexDirection: 'row', alignItems: 'center', gap: 14, minHeight: 60 }}>
          <ProfileAvatar name={displayName} photoUri={photoUri} size={60} />
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={{ color: colors.text, fontSize: 18, fontWeight: '500' }}>{toTitleCase(displayName) || 'Add your name'}</Text>
            <Text style={{ color: colors.muted, fontSize: 13 }} numberOfLines={1}>{session?.user.email ?? 'Not signed in'}</Text>
          </View>
          <ChevronRight size={19} color={colors.muted} />
        </Pressable>
        <View style={{ flexDirection: 'row', gap: 12, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, marginTop: 14, paddingTop: 14 }}>
          <Stat colors={colors} label="Transactions" value={String(cash.transactionCount)} />
          <Stat divided colors={colors} label="Spent this month" value={<AmountText fit paise={-cash.spentPaise} colors={colors} style={{ fontSize: 18 }} />} />
        </View>
      </View>
    </Reveal>

    {!session ? <Reveal index={i++}>
      <View style={{ marginTop: 16, backgroundColor: colors.card, borderColor: colors.border, borderWidth: 1, borderRadius: 20, padding: 16 }}>
        <Text style={{ color: colors.text, fontWeight: '600', fontSize: 16 }}>Sync across devices</Text>
        <Text style={{ color: colors.muted, marginTop: 4, marginBottom: 12 }}>Your data is stored only on this device. Create a free account to back it up and sync. You choose what to import.</Text>
        <Tap onPress={onCreate} style={{ backgroundColor: palette.emerald, borderRadius: 14, minHeight: 48, alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: palette.onNavy, fontWeight: '700' }}>Create an account</Text></Tap>
        <Tap onPress={onSignIn} style={{ minHeight: 44, alignItems: 'center', justifyContent: 'center', marginTop: 4 }}><Text style={{ color: palette.accentText, fontWeight: '700' }}>I already have an account</Text></Tap>
      </View>
    </Reveal> : null}

    <Reveal index={i++}>
      <Group title="Your data" colors={colors}>
        <NavRow icon={<Tag size={18} color={palette.report} />} title="Categories" subtitle="Create, edit and organise" colors={colors} onPress={onOpenCategories} />
        <NavRow iconColor={palette.info} icon={<Store size={18} color={palette.info} />} title="Merchant names" subtitle="Names, aliases and possible duplicates" colors={colors} onPress={onOpenAliases} />
        <NavRow iconColor={palette.incomeText} icon={<CircleCheck size={18} color={palette.incomeText} />} title="Review transactions" subtitle="Payments that need a category or details" badge={reviewCount} colors={colors} onPress={onOpenReview} />
        <NavRow iconColor={palette.investmentText} icon={<Landmark size={18} color={palette.investmentText} />} title="Accounts and balances"
          trailing={accounts?.logos.length ? <View style={{ flexDirection: 'row', alignItems: 'center', marginRight: 6 }}>
            {accounts.logos.map((bank, index) => <View key={bank.id} style={{ marginLeft: index ? -7 : 0, borderRadius: 13, borderWidth: 1, borderColor: palette.onNavy }}><BankLogo bankKey={bank.bank_key} name={bank.bank_name} shape="circle" size={24} colors={colors} /></View>)}
            {accounts.accounts > 3 && <Text style={{ marginLeft: 4, fontSize: 11, color: colors.muted }}>+{accounts.accounts - 3}</Text>}
          </View> : undefined} subtitle="Bank accounts and their balances" colors={colors} onPress={onOpenAccounts} />
        <NavRow iconColor={palette.investmentText} icon={<TrendingUp size={18} color={palette.investmentText} />} title="Investments" subtitle="SIPs and recurring investment plans" colors={colors} onPress={onOpenInvestments} />
        <NavRow iconColor={palette.report} icon={<Images size={18} color={palette.report} />} title="Gallery" subtitle="Photos, receipts and PDFs from your transactions" colors={colors} onPress={onOpenGallery} />
        <NavRow iconColor={palette.amber} icon={<QrCode size={18} color={palette.amber} />} title="Payment details" subtitle="Your UPI ID and QR for payment requests" colors={colors} onPress={() => setShowPay(true)} />
        <NavRow iconColor={colors.muted} icon={<FileText size={18} color={colors.muted} />} title="Import statements" subtitle="From a CSV file or a PDF statement" colors={colors} onPress={() => setImportChoice(true)} last />
      </Group>
    </Reveal>

    <Reveal index={i++}>
      <Group title="Capture and app" colors={colors}>
        {isSmsDetectionAvailable() ? <NavRow iconColor={palette.incomeText} icon={<ShieldCheck size={18} color={palette.incomeText} />} title="Capture health" subtitle="SMS and payment-app capture" trailing={capture ? <StatusChip label={capture.chip} tone={capture.tone} colors={colors} /> : undefined} colors={colors} onPress={() => setShowHealth(true)} /> : null}
        <NavRow iconColor={colors.muted} icon={<Settings size={18} color={colors.muted} />} title="Settings" subtitle="Appearance, sync and reminders" colors={colors} onPress={onOpenSettings} last />
      </Group>
      {session ? <Group title="Account" colors={colors}><NavRow icon={<ShieldCheck size={18} color={palette.emerald} />} title="Privacy and data" subtitle="Delete local data, how messages are read" colors={colors} onPress={onOpenPrivacy} last /></Group> : null}
    </Reveal>

    <Reveal index={i++}>
      <Group title="Security" colors={colors}>
        <SwitchRow icon={<Fingerprint size={20} color={palette.purpleFill} />} title="Biometric & screen lock"
          subtitle="Use biometrics or your phone PIN to open Velnora" value={lockEnabled} onValueChange={onLockChange}
          disabled={lockBusy} colors={colors} last />
      </Group>
    </Reveal>

    {session ? <Reveal index={i++}>
      <View style={{ marginTop: 22 }}>
        <Tap onPress={() => Alert.alert('Sign out?', 'Your data stays on this device and syncs again when you sign back in.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Sign out', style: 'destructive', onPress: onLogout }])}
          label="Sign out" style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', minHeight: 44 }}>
          <LogOut size={18} color={palette.danger} /><Text style={{ color: palette.expenseText, fontWeight: '700', marginLeft: 8 }}>Sign out</Text>
        </Tap>
      </View>
    </Reveal> : null}

    <PaymentDetailsSheet visible={showPay} onClose={() => setShowPay(false)} scope={session?.user.id ?? null} colors={colors} />
    <CaptureHealthSheet visible={showHealth} onClose={() => setShowHealth(false)} scope={session?.user.id ?? null} colors={colors} />
    <Sheet visible={importChoice} onClose={() => setImportChoice(false)} title="Import transactions" colors={colors}>
      <Group colors={colors}>
        <NavRow icon={<ReceiptIcon size={18} color={palette.emerald} />} title="CSV file" subtitle="Add or match from a CSV file" colors={colors} onPress={() => chooseImport(onOpenImport)} />
        <NavRow icon={<FileText size={18} color={palette.emerald} />} title="PDF statement" subtitle="Import from your bank statement PDF" colors={colors} onPress={() => chooseImport(onOpenImportPdf)} last />
      </Group>
    </Sheet>

    <Text style={{ color: colors.muted, textAlign: 'center', marginTop: 24, fontSize: 12 }}>Velnora · Personal finance and expense tracker</Text>
    <Text selectable style={{ color: colors.muted, textAlign: 'center', marginTop: 4, fontSize: 12, fontVariant: ['tabular-nums'] }}>{APP_BUILD_LABEL}</Text>
  </View>;
}
