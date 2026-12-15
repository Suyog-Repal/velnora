import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { palette, radius } from '../../theme';
import { type as typo } from '../../typography';
import { PaymentAppLogo } from './PaymentAppLogo';
import { formatPaise, type Colors } from './common';
import { PAYMENT_APPS, paymentPhone, type PaymentApp } from '../services/paymentAppModel';
import { installedPaymentApps, openPaymentApp, paymentAppsAvailable } from '../services/paymentAppLauncher';

/** App handoff for personal payments. The user confirms the result in their chosen payment app. */
export function PaymentAppChooser({ name, phone, upiId, amountPaise, note, colors }: {
  name: string; phone?: string | null; upiId?: string | null; amountPaise: number; note?: string; colors: Colors;
}) {
  const mobile = paymentPhone(phone);
  const upi = upiId?.trim() || null;
  const [method, setMethod] = useState<'phone' | 'upi'>(upi ? 'upi' : 'phone');
  const [installed, setInstalled] = useState<PaymentApp[]>([]);
  const [error, setError] = useState('');
  useEffect(() => { setMethod(upi ? 'upi' : 'phone'); setError(''); }, [upi, mobile, name]);
  useEffect(() => { setInstalled(installedPaymentApps()); }, [name]);
  if (!mobile && !upi) return <Text style={{ ...typo.caption, color: colors.muted, marginTop: 10 }}>
    Add {name}'s Indian mobile number or UPI ID on their friend page to pay them from here.
  </Text>;

  const recipient = method === 'phone' && mobile ? mobile : upi ?? mobile!;
  const launch = (app: PaymentApp) => {
    if (amountPaise <= 0) { setError('Enter an amount greater than zero.'); return; }
    setError('');
    try {
      const result = openPaymentApp(app, { recipient, name, amountPaise, note });
      if (result === 'unsupported') setError(`${app.label} does not accept this direct UPI request. Try another app or use a UPI ID.`);
      else if (result !== 'opened') setError(`${app.label} could not open the payment. Check that it is installed.`);
    } catch { setError(`${app.label} could not open the payment. Try again.`); }
  };

  return <View style={{ marginTop: 14, gap: 9 }}>
    <Text style={{ ...typo.bodyStrong, color: colors.text }}>Pay {name}</Text>
    {mobile && upi ? <View style={{ flexDirection: 'row', gap: 8 }}>
      {([['upi', 'UPI ID'], ['phone', 'Mobile number']] as const).map(([key, label]) => <Pressable key={key} onPress={() => setMethod(key)} accessibilityRole="radio" accessibilityState={{ checked: method === key }}
        style={{ minHeight: 44, justifyContent: 'center', borderRadius: radius.pill, borderWidth: 1, borderColor: method === key ? palette.report : colors.border, backgroundColor: colors.card, paddingHorizontal: 14 }}>
        <Text style={{ ...typo.chip, color: method === key ? palette.report : colors.text, fontWeight: method === key ? '600' : '400' }}>{label}</Text>
      </Pressable>)}
    </View> : null}
    <Text selectable style={{ ...typo.caption, color: colors.muted }}>{method === 'phone' ? `Mobile ${mobile}` : `UPI ID ${upi}`}</Text>
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'stretch' }}>
      {PAYMENT_APPS.map((app) => { const available = installed.some((entry) => entry.packageName === app.packageName); return <Pressable key={app.packageName} disabled={!available} onPress={() => launch(app)} accessibilityRole="button" accessibilityState={{ disabled: !available }} accessibilityLabel={`${app.label}${available ? `, open to pay ${name}` : ', not installed'}`}
        style={({ pressed }) => ({ width: '31.5%', minWidth: 0, alignItems: 'center', justifyContent: 'center', gap: 5, minHeight: 100, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card, opacity: available ? pressed ? 0.7 : 1 : 0.48, padding: 7 })}>
        <PaymentAppLogo appId={app.packageName} size={36} colors={colors} />
        <Text numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8} style={{ ...typo.captionStrong, color: colors.text, textAlign: 'center' }}>{app.label}</Text>
        {!available ? <Text style={{ color: colors.muted, fontSize: 10 }}>Not installed</Text> : null}
      </Pressable>; })}
    </View>
    {!paymentAppsAvailable() ? <Text style={{ ...typo.caption, color: colors.muted }}>Payment app selection needs an updated Android build.</Text>
      : installed.length === 0 ? <Text style={{ ...typo.caption, color: colors.muted }}>Install a supported UPI app to pay from here.</Text> : null}
    <Text style={{ ...typo.caption, color: colors.muted }}>
      Opens a payment for {formatPaise(amountPaise)} to {recipient}. Check the verified recipient name in the app before paying. Record it here only after the app confirms payment.
    </Text>
    {method === 'phone' ? <Text style={{ ...typo.caption, color: colors.muted }}>The mobile number must be registered as a UPI Number to receive this payment.</Text> : null}
    {error ? <Text style={{ ...typo.caption, color: palette.expenseText }} accessibilityLiveRegion="polite">{error}</Text> : null}
  </View>;
}
