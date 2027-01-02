import assert from 'node:assert/strict';
import { NodeSqliteAdapter } from '../../db/__tests__/testAdapter.ts';
import { runMigrations } from '../../db/migrations.ts';
import { TransactionRepository } from '../../db/repositories/transactionRepository.ts';
import { AttachmentRepository } from '../../db/repositories/attachmentRepository.ts';
import { removeAttachment, type AttachmentApi, type AttachmentFs } from '../attachmentService.ts';
import { attachmentLabel, fileSizeText, isPdf, pdfProblem, safeFileName, MAX_ATTACHMENT_BYTES } from '../attachmentKinds.ts';
import { filterGallery, galleryCategories, galleryRows, loadGallery, resolveGalleryFile } from '../galleryService.ts';
import type { Session } from '../../db/types.ts';

const session: Session = { user: { id: 'u1', full_name: 'U', email: 'u@x.y' }, access_token: 'a', refresh_token: 'r', token_type: 'bearer' };
const db = new NodeSqliteAdapter();
await runMigrations(db);
const txs = new TransactionRepository(db);
const atts = new AttachmentRepository(db);
const files = new Set<string>();
const fs: AttachmentFs = {
  async importImage() { throw new Error('the gallery never stores images'); },
  async remove(p) { files.delete(p); },
  async exists(p) { return files.has(p); },
};
let online = true; let downloads = 0;
const api = { async download(_s: Session, a: { id: string }) { if (!online) throw new Error('offline'); downloads++; const p = `dl/${a.id}`; files.add(p); return p; } } as unknown as AttachmentApi;
const noLegacy = async (): Promise<string> => { throw new Error('unexpected legacy download'); };

const addTx = (user_id: string | null, counterparty: string, category: string, day: string, description = '') => txs.create({
  user_id, amount: 120, direction: 'expense', counterparty, category, description, source: 'manual', transaction_date: `${day}T06:30:00.000Z`, sync_status: 'synced',
} as any);
let n = 0;
const attach = async (tx: { id: string; user_id: string | null }, page = 0, type: 'photo' | 'scan' = 'photo', local = true) => {
  const id = `cafe-${n++}`; const path = `f/${id}`;
  if (local) files.add(path);
  await atts.create({ id, transaction_id: tx.id, user_id: tx.user_id, local_path: local ? path : null, remote_id: local ? null : id, upload_status: local ? 'pending' : 'synced',
    attachment_type: type, page_index: page, deleted_at: null, file_name: `${id}.jpg`, mime_type: 'image/jpeg', size_bytes: 1, width: 10, height: 10 });
  return id;
};
const keys = (list: { key: string }[]) => list.map((i) => i.key);

assert.deepEqual(await loadGallery(db, 'u1'), []);
assert.deepEqual(galleryRows([]), []);

const fridge = await addTx('u1', 'Croma', 'Shopping', '2026-11-20', 'Fridge warranty');
const lunch = await addTx('u1', 'Udupi', 'Food', '2026-12-05');
const pet = await addTx('u1', 'Vet', 'Pet care', '2026-12-28');
await addTx('u1', 'No photo', 'Travel', '2026-12-30');
const foreign = await addTx('u2', 'Secret', 'Private', '2026-12-31');
const guest = await addTx(null, 'Guest shop', 'Food', '2026-12-31');
const f2 = await attach(fridge, 1, 'scan'); const f1 = await attach(fridge, 0);
const l1 = await attach(lunch); const p1 = await attach(pet, 0, 'photo', false);
await attach(foreign); const g1 = await attach(guest);

// Order, several attachments per transaction, account isolation.
let items = await loadGallery(db, 'u1');
assert.deepEqual(keys(items), [p1, l1, f1, f2], 'newest transaction first, page order inside a transaction, own files only');
assert.deepEqual(keys(await loadGallery(db, null)), [g1], 'guest data is separate');
await db.runAsync("UPDATE transaction_attachments SET user_id = 'u2' WHERE id = ?", l1);
assert.ok(!keys(await loadGallery(db, 'u1')).includes(l1), 'an attachment owned by another account is hidden even on an own transaction');
await db.runAsync("UPDATE transaction_attachments SET user_id = 'u1' WHERE id = ?", l1);

