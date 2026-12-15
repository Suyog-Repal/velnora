import assert from 'node:assert/strict';
import { NodeSqliteAdapter } from '../../db/__tests__/testAdapter.ts';
import { runMigrations } from '../../db/migrations.ts';
import type { IDatabase } from '../../db/types.ts';
import { createContact, listContacts } from '../splitService.ts';
import { formatContactPhone, normalizeContactPhone, phoneAddableOnRemind, phoneVisibleOnEdit, phoneVisibleOnNew, reminderPhoneNext, reminderPhoneSendPlan, resolveExpectedPhone, saveExpectedPhone } from '../expectedPhone.ts';
import { whatsAppLinks } from '../upiLinks.ts';

const fresh = async () => { const db = new NodeSqliteAdapter() as unknown as IDatabase; await runMigrations(db); return db; };
const valid = (raw: string, code?: string) => { const result = normalizeContactPhone(raw, code); assert.equal(result.ok, true); return result.ok ? result.value : null; };

assert.equal(valid('9876543210'), '+919876543210');
assert.equal(valid('98765 43210'), '+919876543210');
assert.equal(valid('98765-43210'), '+919876543210');
assert.equal(valid('09876543210'), '+919876543210');
assert.equal(valid('+91 98765 43210'), '+919876543210');
assert.equal(valid('919876543210'), '+919876543210');
assert.equal(valid(''), null);
assert.equal(normalizeContactPhone('1234').ok, false);
assert.equal(normalizeContactPhone('1234567890123456').ok, false);
assert.equal(valid('202 555 0123', '+1'), '+12025550123');
assert.equal(valid('123456', '+44'), '+44123456');
assert.equal(normalizeContactPhone('12345', '+44').ok, false);
assert.equal(formatContactPhone('9876543210'), '+91 98765 43210');
assert.equal(formatContactPhone('+919876543210'), '+91 98765 43210');
assert.equal(formatContactPhone('+12025550123'), '+1 2025550123');
assert.match(whatsAppLinks('Hello', '+919876543210').app, /phone=919876543210/);
assert.match(whatsAppLinks('Hello', '9876543210').app, /phone=919876543210/);
assert.deepEqual(reminderPhoneSendPlan('card', '', '+91', null), { kind: 'send', phone: null });
assert.deepEqual(reminderPhoneSendPlan('saved', '', '+91', '+919876543210'), { kind: 'send', phone: '+919876543210' });
assert.deepEqual(reminderPhoneSendPlan('edit', '9876543210', '+91', null), { kind: 'save' });
assert.deepEqual(reminderPhoneSendPlan('edit', '123', '+91', null), { kind: 'invalid' });
assert.deepEqual(reminderPhoneSendPlan('edit', '', '+91', null), { kind: 'send', phone: null });
assert.equal(reminderPhoneNext('add', false), 'edit');
assert.equal(reminderPhoneNext('cancel', false), 'card');
assert.equal(reminderPhoneNext('saved', true), 'saved');
assert.equal(reminderPhoneNext('edit', true), 'edit');
assert.equal(reminderPhoneNext('cancel', true), 'saved');

const db = await fresh();
let contacts = await listContacts(db, null);
let r = resolveExpectedPhone(contacts, 'Asha Rao');
assert.equal(r.kind, 'none');
assert.equal(phoneVisibleOnNew('Asha Rao', r), true);
assert.equal(phoneVisibleOnEdit('Asha Rao', r), true);
assert.equal(phoneAddableOnRemind(r), true);
await saveExpectedPhone(db, null, 'Asha Rao', '');
assert.equal((await listContacts(db, null)).length, 0, 'blank phone creates no contact');
await saveExpectedPhone(db, null, 'Asha Rao', '98765 43210');
contacts = await listContacts(db, null);
assert.equal(contacts.length, 1);
assert.equal(contacts[0].name, 'Asha Rao');
assert.equal(contacts[0].phone, '+919876543210');
r = resolveExpectedPhone(contacts, 'asha  rao');
assert.equal(r.kind, 'one');
assert.equal(phoneVisibleOnNew('Asha Rao', r), false);
assert.equal(phoneVisibleOnEdit('Asha Rao', r), true);
assert.equal(phoneAddableOnRemind(r), false);
assert.equal((await saveExpectedPhone(db, null, 'Asha Rao', '+91 98765 43210')).changed, false);
await saveExpectedPhone(db, null, 'Asha Rao', '9123456789');
assert.equal((await listContacts(db, null))[0].phone, '+919123456789');
await saveExpectedPhone(db, null, 'Asha Rao', '');
contacts = await listContacts(db, null);
assert.equal(contacts.length, 1, 'clearing keeps the contact');
assert.equal(contacts[0].phone, null);

await createContact(db, null, { name: 'Bala', phone: '9876543210' });
await createContact(db, null, { name: 'bala', phone: '+919876543210' });
r = resolveExpectedPhone(await listContacts(db, null), 'Bala');
assert.equal(r.kind, 'shared');
assert.equal(phoneVisibleOnNew('Bala', r), false);
assert.equal(phoneAddableOnRemind(r), false);
await createContact(db, null, { name: 'BALA', phone: '+919111111111' });
r = resolveExpectedPhone(await listContacts(db, null), 'Bala');
assert.equal(r.kind, 'ambiguous');
assert.equal(phoneVisibleOnNew('Bala', r), false);
assert.equal(phoneVisibleOnEdit('Bala', r), false);
assert.equal(phoneAddableOnRemind(r), false);
await assert.rejects(saveExpectedPhone(db, null, 'Bala', '9000000000'));
assert.equal((await listContacts(db, null)).length, 4, 'ambiguous match creates nothing');

for (const route of ['Remind', 'New', 'Edit']) {
  const routeDb = await fresh();
  await saveExpectedPhone(routeDb, null, 'Priya Shah', '98765 43210');
  assert.equal((await listContacts(routeDb, null))[0].phone, '+919876543210', route);
}

console.log('expected phone tests passed');
