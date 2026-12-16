import type { Contact } from './splitService.ts';
import { cleanUpi } from './splitService.ts';
import { normalizeMerchantKey } from './merchantAliasService.ts';
import { PAYMENT_APPS, paymentPhone } from './paymentAppModel.ts';
import type { IDatabase } from '../db/types.ts';
import { createContact, listContacts, updateContact } from './splitService.ts';
import { normalizeContactPhone } from './expectedPhone.ts';

export type PayState = { kind: 'upi'; upiId: string; phone: string | null; contact: Contact | null } |
  { kind: 'phone'; phone: string; displayPhone: string; contact: Contact | null } |
  { kind: 'none' | 'ambiguous'; contact: Contact | null };

export function validUpi(value: string | null | undefined): string | null {
  try { return cleanUpi(value); } catch { return null; }
}

export function copyablePhone(value: string | null | undefined): string | null {
  if (!value) return null;
  const digits = value.replace(/\D/g, '');
  if (!/^\d{7,15}$/.test(digits)) return null;
  return paymentPhone(value) ?? digits;
}

export function resolvePayState(contacts: Contact[], person: string, contactId?: string): PayState {
  const matches = contactId ? contacts.filter(c => c.id === contactId) : contacts.filter(c => c.name_key === normalizeMerchantKey(person));
  if (!matches.length) return { kind: 'none', contact: null };
  const values = new Set(matches.map(c => `${validUpi(c.upi_id) ?? ''}\0${copyablePhone(c.phone) ?? ''}`));
  if (values.size > 1) return { kind: 'ambiguous', contact: null };
  const contact = matches.length === 1 ? matches[0] : null;
  const upiId = validUpi(matches[0].upi_id);
  const phone = copyablePhone(matches[0].phone);
  if (upiId) return { kind: 'upi', upiId, phone, contact };
  if (phone) return { kind: 'phone', phone, displayPhone: matches[0].phone ?? phone, contact };
  return { kind: 'none', contact };
}

export function buildPayLink(upiId: string, name: string, amountPaise: number, note = 'Settling up'): string | null {
  const pa = validUpi(upiId);
  if (!pa || !Number.isSafeInteger(amountPaise) || amountPaise <= 0) return null;
  const tn = note.trim().replace(/\s+/g, ' ').slice(0, 50);
  const parts = { pa, pn: name.trim(), am: (amountPaise / 100).toFixed(2), cu: 'INR', tn };
  return `upi://pay?${Object.entries(parts).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}`;
}

export function amountChip(paise: number | null, owed: number): 'full' | 'partial' | null {
  if (paise === null || paise <= 0) return null;
  if (paise === owed && owed > 0) return 'full';
  return paise < owed ? 'partial' : null;
}

export function splitPaymentApps(installedPackages: readonly string[]) {
  const installed = new Set(installedPackages);
  return { available: PAYMENT_APPS.filter(a => installed.has(a.packageName)), missing: PAYMENT_APPS.filter(a => !installed.has(a.packageName)) };
}

export function copyFallback(state: PayState, opened: boolean): 'upi' | 'phone' | null {
  if (opened) return null;
  return state.kind === 'upi' ? 'upi' : state.kind === 'phone' ? 'phone' : null;
}

export async function savePayUpi(db: IDatabase, scope: string | null, person: string, value: string, contactId?: string): Promise<PayState> {
  const upiId = validUpi(value);
  if (!upiId) throw new Error('Enter a valid UPI ID');
  const contacts = await listContacts(db, scope);
  const state = resolvePayState(contacts, person, contactId);
  if (state.kind === 'ambiguous') throw new Error('Payment details are ambiguous');
  if (state.contact) await updateContact(db, scope, state.contact.id, { upiId });
  else if (contacts.some(c => c.name_key === normalizeMerchantKey(person))) {
    for (const contact of contacts.filter(c => c.name_key === normalizeMerchantKey(person))) await updateContact(db, scope, contact.id, { upiId });
  }
  else await createContact(db, scope, { name: person, upiId });
  return resolvePayState(await listContacts(db, scope), person, contactId);
}

export async function savePayPhone(db: IDatabase, scope: string | null, person: string, value: string, contactId?: string, dialCode = '+91'): Promise<PayState> {
  const normalized = normalizeContactPhone(value, dialCode);
  if (!normalized.ok || !normalized.value) throw new Error('Enter a valid phone number');
  const contacts = await listContacts(db, scope);
  const state = resolvePayState(contacts, person, contactId);
  if (state.kind === 'ambiguous') throw new Error('Payment details are ambiguous');
  if (state.contact) await updateContact(db, scope, state.contact.id, { phone: normalized.value });
  else if (contacts.some(c => c.name_key === normalizeMerchantKey(person))) {
    for (const contact of contacts.filter(c => c.name_key === normalizeMerchantKey(person))) await updateContact(db, scope, contact.id, { phone: normalized.value });
  } else await createContact(db, scope, { name: person, phone: normalized.value });
  return resolvePayState(await listContacts(db, scope), person, contactId);
}