// Categories (custom included, only those with attachments), search, both together.
assert.deepEqual(galleryCategories(items), ['Shopping', 'Food', 'Pet care']);
assert.deepEqual(keys(filterGallery(items, 'pet CARE', '')), [p1]);
assert.deepEqual(keys(filterGallery(items, null, ' croma ')), [f1, f2]);
assert.deepEqual(keys(filterGallery(items, null, 'warranty')), [f1, f2]);
assert.deepEqual(keys(filterGallery(items, null, 'receipt')), [f2]);
assert.deepEqual(filterGallery(items, 'Food', 'croma'), [], 'search and category apply together');
assert.deepEqual(filterGallery(items, null, 'cafe'), [], 'random ids in file names are not searched');

// PDFs: found by file name, filtered by kind, apart from images whose stored names stay hidden.
{
  const id = `pdf-${n++}`; files.add(`f/${id}`);
  await atts.create({ id, transaction_id: lunch.id, user_id: 'u1', local_path: `f/${id}`, remote_id: null, upload_status: 'pending', attachment_type: 'photo', page_index: 5,
    deleted_at: null, file_name: 'Annual Dinner.pdf', mime_type: 'application/pdf', size_bytes: 2048, width: null, height: null });
  const mixed = await loadGallery(db, 'u1');
  assert.deepEqual(keys(mixed), [p1, l1, id, f1, f2], 'photos and PDFs share one order');
  const pdf = mixed.find((i) => i.key === id)!;
  assert.deepEqual([pdf.fileName, pdf.sizeBytes, isPdf(pdf.mimeType), attachmentLabel(pdf.type, pdf.mimeType)], ['Annual Dinner.pdf', 2048, true, 'PDF']);
  assert.ok(mixed.filter((i) => i.key !== id).every((i) => i.fileName === null));
  assert.deepEqual(keys(filterGallery(mixed, null, '', 'pdfs')), [id]);
  assert.deepEqual(keys(filterGallery(mixed, null, '', 'images')), [p1, l1, f1, f2]);
  assert.deepEqual(keys(filterGallery(mixed, null, 'annual din')), [id]);
  assert.deepEqual(keys(filterGallery(mixed, null, 'pdf')), [id]);
  assert.deepEqual(filterGallery(mixed, 'Shopping', '', 'pdfs'), [], 'kind and category apply together');
  assert.ok(!keys(await loadGallery(db, null)).includes(id), 'another scope never sees it');
  await atts.hardDelete(id);
}
// Content checks and names of picked PDFs.
assert.equal(pdfProblem(100, '%PDF-1.7\n', 'x\n%%EOF\n'), null);
assert.equal(pdfProblem(100, '\u00ef\u00bb\u00bf\n%PDF-1.4', '%%EOF'), null);
assert.equal(pdfProblem(0, '', ''), 'empty');
assert.equal(pdfProblem(MAX_ATTACHMENT_BYTES, '%PDF-', '%%EOF'), null);
assert.equal(pdfProblem(MAX_ATTACHMENT_BYTES + 1, '%PDF-', '%%EOF'), 'too_large');
for (const [head, tail] of [['\u0089PNG', '%%EOF'], ['%PDF-1.7', 'cut off'], ['<html>%PDF-1.7', '%%EOF']]) assert.equal(pdfProblem(100, head, tail), 'not_pdf');
for (const [raw, name] of [[null, 'Document.pdf'], ['../../etc/passwd', 'passwd.pdf'], ['C:\\docs\\bill.PDF', 'bill.pdf'], ['.pdf', 'pdf.pdf'], ['gpj\u202efdp.pdf', 'gpjfdp.pdf'],
  ['a\r\nb:c.pdf', 'ab_c.pdf'], ['फ्रिज बिल.pdf', 'फ्रिज बिल.pdf'], ['bad\ud800.pdf', 'bad.pdf']] as const) assert.equal(safeFileName(raw), name);
