/**
 * Gallery: a read-only view over the attachments of the person's transactions. Nothing is stored here; the rows come from
 * transaction_attachments (and the old single receipt of a transaction), so additions, deletions and category changes show
 * up the next time it is read. Pure except for the two functions that take a database, so it is tested in Node.
 */
import { loadNameResolver } from './merchantAliasService.ts';
import { AttachmentRepository } from '../db/repositories/attachmentRepository.ts';
import { displayCategory, loadClassifications } from '../ui/transactionPresentation.ts';
import { attachmentLabel, isPdf, safeFileName } from './attachmentKinds.ts';
import { ensureLocalFile, type AttachmentApi, type AttachmentFs } from './attachmentService.ts';
import { MONTH_NAMES, transactionDay } from './dateUtils.ts';
import type { AttachmentType, Direction, IDatabase, Session } from '../db/types.ts';

export interface GalleryItem {
  key: string;
  /** NULL for the old single receipt (earlier versions), which lives on the transaction row. */
  attachmentId: string | null;
  transactionId: string;
  /** Local file, or NULL while it only exists in the cloud. */
  uri: string | null;
  remoteId: string | null;
  type: AttachmentType;
  mimeType: string | null;
  width: number | null;
  height: number | null;
  /** PDFs only: the stored name of an image is a random id. */
  fileName: string | null;
  sizeBytes: number | null;
  merchant: string;
  /** Other names of this payee (the bank's, linked ones), for search. */
  otherNames?: string[];
  description: string;
  category: string;
  amountPaise: number;
  direction: Direction;
  date: string;
}

export type GalleryRowItem =
  | { kind: 'month'; key: string; label: string; count: number }
  | { kind: 'tiles'; key: string; items: GalleryItem[] };

export const GALLERY_COLUMNS = 3;
export type GalleryKind = 'all' | 'images' | 'pdfs';

// shortcut: reads metadata of every attachment at once (no image data); page the query if galleries reach tens of thousands.
export async function loadGallery(db: IDatabase, scope: string | null): Promise<GalleryItem[]> {
  const [stored, kinds, names] = await Promise.all([new AttachmentRepository(db).getForGallery(scope), loadClassifications(db, scope), loadNameResolver(db, scope)]);
  return stored.map((row) => names.show(row)).map((r) => ({
    key: r.attachment_id ?? `legacy-${r.transaction_id}`,
    attachmentId: r.attachment_id, transactionId: r.transaction_id, uri: r.local_path, remoteId: r.remote_id,
    type: r.attachment_type, mimeType: r.mime_type, width: r.width, height: r.height,
    fileName: isPdf(r.mime_type) ? safeFileName(r.file_name) : null, sizeBytes: r.size_bytes,
    merchant: r.counterparty, otherNames: [...(r.source_name ? [r.source_name] : []), ...(r.linked_names ?? [])], description: r.description ?? '',
    category: displayCategory({ category: r.category, presentation_kind: kinds.get(r.transaction_id) }),
    amountPaise: r.amount_paise, direction: r.direction, date: r.transaction_date,
  }));
}

const fold = (s: string) => s.trim().toLowerCase();

/** Categories that have attachments, most used first. Names differing only in case are one category. */
export function galleryCategories(items: readonly GalleryItem[]): string[] {
  const found = new Map<string, { name: string; count: number }>();
  for (const i of items) {
    const key = fold(i.category);
    const entry = found.get(key);
    if (entry) entry.count += 1; else if (key) found.set(key, { name: i.category.trim(), count: 1 });
  }
  return [...found.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).map((c) => c.name);
}

/**
 * File kind, category and search together. The names searched are the ones shown (a PDF's file name, "Receipt", "Photo"):
 * stored image names are random ids, which would match unrelated words such as "cafe".
 */
export function filterGallery(items: readonly GalleryItem[], category: string | null, query: string, kind: GalleryKind = 'all'): GalleryItem[] {
  const q = fold(query);
  const cat = category === null ? null : fold(category);
  return items.filter((i) => (kind === 'all' || (kind === 'pdfs') === isPdf(i.mimeType))
    && (cat === null || fold(i.category) === cat)
    && (!q || [i.merchant, i.description, attachmentLabel(i.type, i.mimeType), i.fileName ?? '', ...(i.otherNames ?? [])].some((text) => text.toLowerCase().includes(q))));
}

/** List rows: a month heading, then rows of three. Expects the newest-first order of loadGallery. */
export function galleryRows(items: readonly GalleryItem[]): GalleryRowItem[] {
  const months = new Map<string, GalleryItem[]>();
  for (const i of items) {
    const key = transactionDay(i.date).slice(0, 7);
    const list = months.get(key);
    if (list) list.push(i); else months.set(key, [i]);
  }
  const rows: GalleryRowItem[] = [];
  for (const [key, list] of months) {
    const [year, month] = key.split('-');
    rows.push({ kind: 'month', key, label: `${MONTH_NAMES[Number(month) - 1]} ${year}`, count: list.length });
    for (let n = 0; n < list.length; n += GALLERY_COLUMNS) rows.push({ kind: 'tiles', key: list[n].key, items: list.slice(n, n + GALLERY_COLUMNS) });
  }
  return rows;
}

/** The item's file on this device, downloading a cloud-only one the first time. NULL when it cannot be had right now. */
export async function resolveGalleryFile(
  db: IDatabase, fs: AttachmentFs, api: AttachmentApi, session: Session | null, item: GalleryItem,
  downloadLegacy: (session: Session, transactionId: string, remoteId: string) => Promise<string>,
): Promise<string | null> {
  try {
    if (item.attachmentId) return await ensureLocalFile(db, fs, api, session, item.attachmentId);
    if (item.uri && (await fs.exists(item.uri))) return item.uri;
    if (!item.remoteId || !session) return null;
    const path = await downloadLegacy(session, item.transactionId, item.remoteId);
    await db.runAsync('UPDATE transactions SET receipt_local_path = ? WHERE id = ? AND user_id = ?', path, item.transactionId, session.user.id); // device-private path, never synced
    return path;
  } catch {
    return null; // offline, signed out or gone from the server
  }
}
