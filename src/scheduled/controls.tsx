import { createContext, memo, useContext, useEffect, useLayoutEffect, useRef, useState, type ComponentRef, type ReactNode, type RefObject } from 'react';
import { Keyboard, KeyboardAvoidingView, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { StatusBar } from 'expo-status-bar';
import { CalendarClock, Check, ChevronDown, ChevronLeft, Landmark, Smartphone, TrendingUp, Tv, Zap } from 'lucide-react-native';
import { palette, radius, space } from '../../theme';
import { type } from '../../typography';
import { BANKS, bankByKey } from '../services/bankRegistry';
import type { AccountView } from '../services/accountService';
import { formatDisplayDate } from '../services/dateUtils';
import { Sheet, useKeyboardVisible, type Colors } from '../ui/common';
import { BankLogo } from '../ui/BankLogo';
import { BANK_LOGOS } from '../ui/bankLogoAssets';
import { cardSurface, IconTile, PillButton } from '../ui/display';
import { useReduceMotion } from '../ui/motion';
import type { Occurrence } from './model';

export const shortDate = (date: string) => formatDisplayDate(date).replace(/^0/, '').slice(0, -5);
export const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  fill: { flex: 1, minWidth: 0 },
  stack: { gap: space.md },
  inset: { padding: space.lg, gap: space.sm },
  line: { paddingVertical: space.md, minHeight: 56, gap: space.md, flexDirection: 'row', alignItems: 'center' },
  label: { fontSize: 13, fontWeight: '500' },
  title: { ...type.bodyStrong, fontWeight: '500' },
});

// Keep the native window open between pages, including when the Android
// back button closes an inner selector or a SIP what-if.
const BackHandler = createContext<RefObject<() => void> | null>(null);
export function ScheduleModal({ children, colors }: { children: ReactNode; colors: Colors }) {
  const back = useRef(() => {});
  const reduce = useReduceMotion();
  return <Modal visible animationType={reduce ? 'none' : 'slide'} onRequestClose={() => back.current()}>
    <SafeAreaView style={[s.fill, { backgroundColor: colors.canvas }]}>
      <StatusBar style={colors.canvas === palette.darkCanvas ? 'light' : 'dark'} />
      <BackHandler.Provider value={back}>{children}</BackHandler.Provider>
    </SafeAreaView>
  </Modal>;
}

