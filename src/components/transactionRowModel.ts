/**
 * What a transaction row shows, worked out from a stored transaction. Pure (no React Native), so every label is unit tested.
 * Display only: nothing here changes stored data.
 */
import type { TransactionEntity } from '../db/types.ts';
import { amountDisplay } from '../ui/displayModel.ts';
import { formatMinor } from '../ui/currency.ts';
import { categoryLabel, toTitleCase } from '../utils/format.ts';

export type RowDirection = 'income' | 'expense';
export type RowSyncState = 'synced' | 'pending' | 'failed';
/** `sms` gets the soft purple tag with a message icon; everything else the neutral grey tag. */
export interface SourceTag { label: string; kind: 'sms' | 'neutral' }

type SourceFields = Pick<TransactionEntity, 'source'> & Partial<Pick<TransactionEntity, 'capture_source' | 'detected_via' | 'payment_app' | 'payment_method'>>;

const APP_NAMES: Record<string, string> = { gpay: 'Google Pay', 'google pay': 'Google Pay', googlepay: 'Google Pay', phonepe: 'PhonePe', paytm: 'Paytm', bhim: 'BHIM', cred: 'CRED', 'amazon pay': 'Amazon Pay', amazonpay: 'Amazon Pay' };
const appName = (raw: string | null | undefined): string => {
  const key = (raw ?? '').trim().toLowerCase();
  return APP_NAMES[key] ?? (toTitleCase(raw) || 'App');
};

/**
 * One small tag for where the row came from. A payment app's notification names the app; a bank SMS says "SMS";
 * a manual entry shows its payment method when one is set (UPI, Cash, Card), otherwise "Manual".
 */
export function sourceTag(t: SourceFields): SourceTag {
  const via = t.detected_via ?? [];
  if (via.includes('payment_notification')) return { label: appName(t.payment_app), kind: 'neutral' };
  if (via.includes('sms')) return { label: 'SMS', kind: 'sms' };
  if (via.includes('truecaller_notification')) return { label: 'Truecaller', kind: 'neutral' };
  if (via.includes('csv_import')) return { label: 'Statement', kind: 'neutral' };
  const captured = t.capture_source ?? (t.source === 'sms' ? 'sms' : 'manual');
  if (captured === 'sms') return { label: 'SMS', kind: 'sms' };
  if (captured === 'notification') return { label: t.payment_app ? appName(t.payment_app) : 'Notification', kind: 'neutral' };
  if (captured === 'csv_import') return { label: 'Statement', kind: 'neutral' };
  const method = (t.payment_method ?? '').trim();
  return { label: method ? (method.toUpperCase() === 'UPI' ? 'UPI' : toTitleCase(method)) : 'Manual', kind: 'neutral' };
}

/** Guests have nothing to sync, so their rows are always quiet. */
export function syncState(t: Pick<TransactionEntity, 'sync_status' | 'user_id'>): RowSyncState {
  if (!t.user_id || t.sync_status === 'synced') return 'synced';
  return t.sync_status === 'failed' ? 'failed' : 'pending';
}

/** "−₹1,285" for money out (true minus sign), "+₹12,660" for money in. */
export function signedAmount(direction: RowDirection, paise: number): string {
  return amountDisplay(direction === 'income' ? Math.abs(paise) : -Math.abs(paise)).text;
}

const dayStart = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
const daysAgo = (d: Date, now: Date) => Math.round((dayStart(now) - dayStart(d)) / 86_400_000);
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const shortDate = (d: Date, now: Date) => `${d.getDate()} ${MONTHS[d.getMonth()]}${d.getFullYear() === now.getFullYear() ? '' : ` ${d.getFullYear()}`}`;

/** Day group header: "Today · 8 Dec", "Yesterday · 7 Dec", then "Sunday · 6 Dec" (year added when it is not this year). */
export function dayHeader(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const ago = daysAgo(d, now);
  const name = ago === 0 ? 'Today' : ago === 1 ? 'Yesterday' : WEEKDAYS[d.getDay()];
  return `${name} · ${shortDate(d, now)}`;
}

/** Local calendar day key, for grouping rows by the day they happened. */
export function dayKey(iso: string): string {
  const d = new Date(iso);
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

/** Compact rows (Home): "Today", "Yesterday", else "6 Dec" ("6 Dec 2025" for another year). */
export function relativeDay(iso: string, now = new Date()): string {
  const d = new Date(iso);
  const ago = daysAgo(d, now);
  return ago === 0 ? 'Today' : ago === 1 ? 'Yesterday' : shortDate(d, now);
}

/** List rows: "9:41 pm". */
export function timeOfDay(iso: string): string {
  const d = new Date(iso);
  const h = d.getHours(); const m = d.getMinutes();
  return `${h % 12 === 0 ? 12 : h % 12}:${String(m).padStart(2, '0')} ${h < 12 ? 'am' : 'pm'}`;
}

/** Money in minus money out for one day's rows (deleted rows ignored), in paise. */
export function dayNetPaise(items: Pick<TransactionEntity, 'direction' | 'amount_paise' | 'deleted_at'>[]): number {
  let net = 0;
  for (const t of items) {
    if (t.deleted_at) continue;
    net += t.direction === 'income' ? Math.abs(t.amount_paise) : -Math.abs(t.amount_paise);
  }
  return net;
}

/** "Net +₹375" / "Net −₹120" / "Net ₹0" with whether it is money in overall (shown green). */
export function dayNetLabel(netPaise: number): { text: string; positive: boolean } {
  if (netPaise === 0) return { text: `Net ${formatMinor(0)}`, positive: false };
  return { text: `Net ${signedAmount(netPaise > 0 ? 'income' : 'expense', netPaise)}`, positive: netPaise > 0 };
}

export interface RowModel { name: string; category: string; amount: string; direction: RowDirection; source: SourceTag; sync: RowSyncState }

/** Everything a row needs from a stored transaction, already formatted for display. */
export function rowModel(t: TransactionEntity): RowModel {
  const direction: RowDirection = t.direction === 'income' ? 'income' : 'expense';
  return {
    name: toTitleCase(t.counterparty) || 'Unknown',
    category: categoryLabel(t.category),
    amount: signedAmount(direction, t.amount_paise),
    direction,
    source: sourceTag(t),
    sync: syncState(t),
  };
}
