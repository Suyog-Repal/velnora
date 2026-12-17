import { useEffect, useState } from 'react';
import { Animated, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { AtSign, ChevronDown, ChevronRight, ChevronUp, Copy, Info, Pencil, Phone, Plus, X } from 'lucide-react-native';
import { palette } from '../../theme';
import { PaymentAppLogo } from './PaymentAppLogo';
import { formatPaise, type Colors } from './common';
import { SectionLabel, PillButton, cardSurface } from './display';
import { FormField } from './formFields';
import { PhoneField } from './PhoneField';
import { showToast } from './Toast';
import { useEntrance } from './motion';
import { PAYMENT_APPS, type PaymentApp } from '../services/paymentAppModel';
import { detectPaymentApps, openMobilePaymentApp } from '../services/paymentAppLauncher';
import { resolvePayState, savePayPhone, savePayUpi, splitPaymentApps, validUpi } from '../services/paySheetModel';
import { normalizeContactPhone, formatContactPhone } from '../services/expectedPhone';
import { listContacts, type Contact } from '../services/splitService';
import { getServiceDb } from '../services/transactionService';

export function PaymentAppChooser({ name, contactId, scope, amountPaise, colors, onSaved }: {
  name: string; contactId?: string; scope: string | null; amountPaise: number; colors: Colors; onSaved?: () => void;
}) {
  const [contacts, setContacts] = useState<Contact[]>([]);
  const [installed, setInstalled] = useState<PaymentApp[]>([]);
  const [expanded, setExpanded] = useState(false);
  const [edit, setEdit] = useState<'upi' | 'phone' | null>(null);
  const [draft, setDraft] = useState('');
  const [invalid, setInvalid] = useState(false);
  const [saving, setSaving] = useState(false);
  const [dialCode, setDialCode] = useState('+91');
  const [loaded, setLoaded] = useState(false);
  const editEntrance = useEntrance(!!edit, 'lift');
  useEffect(() => { let live = true; setLoaded(false); void listContacts(getServiceDb(), scope).then(v => { if (live) { setContacts(v); setLoaded(true); } }).catch(() => { if (live) setLoaded(true); }); return () => { live = false; }; }, [name, contactId, scope]);
  useEffect(() => { let live = true; void detectPaymentApps(PAYMENT_APPS).then(v => { if (live) setInstalled(v); }).catch(() => { if (live) setInstalled([]); }); return () => { live = false; }; }, []);
  const state = resolvePayState(contacts, name, contactId);
  const apps = splitPaymentApps(installed.map(a => a.packageName));
  const first = name.split(' ')[0];
  const copy = async (value: string, message: string) => {
    await Clipboard.setStringAsync(value);
    if (Platform.OS !== 'android' || Number(Platform.Version) < 33) showToast(message);
  };
  const launch = async (app: PaymentApp) => {
    if (amountPaise <= 0 || (state.kind !== 'upi' && state.kind !== 'phone')) return;
    const isUpi = state.kind === 'upi';
    try { await Clipboard.setStringAsync(isUpi ? state.upiId : state.phone); }
    catch { showToast(isUpi ? "Couldn't copy the UPI ID" : "Couldn't copy the number", 'warning'); return; }
    const result = await openMobilePaymentApp(app);
    if (result !== 'opened') showToast(`Couldn't open ${app.label}. ${isUpi ? 'UPI ID' : 'Number'} copied.`, 'warning');
    else if (!isUpi || Platform.OS !== 'android' || Number(Platform.Version) < 33) showToast(isUpi ? 'UPI ID copied' : 'Number copied');
  };
  const save = async () => {
    if (saving) return;
    if (edit === 'upi' && !validUpi(draft)) { setInvalid(true); return; }
    if (edit === 'phone' && (!normalizeContactPhone(draft, dialCode).ok || !draft.trim())) { setInvalid(true); return; }
    setSaving(true);
    try {
      if (edit === 'upi') await savePayUpi(getServiceDb(), scope, name, draft, contactId);
      else await savePayPhone(getServiceDb(), scope, name, draft, contactId, dialCode);
      setContacts(await listContacts(getServiceDb(), scope)); setEdit(null); setDraft(''); setInvalid(false); onSaved?.();
    } catch { showToast(edit === 'upi' ? "Couldn't save the UPI ID" : "Couldn't save the number", 'warning'); }
    finally { setSaving(false); }
  };
  const begin = (kind: 'upi' | 'phone') => { setDraft(kind === 'upi' && state.kind === 'upi' ? state.upiId : ''); setInvalid(false); setEdit(kind); };
  const row = (app: PaymentApp, available: boolean, last = false) => {
    const disabled = !available || amountPaise <= 0 || state.kind === 'none' || state.kind === 'ambiguous';
    const subtitle = !available ? 'Not installed' : state.kind === 'upi' ? 'Copies the UPI ID, then opens' : 'Copies the number, then opens';
    return <Pressable key={app.packageName} disabled={disabled} onPress={() => void launch(app)} accessibilityRole="button" accessibilityState={{ disabled }}
      accessibilityLabel={available ? `Pay with ${app.label}, ${subtitle.toLowerCase()}` : `${app.label}, not installed`}
      style={{ minHeight: 64, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, paddingVertical: 9, borderBottomWidth: last ? 0 : StyleSheet.hairlineWidth, borderColor: colors.border, opacity: disabled ? 0.5 : 1 }}>
      <PaymentAppLogo appId={app.packageName} size={42} colors={colors} />
      <View style={{ flex: 1, minWidth: 0 }}><Text style={{ color: colors.text, fontSize: 15, fontWeight: '500' }}>{app.label}</Text><Text style={{ color: colors.muted, fontSize: 12 }}>{subtitle}</Text></View>
      {available ? <ChevronRight size={19} color={colors.muted} /> : null}
    </Pressable>;
  };
  const card = [cardSurface(colors), { borderRadius: 18, overflow: 'hidden' as const }];
  if (!loaded) return null;
  return <>
    <SectionLabel colors={colors}>Paying to</SectionLabel>
    {state.kind === 'upi' || state.kind === 'phone' ? <View style={[card, { minHeight: 64, paddingHorizontal: 14, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', gap: 12 }]}>
      <View style={{ width: 38, height: 38, borderRadius: 11, backgroundColor: colors.canvas2 ?? colors.canvas, alignItems: 'center', justifyContent: 'center' }}>
        {state.kind === 'upi' ? <AtSign size={19} color={colors.muted} /> : <Phone size={19} color={colors.muted} />}
      </View>
      <View style={{ flex: 1, minWidth: 0 }}><Text numberOfLines={1} ellipsizeMode="middle" style={{ color: colors.text, fontSize: 14, fontWeight: '500' }}>{state.kind === 'upi' ? state.upiId : formatContactPhone(state.displayPhone)}</Text>
        <Text style={{ color: colors.muted, fontSize: 12 }}>{state.kind === 'upi' ? 'UPI ID saved' : 'Mobile number saved'}</Text></View>
      <Pressable accessibilityRole="button" accessibilityLabel={state.kind === 'upi' ? 'Copy UPI ID' : 'Copy number'} onPress={() => void copy(state.kind === 'upi' ? state.upiId : state.phone, state.kind === 'upi' ? 'UPI ID copied' : 'Number copied')}
        style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}><Copy size={19} color={colors.muted} /></Pressable>
    </View> : <View style={[card, { padding: 14 }]}><Text style={{ color: colors.muted, fontSize: 14, fontWeight: '500' }}>
      {state.kind === 'ambiguous' ? `Payment details for ${first} are ambiguous` : `No payment details saved for ${first}`}</Text></View>}
    {state.kind === 'upi' && !edit ? <View style={{ marginTop: 10, alignSelf: 'flex-start' }}>
      <PillButton label="Edit UPI ID" colors={colors} icon={<Pencil size={15} color={palette.report} />} onPress={() => begin('upi')} />
    </View> : null}
    {state.kind === 'upi' ? <View style={{ backgroundColor: palette.warningBg, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 12, marginTop: 10, flexDirection: 'row', gap: 10 }}>
      <Info size={19} color={palette.amber} /><Text style={{ flex: 1, color: palette.amber, fontSize: 13, lineHeight: 19 }}>
        UPI apps may decline a pre-filled payment to a person. Velnora copies the UPI ID and opens the app. Paste it, check the name, and enter {formatPaise(amountPaise)}.
      </Text>
    </View> : null}
    {state.kind === 'phone' ? <View style={{ backgroundColor: palette.warningBg, borderRadius: 16, paddingHorizontal: 14, paddingVertical: 12, marginTop: 10 }}>
      <View style={{ flexDirection: 'row', gap: 10 }}><Info size={19} color={palette.amber} /><Text style={{ flex: 1, color: palette.amber, fontSize: 13, lineHeight: 19 }}>
        With only a mobile number, apps can't open with the amount filled in. Velnora copies the number; paste it in the app, check the name, and pay {formatPaise(amountPaise)}.
      </Text></View><View style={{ marginTop: 10, alignSelf: 'flex-start' }}><PillButton label="Add UPI ID" colors={colors} icon={<Plus size={15} color={palette.report} />} onPress={() => begin('upi')} /></View>
    </View> : state.kind === 'none' ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 }}>
      <PillButton label="Add UPI ID" colors={colors} onPress={() => begin('upi')} /><PillButton label="Add number" colors={colors} onPress={() => begin('phone')} />
    </View> : null}
    {edit && state.kind !== 'ambiguous' ? <Animated.View style={[card, { padding: 14, marginTop: 10, gap: 8 }, editEntrance]}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}><Text style={{ color: colors.text, fontSize: 14, fontWeight: '500', flex: 1 }}>{edit === 'upi' ? `UPI ID for ${first}` : `Number for ${first}`}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Cancel" onPress={() => setEdit(null)} style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}><X size={18} color={colors.muted} /></Pressable></View>
      {edit === 'upi' ? <FormField colors={colors} label="UPI ID" icon={<AtSign size={17} color={colors.muted} />} value={draft} onChangeText={(value) => { setDraft(value); setInvalid(false); }} placeholder="name@bank" keyboardType="email-address" autoCapitalize="none" autoCorrect={false} autoFocus />
        : <PhoneField colors={colors} value={draft} onChangeText={(value) => { setDraft(value); setInvalid(false); }} dialCode={dialCode} onDialCode={setDialCode} autoFocus error={invalid} />}
      {invalid && edit === 'upi' ? <Text style={{ color: palette.expenseText, fontSize: 12 }}>Enter a valid UPI ID</Text> : null}
      <View style={{ flexDirection: 'row', gap: 8 }}><PillButton label={edit === 'upi' ? 'Save UPI ID' : 'Save number'} kind="filled" height={42} colors={colors} disabled={saving} onPress={() => void save()} />
        <PillButton label="Cancel" kind="quiet" colors={colors} onPress={() => setEdit(null)} /></View>
      <Text style={{ color: colors.muted, fontSize: 12 }}>Saved to {first}'s contact on this phone.</Text>
    </Animated.View> : null}
    <SectionLabel colors={colors}>Pay with</SectionLabel>
    {!apps.available.length ? <Text style={{ color: colors.muted, fontSize: 12, marginBottom: 8 }}>No UPI app found on this phone.</Text> : null}
    <View style={card}>
      {apps.available.map((app, index) => row(app, true, index === apps.available.length - 1 && apps.missing.length === 0))}
      {apps.available.length > 0 && apps.missing.length > 0 ? <Pressable accessibilityRole="button" accessibilityLabel={expanded ? 'Hide not installed apps' : 'Show not installed apps'} onPress={() => setExpanded(v => !v)}
        style={{ minHeight: 56, flexDirection: 'row', alignItems: 'center', gap: 12, paddingHorizontal: 14, borderTopWidth: StyleSheet.hairlineWidth, borderColor: colors.border, opacity: 0.7 }}>
        <View style={{ width: 26 + 18 * (Math.min(apps.missing.length, 4) - 1), flexDirection: 'row' }}>{apps.missing.slice(0, 4).map((app, index) => <View key={app.packageName} style={{ marginLeft: index ? -8 : 0 }}><PaymentAppLogo appId={app.packageName} size={26} colors={colors} /></View>)}</View>
        <Text style={{ color: colors.muted, flex: 1, fontSize: 13 }}>{apps.missing.length === 1 ? apps.missing[0].label : apps.missing.slice(0, -1).map(a => a.label).join(', ') + ' and ' + apps.missing[apps.missing.length - 1].label} · not installed{apps.missing.length > 4 ? ` · +${apps.missing.length - 4}` : ''}</Text>{expanded ? <ChevronUp size={19} color={colors.muted} /> : <ChevronDown size={19} color={colors.muted} />}
      </Pressable> : null}
      {(!apps.available.length || expanded) && apps.missing.map((app, index) => row(app, false, index === apps.missing.length - 1))}
    </View>
    {state.kind === 'upi' ? <Text style={{ color: colors.muted, fontSize: 12, lineHeight: 18, marginTop: 10 }}>The app shows the recipient's name before you confirm. Check it matches {first}.</Text> : null}
  </>;
}
