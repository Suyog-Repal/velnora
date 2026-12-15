import { requireOptionalNativeModule } from 'expo-modules-core';
import * as Clipboard from 'expo-clipboard';
import { Platform } from 'react-native';
import type { PaymentApp } from './paymentAppModel';

type NativePayments = { installedApps(): PaymentApp[]; openApp(packageName: string): boolean };
const native = requireOptionalNativeModule<NativePayments>('VelnoraPayments');

export function installedPaymentApps(): PaymentApp[] {
  return Platform.OS === 'android' ? native?.installedApps() ?? [] : [];
}

/** Opens the chosen app. The user finds the recipient and completes payment there. */
export async function openPaymentApp(app: PaymentApp, recipient: string): Promise<boolean> {
  if (!native || Platform.OS !== 'android') return false;
  await Clipboard.setStringAsync(recipient);
  return native.openApp(app.packageName);
}

export function paymentAppsAvailable(): boolean { return Platform.OS === 'android' && !!native; }
