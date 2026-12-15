/** Apps supported by the payment picker; Android lists which are installed. */
export interface PaymentApp { packageName: string; label: string }
export const PAYMENT_APPS: readonly PaymentApp[] = [
  { packageName: 'com.google.android.apps.nbu.paisa.user', label: 'Google Pay' },
  { packageName: 'com.phonepe.app', label: 'PhonePe' },
  { packageName: 'net.one97.paytm', label: 'Paytm' },
  { packageName: 'com.dreamplug.androidapp', label: 'CRED' },
  { packageName: 'in.org.npci.upiapp', label: 'BHIM' },
  { packageName: 'in.amazon.mShop.android.shopping', label: 'Amazon Pay' },
];

/** Only an Indian mobile number can be searched as a UPI recipient here. */
export function paymentPhone(phone?: string | null): string | null {
  const digits = (phone ?? '').replace(/\D/g, '');
  if (/^91[6-9]\d{9}$/.test(digits)) return digits.slice(2);
  return /^[6-9]\d{9}$/.test(digits) ? digits : null;
}
