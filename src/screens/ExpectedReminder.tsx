import { toTitleCase } from '../utils/format';
import { useEffect, useState, type ReactNode } from 'react';
import { Ellipsis, PhoneOff, Plus, X } from 'lucide-react-native';
import { PillButton, SectionLabel, SheetHero } from '../ui/display';
import { dueDisplay, reminderTone, type ReminderTone } from '../ui/displayModel';
import { Alert, LayoutAnimation, Pressable, StyleSheet, Text, View } from 'react-native';
import { palette, space, tint } from '../../theme';
import { Input, Sheet, formatPaise, type Colors } from '../ui/common';
import { WhatsAppIcon } from '../ui/WhatsAppIcon';
import { PhoneNote, ReminderOptions, sendReminderOnWhatsApp } from './Reminder';
import { getServiceDb } from '../services/transactionService';
import { outstandingPaise, type ExpectedPayment } from '../services/expectedPaymentService';
import { canRemind, expectedReminderBody, friendlyExpectedReminderBody, reminderPhone } from '../services/expectedReminder';
import { getPaymentDetails, type PaymentDetails } from '../services/paymentDetails';
import { listContacts, type Contact } from '../services/splitService';
import { buildExpectedReminderMessage, buildUpiLink, greetingName, noPhoneNote, withSignature } from '../services/upiLinks';
import { dialCodeForPhone, normalizeContactPhone, phoneAddableOnRemind, reminderPhoneNext, reminderPhoneSendPlan, resolveExpectedPhone, saveExpectedPhone } from '../services/expectedPhone';
import { PhoneField } from '../ui/PhoneField';
import { useReduceMotion } from '../ui/motion';

const NO_DETAILS: PaymentDetails = { upiId: null, displayName: null, qrPath: null };

/**
 * "Remind on WhatsApp" for money someone still owes, with "More options" for editing the message, the QR and other apps.
 * Sends nothing by itself and records nothing. `actions` goes inside the detail sheet and `sheet` beside it; both are null
 * when there is nobody to remind.
 */
