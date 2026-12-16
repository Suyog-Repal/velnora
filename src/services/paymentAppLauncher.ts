import { requireOptionalNativeModule } from 'expo-modules-core';
import { Linking, Platform } from 'react-native';
import type { PaymentApp } from './paymentAppModel';
import { buildPayLink } from './paySheetModel';

export type PaymentLaunchResult = 'opened' | 'unsupported' | 'unavailable' | 'invalid';
type NativePayments = { installedApps(): PaymentApp[]; openPayment(packageName: string, link: string): PaymentLaunchResult; openApp(packageName: string): PaymentLaunchResult };
const native = requireOptionalNativeModule<NativePayments>('VelnoraPayments');

export function installedPaymentApps(): PaymentApp[] {
  try { return Platform.OS === 'android' ? native?.installedApps() ?? [] : []; }
  catch { return []; }
}

export async function detectPaymentApps(apps: readonly PaymentApp[]): Promise<PaymentApp[]> {
  if (Platform.OS === 'android') return installedPaymentApps();
  if (Platform.OS !== 'ios') return [];
  const schemes: Record<string, string> = {
    'com.google.android.apps.nbu.paisa.user': 'tez://',
    'com.phonepe.app': 'phonepe://',
    'net.one97.paytm': 'paytmmp://',
  };
  const found = await Promise.all(apps.map(async app => {
    try { return schemes[app.packageName] && await Linking.canOpenURL(schemes[app.packageName]) ? app : null; }
    catch { return null; }
  }));
  return found.filter((app): app is PaymentApp => app !== null);
}

/** Opens a direct UPI request in the selected app. The app verifies the beneficiary and processes payment. */
export async function openPaymentApp(app: PaymentApp, input: { recipient: string; name: string; amountPaise: number }): Promise<PaymentLaunchResult> {
  const link = buildPayLink(input.recipient, input.name, input.amountPaise);
  if (!link) return 'invalid';
  if (Platform.OS === 'android') {
    try { return native?.openPayment(app.packageName, link) ?? 'unavailable'; }
    catch { return 'unavailable'; }
  }
  const schemes: Record<string, string> = {
    'com.google.android.apps.nbu.paisa.user': 'tez://upi/pay',
    'com.phonepe.app': 'phonepe://pay',
    'net.one97.paytm': 'paytmmp://upi/pay',
  };
  const scheme = schemes[app.packageName];
  if (Platform.OS !== 'ios' || !scheme) return 'unsupported';
  try { const url = scheme + link.slice('upi://pay'.length); if (!await Linking.canOpenURL(url)) return 'unavailable'; await Linking.openURL(url); return 'opened'; }
  catch { return 'unavailable'; }
}

export async function openMobilePaymentApp(app: PaymentApp): Promise<PaymentLaunchResult> {
  if (Platform.OS === 'android') {
    try { return native?.openApp(app.packageName) ?? 'unavailable'; }
    catch { return 'unavailable'; }
  }
  const schemes: Record<string, string> = {
    'com.google.android.apps.nbu.paisa.user': 'tez://',
    'com.phonepe.app': 'phonepe://',
    'net.one97.paytm': 'paytmmp://',
  };
  const scheme = schemes[app.packageName];
  if (Platform.OS !== 'ios' || !scheme) return 'unsupported';
  try { await Linking.openURL(scheme); return 'opened'; } catch { return 'unavailable'; }
}

export function paymentAppsAvailable(): boolean { return Platform.OS === 'android' && !!native; }