assert.equal(safeFileName(`${'x'.repeat(300)}.pdf`).length, 120);
assert.deepEqual([fileSizeText(null), fileSizeText(10), fileSizeText(348_160), fileSizeText(1_258_291)], ['', '1 KB', '340 KB', '1.2 MB']);

// Months and rows of three.
const rows = galleryRows(items);
assert.deepEqual(rows.map((r) => (r.kind === 'month' ? `${r.label} ${r.count}` : r.items.length)), ['December 2026 2', 2, 'November 2026 2', 2]);

// Files: kept as they are, downloaded once, unavailable offline, never fetched for another account.
const item = (key: string) => items.find((i) => i.key === key)!;
assert.equal(await resolveGalleryFile(db, fs, api, session, item(l1), noLegacy), `f/${l1}`); assert.equal(downloads, 0);
online = false;
assert.equal(await resolveGalleryFile(db, fs, api, session, item(p1), noLegacy), null);
online = true;
assert.equal(await resolveGalleryFile(db, fs, api, { ...session, user: { ...session.user, id: 'u2' } }, item(p1), noLegacy), null);
assert.equal(downloads, 0);
assert.equal(await resolveGalleryFile(db, fs, api, session, item(p1), noLegacy), `dl/${p1}`);
assert.equal(await resolveGalleryFile(db, fs, api, session, item(p1), noLegacy), `dl/${p1}`); assert.equal(downloads, 1);
files.delete(`f/${l1}`);
assert.equal(await resolveGalleryFile(db, fs, api, session, item(l1), noLegacy), null, 'a lost file that was never uploaded is unavailable, not an error');

// Edits and deletions show up on the next read.
await txs.update(lunch.id, { category: 'Eating out' } as any);
await removeAttachment(db, fs, session, f1);
items = await loadGallery(db, 'u1');
assert.deepEqual(keys(items), [p1, l1, f2]); assert.ok(galleryCategories(items).includes('Eating out') && !galleryCategories(items).includes('Food'));
await db.runAsync('UPDATE transactions SET deleted_at = ? WHERE id = ?', new Date().toISOString(), pet.id);
assert.deepEqual(keys(await loadGallery(db, 'u1')), [l1, f2], 'attachments of a deleted transaction are gone');

// The old single receipt appears too and is fetched once.
await db.runAsync("UPDATE transactions SET receipt_remote_id = 'r9' WHERE id = ?", lunch.id);
items = await loadGallery(db, 'u1');
const old = items.find((i) => !i.attachmentId)!;
assert.deepEqual(keys(items), [`legacy-${lunch.id}`, l1, f2]);
assert.equal(await resolveGalleryFile(db, fs, api, session, old, async (_s, id, remote) => `old/${id}-${remote}`), `old/${lunch.id}-r9`);
assert.equal((await loadGallery(db, 'u1'))[0].uri, `old/${lunch.id}-r9`);

// A large gallery stays quick and complete.
for (let i = 0; i < 300; i++) { const t = await addTx('u1', `Shop ${i}`, 'Food', `2025-0${1 + (i % 9)}-10`); for (let p = 0; p < 10; p++) await attach(t, p); }
const began = performance.now();
const many = await loadGallery(db, 'u1');
const grouped = galleryRows(filterGallery(many, 'food', 'shop'));
assert.equal(grouped.reduce((sum, r) => sum + (r.kind === 'tiles' ? r.items.length : 0), 0), 3000);
assert.equal(new Set(grouped.map((r) => `${r.kind}-${r.key}`)).size, grouped.length, 'list keys are unique');
assert.ok(performance.now() - began < 2000);
console.log('ok: gallery order, isolation, filters, months, files, live changes, old receipts, 3000 items');