export function useExpectedReminder(item: ExpectedPayment | null, scope: string | null, colors: Colors, compact = false, onPhoneSaved?: () => void): { actions: ReactNode; sheet: ReactNode } {
  const [saved, setSaved] = useState<{ details: PaymentDetails; contacts: Contact[] } | null>(null);
  const [signature, setSignature] = useState(false);
  // An edit belongs to the item as it was: once the amount, date, name or reason changes, the standard message returns.
  const [draft, setDraft] = useState<{ version: string; text: string } | null>(null);
  const [picked, setPicked] = useState<{ version: string; tone: ReminderTone | 'friendly' } | null>(null);
  const [more, setMore] = useState(false);
  const [error, setError] = useState('');
  const [phoneMode, setPhoneMode] = useState<'card' | 'edit' | 'saved'>('card');
  const [phoneStarted, setPhoneStarted] = useState(false);
  const [phoneDraft, setPhoneDraft] = useState(''); const [dialCode, setDialCode] = useState('+91');
  const [phoneError, setPhoneError] = useState(false); const [phoneBusy, setPhoneBusy] = useState(false);
  const reduceMotion = useReduceMotion();
  const transition = () => { if (!reduceMotion) LayoutAnimation.configureNext({ duration: 200, update: { type: 'easeInEaseOut' }, create: { type: 'easeInEaseOut', property: 'opacity' }, delete: { type: 'easeInEaseOut', property: 'opacity' } }); };
  const id = item && canRemind(item) ? item.id : null;
  useEffect(() => {
    setSaved(null); setSignature(false); setDraft(null); setPicked(null); setMore(false); setError('');
    setPhoneMode('card'); setPhoneStarted(false); setPhoneDraft(''); setDialCode('+91'); setPhoneError(false);
    if (!id) return;
    let live = true;
    const db = getServiceDb();
    // Either read may fail: the reminder still works without a UPI ID or a phone number.
    void Promise.all([getPaymentDetails(db, scope).catch(() => NO_DETAILS), listContacts(db, scope).catch(() => [] as Contact[])])
      .then(([details, contacts]) => { if (live) setSaved({ details, contacts }); });
    return () => { live = false; };
  }, [id, scope]);

  if (!item || !canRemind(item)) return { actions: null, sheet: null };
  const version = [item.id, item.amount_paise, item.paid_paise, item.due_date, item.person, item.note].join('|');
  const edited = draft?.version === version ? draft.text : null;
  const details = saved?.details ?? NO_DETAILS;
  const left = outstandingPaise(item);
  const tone = picked?.version === version ? picked.tone : reminderTone(item.due_date);
  const due = dueDisplay(item.due_date);
  const defaultBody = tone === 'friendly' ? friendlyExpectedReminderBody(item, details.upiId) : tone === 'overdue' && reminderTone(item.due_date) === 'overdue'
    ? expectedReminderBody(item, details.upiId)
    : buildExpectedReminderMessage({
      name: item.person, amountPaise: left, reason: item.note, upiId: details.upiId,
      timingSentence: tone === 'today' ? 'The payment is due today.' : tone === 'overdue' ? 'The payment is overdue.' : item.due_date ? 'A quick heads-up before the payment is due.' : undefined,
    });
  const body = edited ?? defaultBody;
  const changeTone = (next: ReminderTone | 'friendly') => {
    if (next === tone) return;
    const apply = () => { setDraft(null); setPicked({ version, tone: next }); setError(''); };
    if (edited !== null && edited !== defaultBody) Alert.alert('Replace your edits?', 'Changing the tone creates a new message.', [
      { text: 'Keep editing', style: 'cancel' }, { text: 'Replace message', onPress: apply },
    ]);
    else apply();
  };
  const { phone, note } = reminderPhone(saved?.contacts ?? [], item);
  const resolution = resolveExpectedPhone(saved?.contacts ?? [], item.person);
  const phoneNote = resolution.kind === 'ambiguous' && note ? noPhoneNote(item.person) : note;
  const first = greetingName(toTitleCase(item.person));
  const showPhoneCard = !!saved && (phoneStarted || phoneAddableOnRemind(resolution));
  const cancelPhone = () => { transition(); setPhoneMode(reminderPhoneNext('cancel', !!resolution.phone));
    setPhoneDraft(resolution.phone ?? ''); setDialCode(dialCodeForPhone(resolution.phone)); setPhoneError(false); };
  const savePhone = async (): Promise<string | null | false> => {
    const normalized = normalizeContactPhone(phoneDraft, dialCode);
    if (!normalized.ok) { setPhoneError(true); return false; }
    if (!normalized.value) { if (phoneMode === 'edit') { transition(); setPhoneMode(reminderPhoneNext('cancel', !!resolution.phone)); setPhoneDraft(resolution.phone ?? ''); } return null; }
    setPhoneBusy(true);
    try {
      const result = await saveExpectedPhone(getServiceDb(), scope, item.person, phoneDraft, dialCode);
      const contacts = await listContacts(getServiceDb(), scope);
      setSaved((previous) => previous ? { ...previous, contacts } : previous);
      setPhoneDraft(result.phone ?? ''); setDialCode(dialCodeForPhone(result.phone)); setPhoneMode(reminderPhoneNext('saved', true)); setPhoneError(false); transition();
      onPhoneSaved?.();
      return result.phone;
    } catch { setError("Couldn't save the phone number"); return false; }
    finally { setPhoneBusy(false); }
  };
  const upiLink = details.upiId ? buildUpiLink({ pa: details.upiId, pn: details.displayName, amountPaise: left, note: item.note || 'Payment' }) : null;

  const getText = (): string | null => {
    if (!body.trim()) { setError('Write a message first.'); return null; }
    setError('');
    return withSignature(body.trim(), signature);
  };
  const send = () => { const text = getText(); if (!text) return; void (async () => {
    const plan = reminderPhoneSendPlan(phoneMode, phoneDraft, dialCode, phone);
    if (plan.kind === 'invalid') { setPhoneError(true); return; }
    const nextPhone = plan.kind === 'save' && showPhoneCard ? await savePhone() : plan.kind === 'send' ? plan.phone : phone;
    if (nextPhone === false) return;
    await sendReminderOnWhatsApp(text, nextPhone, setError);
  })(); };
  const phoneContent = showPhoneCard ? <View style={{ backgroundColor: colors.card, borderColor: colors.border, borderWidth: StyleSheet.hairlineWidth,
    borderRadius: 18, paddingHorizontal: 14, paddingVertical: 12, marginTop: 8 }}>
    {phoneMode === 'saved' ? <PhoneField colors={colors} value={phoneDraft} dialCode={dialCode} onDialCode={setDialCode} showLabel={false}
      onChangeText={setPhoneDraft} saved onEdit={() => { transition(); setPhoneMode(reminderPhoneNext('edit', true)); }} /> : phoneMode === 'edit' ? <View style={{ gap: 10 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Text style={{ color: colors.text, fontSize: 14, fontWeight: '500', flex: 1 }}>Phone number for {first}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Cancel adding phone" onPress={cancelPhone}
          style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}><X size={18} color={colors.muted} /></Pressable>
      </View>
      <PhoneField colors={colors} value={phoneDraft} onChangeText={(value) => { setPhoneDraft(value); setPhoneError(false); }}
        dialCode={dialCode} onDialCode={setDialCode} error={phoneError} autoFocus />
      <PillButton kind="filled" height={44} label="Save number" colors={colors} disabled={phoneBusy} onPress={() => { void savePhone(); }} />
      <Pressable accessibilityRole="button" onPress={cancelPhone}
        style={{ minHeight: 44, justifyContent: 'center', alignItems: 'center' }}><Text style={{ color: palette.report, fontSize: 13, fontWeight: '500' }}>Cancel</Text></Pressable>
      <Text style={{ color: colors.muted, fontSize: 12 }}>Saved to {first}'s contact on this phone.</Text>
    </View> : <View style={{ flexDirection: 'row', alignItems: 'center', gap: 9 }}>
      <View style={{ width: 38, height: 38, borderRadius: 10, backgroundColor: colors.canvas2 ?? colors.canvas, alignItems: 'center', justifyContent: 'center' }}>
        <PhoneOff size={18} color={colors.muted} />
      </View>
      <View style={{ flex: 1 }}><Text style={{ color: colors.text, fontSize: 14, fontWeight: '500' }}>No phone saved for {first}</Text>
        <Text style={{ color: colors.muted, fontSize: 12 }}>WhatsApp will ask you to choose the chat</Text></View>
      <Pressable accessibilityRole="button" onPress={() => { transition(); setPhoneStarted(true); setPhoneMode(reminderPhoneNext('add', false)); }}
        style={{ minHeight: 44, borderRadius: 22, paddingHorizontal: 10, flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: tint(palette.report, 0.12) }}>
        <Plus size={15} color={palette.accentText} /><Text style={{ color: palette.accentText, fontSize: 13, fontWeight: '500' }}>Add number</Text>
      </Pressable>
    </View>}
  </View> : undefined;
  const errorText = error ? <Text style={{ color: palette.expenseText, marginBottom: space.sm }} accessibilityLiveRegion="polite">{error}</Text> : null;

  const actions = compact ? <View>
    <Pressable onPress={send} disabled={!saved} accessibilityRole="button" accessibilityState={{ disabled: !saved }}
      style={{ alignSelf: 'flex-start', flexDirection: 'row', alignItems: 'center', minHeight: 44, gap: 7, opacity: saved ? 1 : 0.5 }}>
      <WhatsAppIcon size={16} color={palette.incomeText} />
      <Text style={{ color: palette.incomeText, fontSize: 13, fontWeight: '500' }}>Remind on WhatsApp</Text>
    </Pressable>
    {errorText}
  </View> : <View style={{ marginTop: 12 }}>
    <View style={{ flexDirection: 'row', gap: 8 }}>
      <PillButton grow height={46} kind="green" label="Remind on WhatsApp" colors={colors} onPress={send} disabled={!saved}
        icon={<WhatsAppIcon size={17} color={palette.incomeText} />} />
      <Pressable onPress={() => { setError(''); setPhoneStarted(false); setPhoneMode('card'); setMore(true);
        void listContacts(getServiceDb(), scope).then((contacts) => setSaved((previous) => previous ? { ...previous, contacts } : previous)).catch(() => undefined);
      }} disabled={!saved} accessibilityRole="button" accessibilityLabel="More reminder options"
        style={{ width: 46, height: 46, borderRadius: 23, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, backgroundColor: colors.card, alignItems: 'center', justifyContent: 'center' }}>
        <Ellipsis size={20} color={colors.text} />
      </Pressable>
    </View>
    {saved && phoneNote && <PhoneNote colors={colors} note={phoneNote} />}
    {!more && errorText}
  </View>;

  const title = 'Remind ' + greetingName(toTitleCase(item.person));
  const caption = formatPaise(left) + (item.note ? ' for ' + item.note : '') + (item.due_date ? ' · ' + due.label.toLowerCase() : '');
  const sheet = <Sheet visible={more} onClose={() => { setError(''); setMore(false); setPhoneStarted(false); setPhoneMode('card'); setPhoneDraft(''); setPhoneError(false); }} title={title} handlesOnly colors={colors} footerGap={space.xxl + space.sm}
    footer={<>{errorText}<PillButton kind="whatsapp" height={48} colors={colors} label="Send on WhatsApp" icon={<WhatsAppIcon size={18} color={palette.onNavy} />} onPress={send} /></>}>
    <SheetHero title={title} titleSize={20} caption={caption} colors={colors} />
    <SectionLabel colors={colors}>Tone</SectionLabel>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
      {([['upcoming', 'Upcoming'], ['today', 'Due today'], ['overdue', 'Overdue'], ['friendly', 'Friendly']] as const).map(([value, label]) =>
        <Pressable key={value} onPress={() => changeTone(value)} accessibilityRole="radio" accessibilityState={{ checked: value === tone }}
          style={{ flexGrow: 1, minWidth: 70, paddingHorizontal: 8, minHeight: 44, borderRadius: 99, borderWidth: StyleSheet.hairlineWidth, borderColor: value === tone ? palette.purpleFill : colors.border, backgroundColor: value === tone ? palette.purpleFill : colors.card, justifyContent: 'center', alignItems: 'center' }}>
          <Text style={{ color: value === tone ? palette.onNavy : colors.text, fontSize: 13 }}>{label}</Text>
        </Pressable>)}
    </View>
    <ReminderOptions colors={colors} name={toTitleCase(item.person)} getText={getText} phoneNote={showPhoneCard ? null : phoneNote} phoneContent={phoneContent} signature={signature} onSignature={setSignature}
      details={details} amountPaise={left} upiLink={upiLink} onError={setError}
      detailsHint="Add your UPI ID or QR in Profile → Payment details to include your UPI ID and show a QR. The reminder works without them."
      preview={<>
        <Input purple colors={colors} value={body} onChangeText={(text) => { setDraft({ version, text }); setError(''); }} multiline textAlignVertical="top"
          accessibilityLabel="Reminder message" style={{ minHeight: 112, paddingVertical: space.md, backgroundColor: colors.card, fontSize: 14, lineHeight: 21 }} />
        {edited !== null && <PillButton label="Reset message" colors={colors} onPress={() => { setDraft(null); setError(''); }} />}
      </>} />
  </Sheet>;

  return { actions, sheet };
}