export function Page({ colors, title, back, children, action, disabled, onAction, secondary }: {
  colors: Colors; title: string; back: () => void; children: ReactNode;
  action?: string; disabled?: boolean; onAction?: () => void; secondary?: ReactNode;
}) {
  const handler = useContext(BackHandler);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const content = useRef<ComponentRef<typeof View>>(null);
  const keyboard = useKeyboardVisible();
  const reduce = useReduceMotion();
  useEffect(() => {
    if (!keyboard) return;
    const timer = setTimeout(() => {
      const field = TextInput.State.currentlyFocusedInput?.();
      if (!field || !content.current) return;
      try {
        field.measureLayout(content.current, (_x, y) => {
          scroll.current?.scrollTo({ y: Math.max(0, y - 48), animated: !reduce });
        }, () => {});
      } catch { /* The focused field may have unmounted during navigation. */ }
    }, 100);
    return () => clearTimeout(timer);
  }, [keyboard, reduce]);
  useLayoutEffect(() => { if (handler) handler.current = back; }, [handler, back]);
  return <KeyboardAvoidingView behavior="padding" style={s.fill}>
        <View style={[s.row, { paddingHorizontal: space.lg, paddingVertical: space.md, gap: space.md }]}>
          <Pressable accessibilityRole="button" accessibilityLabel="Back" onPress={back}
            style={[cardSurface(colors), { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' }]}>
            <ChevronLeft size={22} color={colors.text} />
          </Pressable>
          <Text accessibilityRole="header" style={[type.heading, s.fill, { color: colors.text }]}>{title}</Text>
        </View>
        <ScrollView ref={scroll} keyboardShouldPersistTaps="handled" keyboardDismissMode="on-drag" style={s.fill}
          contentContainerStyle={{ padding: space.lg, paddingTop: 4, paddingBottom: 32, gap: space.md, flexGrow: 1 }}>
          <View ref={content} style={{ gap: space.md, flexGrow: 1 }}>{children}</View>
        </ScrollView>
        {(action || secondary) && <View style={{ paddingHorizontal: space.lg, paddingVertical: space.md, gap: space.sm,
          borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border }}>
          {action && onAction && <PillButton label={action} colors={colors} height={50} kind="filled" disabled={disabled} onPress={onAction} />}
          {secondary}
        </View>}
    </KeyboardAvoidingView>;
}

export function PaymentIcon({ item }: { item?: Occurrence }) {
  const text = [item?.name, item?.category].join(' ');
  const Icon = item?.sip ? TrendingUp : /mobile|recharge|phone/i.test(text) ? Smartphone
    : /subscription|streaming/i.test(text) ? Tv : /electric|utilit|power/i.test(text) ? Zap : CalendarClock;
  const color = item?.sip ? palette.investmentText : palette.report;
  return <IconTile circle size={40} color={color}><Icon color={color} size={21} /></IconTile>;
}

// Only a stored institution key or exact registry name/alias can supply the logo.
// Never resolve from a person's nickname, a partial word or a payment description.
function institution(a: AccountView) {
  const name = a.bank_name?.trim().toLowerCase();
  const bank = a.bank_key ? bankByKey(a.bank_key) : BANKS.find(b =>
    [b.name, b.ledgerName, ...b.aliases].some(alias => alias.toLowerCase() === name));
  return bank?.key === 'generic' ? null : bank;
}
export function bankText(a: AccountView, short = false) {
  const bank = institution(a);
  const name = (short ? bank?.short : bank?.name) ?? a.bank_name ?? 'Unknown bank';
  return short ? name : name + (a.last4 ? ' ··' + a.last4 : '') + (a.label ? ' · ' + a.label : '');
}

export const Bank = memo(function Bank({ account, colors, small, light }: {
  account: AccountView; colors: Colors; small?: boolean; light?: boolean;
}) {
  const bank = institution(account);
  const size = small ? 19 : 28;
  return <View style={[s.row, { flexShrink: 1, gap: 5 }]}>
    {bank && BANK_LOGOS[bank.key] ? <BankLogo bankKey={bank.key} size={size} colors={colors} />
      : <Landmark color={light ? palette.onNavy : colors.muted} size={size * 0.8} />}
    <Text numberOfLines={small ? 1 : undefined} style={{ flexShrink: 1, color: light ? palette.onNavy : small ? colors.muted : colors.text,
      fontSize: small ? 12 : 14, fontWeight: small ? '400' : '500' }}>{bankText(account, small)}</Text>
  </View>;
});

export function Choice({ label, value, options, onChange, colors, compact }: {
  label: string; value: string; options: { id: string; content: ReactNode }[]; onChange: (id: string) => void;
  colors: Colors; compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const render = (content: ReactNode) => typeof content === 'string'
    ? <Text style={{ color: compact ? palette.report : colors.text, fontSize: 14, fontWeight: '500', flexShrink: 1 }}>{content}</Text> : content;
  return <View style={{ gap: 6, flexShrink: 1 }}>
    {!compact && <Text style={[s.label, { color: colors.muted }]}>{label}</Text>}
    <Pressable accessibilityRole="button" accessibilityHint={label} onPress={() => { Keyboard.dismiss(); setOpen(true); }}
      style={[s.row, cardSurface(colors), { paddingHorizontal: 12, minHeight: 46, justifyContent: 'space-between', paddingVertical: 6 },
        compact && { backgroundColor: palette.emeraldSoft, borderRadius: radius.pill, borderWidth: 0 }]}>
      {render(options.find(o => o.id === value)?.content ?? 'Choose an account')}
      <ChevronDown color={compact ? palette.report : colors.muted} size={17} />
    </Pressable>
    {open && <Sheet visible title={label} colors={colors} onClose={() => setOpen(false)} handlesOnly>
      <Text style={[type.heading, { color: colors.text, marginBottom: 10 }]}>{label}</Text>
      {options.map(o => <Pressable key={o.id} onPress={() => { setOpen(false); onChange(o.id); }} accessibilityRole="radio"
        accessibilityState={{ checked: value === o.id }} style={[s.line, { borderBottomWidth: StyleSheet.hairlineWidth, borderColor: colors.border }]}>
        <View style={s.fill}>{render(o.content)}</View>{value === o.id && <Check size={20} color={palette.report} />}
      </Pressable>)}
    </Sheet>}
  </View>;
}

export function AccountChoice({ accounts, value, onChange, colors, mode }: {
  accounts: AccountView[]; value: string; onChange: (id: string) => void; colors: Colors; mode: 'filter' | 'form' | 'forecast';
}) {
  return <Choice compact={mode !== 'form'} label={mode === 'form' ? 'Pay from' : 'Bank account'} colors={colors} value={value} onChange={onChange}
    options={[...(mode === 'forecast' ? [] : [{ id: '', content: mode === 'form' ? 'No linked account' : 'All banks' }]),
      ...accounts.map(a => ({ id: a.id, content: <Bank colors={colors} account={a} /> }))]} />;
}
