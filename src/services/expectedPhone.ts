import type { IDatabase } from '../db/types.ts';
import { normalizeMerchantKey } from './merchantAliasService.ts';
import { createContact, listContacts, updateContact, type Contact } from './splitService.ts';
import { whatsAppNumber } from './upiLinks.ts';

export type PhoneResolution = { kind: 'none'; phone: null; contact: null } | { kind: 'one'; phone: string | null; contact: Contact } |
  { kind: 'shared'; phone: string; contact: null } | { kind: 'ambiguous'; phone: null; contact: null };

export function resolveExpectedPhone(contacts: Contact[], person: string): PhoneResolution {
  const key = normalizeMerchantKey(person);
  const matches = key ? contacts.filter((c) => c.name_key === key) : [];
  if (!matches.length) return { kind: 'none', phone: null, contact: null };
  if (matches.length === 1) return { kind: 'one', phone: whatsAppNumber(matches[0].phone) ? matches[0].phone : null, contact: matches[0] };
  const numbers = [...new Set(matches.map((c) => whatsAppNumber(c.phone)))];
  if (numbers.length === 1 && numbers[0]) return { kind: 'shared', phone: matches.find((c) => c.phone)?.phone ?? numbers[0], contact: null };
  return { kind: 'ambiguous', phone: null, contact: null };
}

export const phoneVisibleOnNew = (person: string, resolution: PhoneResolution): boolean => !!normalizeMerchantKey(person) &&
  resolution.kind !== 'ambiguous' && !resolution.phone;
export const phoneVisibleOnEdit = (person: string, resolution: PhoneResolution): boolean => !!normalizeMerchantKey(person) && resolution.kind !== 'ambiguous';
export const phoneAddableOnRemind = (resolution: PhoneResolution): boolean => resolution.kind !== 'ambiguous' && !resolution.phone;

export function reminderPhoneNext(action: 'add' | 'cancel' | 'saved' | 'edit', hasStoredPhone: boolean): 'card' | 'edit' | 'saved' {
  if (action === 'add' || action === 'edit') return 'edit';
  if (action === 'saved') return 'saved';
  return hasStoredPhone ? 'saved' : 'card';
}

export function reminderPhoneSendPlan(mode: 'card' | 'edit' | 'saved', draft: string, dialCode: string, stored: string | null):
  { kind: 'invalid' } | { kind: 'save' } | { kind: 'send'; phone: string | null } {
  if (mode !== 'edit') return { kind: 'send', phone: stored };
  const normalized = normalizeContactPhone(draft, dialCode);
  if (!normalized.ok) return { kind: 'invalid' };
  return normalized.value ? { kind: 'save' } : { kind: 'send', phone: null };
}

/** Existing contact cleaner remains the final storage validator. */
export function normalizeContactPhone(raw: string, dialCode = '+91'): { ok: true; value: string | null } | { ok: false } {
  const typed = raw.trim();
  if (!typed) return { ok: true, value: null };
  if (!/^\+?[\d\s()-]+$/.test(typed)) return { ok: false };
  let digits = typed.replace(/\D/g, '');
  let dial = dialCode.replace(/\D/g, '');
  if (!/^\+\d{1,4}$/.test(dialCode)) return { ok: false };
  if (typed.startsWith('+')) {
    if (digits.startsWith('91') && /^91[6-9]\d{9}$/.test(digits)) { dial = '91'; digits = digits.slice(2); }
    else if (digits.startsWith(dial)) digits = digits.slice(dial.length);
    else return { ok: false };
  } else if (dial === '91') {
    digits = digits.replace(/^0/, '');
    if (digits.startsWith('91') && digits.length === 12) digits = digits.slice(2);
  } else digits = digits.replace(/^0/, '');
  if (dial === '91' ? !/^[6-9]\d{9}$/.test(digits) : digits.length < 6 || digits.length + dial.length > 15) return { ok: false };
  return { ok: true, value: `+${dial}${digits}` };
}

export function formatContactPhone(phone: string | null): string {
  if (!phone) return '';
  const digits = phone.replace(/\D/g, '');
  if (/^(91)?[6-9]\d{9}$/.test(digits)) {
    const local = digits.slice(-10);
    return `+91 ${local.slice(0, 5)} ${local.slice(5)}`;
  }
  if (phone.startsWith('+')) {
    const dial = ['+971', '+91', '+81', '+65', '+61', '+49', '+44', '+33', '+1'].find((code) => phone.startsWith(code));
    if (!dial) return phone;
    return `${dial} ${phone.slice(dial.length)}`.trim();
  }
  return phone;
}

export function dialCodeForPhone(phone: string | null): string {
  return ['+971', '+91', '+81', '+65', '+61', '+49', '+44', '+33', '+1'].find((code) => phone?.startsWith(code)) ?? '+91';
}

export async function saveExpectedPhone(db: IDatabase, scope: string | null, person: string, raw: string, dialCode = '+91'):
  Promise<{ phone: string | null; changed: boolean }> {
  const normalized = normalizeContactPhone(raw, dialCode);
  if (!normalized.ok) throw new Error('Enter a valid phone number');
  const resolved = resolveExpectedPhone(await listContacts(db, scope), person);
  if (resolved.kind === 'ambiguous' || resolved.kind === 'shared') throw new Error('Edit this number from the friend contact.');
  if (resolved.kind === 'one') {
    if ((resolved.contact.phone ?? null) === normalized.value) return { phone: normalized.value, changed: false };
    await updateContact(db, scope, resolved.contact.id, { phone: normalized.value });
    return { phone: normalized.value, changed: true };
  }
  if (!normalized.value) return { phone: null, changed: false };
  await createContact(db, scope, { name: person, phone: normalized.value });
  return { phone: normalized.value, changed: true };
}
