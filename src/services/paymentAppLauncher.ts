import { requireOptionalNativeModule } from 'expo-modules-core';
import { Platform } from 'react-native';
import type { PaymentApp } from './paymentAppModel';
import { buildUpiLink } from './upiLinks';

export type PaymentLaunchResult = 'opened' | 'unsupported' | 'unavailable' | 'invalid';
type NativePayments = { installedApps(): PaymentApp[]; openPayment(packageName: string, link: string): PaymentLaunchResult };
const native = requireOptionalNativeModule<NativePayments>('VelnoraPayments');

export function installedPaymentApps(): PaymentApp[] {
  return Platform.OS === 'android' ? native?.installedApps() ?? [] : [];
}

/** Opens a direct UPI request in the selected app. The app verifies the beneficiary and processes payment. */
export function openPaymentApp(app: PaymentApp, input: { recipient: string; name: string; amountPaise: number; note?: string }): PaymentLaunchResult {
  if (!native || Platform.OS !== 'android') return 'unavailable';
  const link = buildUpiLink({ pa: input.recipient, pn: input.name, amountPaise: input.amountPaise, note: input.note });
  if (!link || input.amountPaise <= 0) return 'invalid';
  return native.openPayment(app.packageName, link);
}

export function paymentAppsAvailable(): boolean { return Platform.OS === 'android' && !!native; }
