import { CAPTURE_SOURCES } from '../services/captureSources.ts';

export function resolvePaymentAppLogo<T>(appId: string, assets: Readonly<Record<string, T>>) {
  if (appId === 'in.amazon.mShop.android.shopping' || appId.toLowerCase() === 'amazon pay') {
    return { asset: assets['in.amazon.mShop.android.shopping'], initials: 'A' };
  }
  const source = CAPTURE_SOURCES.find((entry) => entry.kind === 'notification' && (entry.id === appId || entry.label.toLowerCase() === appId.toLowerCase()));
  const initials: Readonly<Record<string, string>> = { 'Google Pay': 'G', PhonePe: 'Pe', Paytm: 'P', BHIM: 'B', CRED: 'C', Truecaller: 'T' };
  return { asset: source ? assets[source.id] : undefined, initials: source ? initials[source.label] : appId.trim().charAt(0).toUpperCase() || '?' };
}
