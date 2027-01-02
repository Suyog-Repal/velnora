/**
 * Expo implementations of the attachment ports: permanent app-private files and the authenticated attachments API.
 * Files go to documentDirectory/attachments/ (survives restarts and is not cleared by the OS like the cache).
 */
import * as FileSystem from 'expo-file-system/legacy';
import * as IntentLauncher from 'expo-intent-launcher';
import { PDF_MIME, isPdf, pdfProblem, safeFileName, type PdfProblem } from './attachmentKinds.ts';
import type { AttachmentEntity, Session } from '../db/types.ts';
import type { AttachmentApi, AttachmentFs, PutResult, RemoteAttachment } from './attachmentService.ts';

const DIR = `${FileSystem.documentDirectory ?? ''}attachments/`;
const UPLOAD_TIMEOUT_MS = 120_000;

const extFor = (mime: string) => (isPdf(mime) ? 'pdf' : mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg');
function mimeFromUri(uri: string): string | null {
  const m = /\.(jpe?g|png|webp|heic|heif|gif)(?:$|\?)/i.exec(uri)?.[1]?.toLowerCase();
  if (!m) return null;
  return m === 'png' ? 'image/png' : m === 'webp' ? 'image/webp' : m === 'jpg' || m === 'jpeg' ? 'image/jpeg' : `image/${m}`;
}

async function ensureDir() {
  await FileSystem.makeDirectoryAsync(DIR, { intermediates: true }).catch(() => undefined);
}

/** Anything the server would refuse (HEIC, GIF, unknown) is converted to JPEG at full resolution before it is stored. */
async function toStorableImage(sourceUri: string): Promise<{ uri: string; mime: string; temp: boolean }> {
  const mime = mimeFromUri(sourceUri);
  if (mime === 'image/jpeg' || mime === 'image/png' || mime === 'image/webp') return { uri: sourceUri, mime, temp: false };
  const { ImageManipulator, SaveFormat } = await import('expo-image-manipulator');
  const ref = await ImageManipulator.manipulate(sourceUri).renderAsync();
  const out = await ref.saveAsync({ format: SaveFormat.JPEG, compress: 0.92 });
  return { uri: out.uri, mime: 'image/jpeg', temp: true };
}

export const expoAttachmentFs: AttachmentFs = {
  async importImage(sourceUri, attachmentId, mimeType) {
    await ensureDir();
    const src = isPdf(mimeType) ? { uri: sourceUri, mime: PDF_MIME, temp: false } : await toStorableImage(sourceUri);
    const fileName = `${attachmentId}.${extFor(src.mime)}`;
    const dest = `${DIR}${fileName}`;
    await FileSystem.copyAsync({ from: src.uri, to: dest });
    if (src.temp) await FileSystem.deleteAsync(src.uri, { idempotent: true }).catch(() => undefined);
    const info = await FileSystem.getInfoAsync(dest);
    if (!info.exists || !info.size) {
      await FileSystem.deleteAsync(dest, { idempotent: true }).catch(() => undefined);
      throw new Error('The file could not be read. Try another one.');
    }
    return { path: dest, sizeBytes: info.size ?? null, mimeType: src.mime, fileName };
  },
  async remove(path) { await FileSystem.deleteAsync(path, { idempotent: true }); },
  async exists(path) { return (await FileSystem.getInfoAsync(path)).exists; },
};

/** Checks a picked PDF by its content, not its name or the type another app claims. */
export async function checkPdf(uri: string): Promise<{ problem: PdfProblem | null; size: number }> {
  const info = await FileSystem.getInfoAsync(uri);
  const size = info.exists ? info.size ?? 0 : 0;
  const read = async (position: number, length: number) => atob(await FileSystem.readAsStringAsync(uri, { encoding: FileSystem.EncodingType.Base64, position, length }));
  const fits = size > 0 && pdfProblem(size, '%PDF-', '%%EOF') === null; // size alone first: nothing is read from a file that is too large
  const tail = Math.min(size, 65536);
  return { size, problem: pdfProblem(size, fits ? await read(0, Math.min(size, 1024)) : '', fits ? await read(size - tail, tail) : '') };
}

const SHARED_DIR = `${FileSystem.cacheDirectory ?? ''}shared-attachments/`;
/** Removes the copy made for the last share / "Open with". */
export const clearSharedCopies = () => FileSystem.deleteAsync(SHARED_DIR, { idempotent: true }).catch(() => undefined);
/** A copy under the PDF's own name for another app; stored files are named by id. Replaced by the next one. */
export async function namedCopy(path: string, fileName: string | null | undefined): Promise<string> {
  await clearSharedCopies();
  await FileSystem.makeDirectoryAsync(SHARED_DIR, { intermediates: true });
  const to = `${SHARED_DIR}${encodeURIComponent(safeFileName(fileName))}`;
  await FileSystem.copyAsync({ from: path, to });
  return to;
}

/** Fallback for PDFs the built-in reader cannot show. The other app gets temporary read access to this one file only. */
export async function openPdfWith(path: string, fileName: string | null | undefined): Promise<void> {
  const data = await FileSystem.getContentUriAsync(await namedCopy(path, fileName));
  await IntentLauncher.startActivityAsync('android.intent.action.VIEW', { data, type: PDF_MIME, flags: 1 /* FLAG_GRANT_READ_URI_PERMISSION */ });
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    p.then((v) => { clearTimeout(t); resolve(v); }, (e) => { clearTimeout(t); reject(e); });
  });
}

export function expoAttachmentApi(apiUrl: string): AttachmentApi {
  const base = `${apiUrl}/api/v1/receipts/attachments`;
  const auth = (s: Session) => ({ Authorization: `Bearer ${s.access_token}` });
  return {
    async put(session, a: AttachmentEntity): Promise<PutResult> {
      if (!apiUrl) return { kind: 'transient', reason: 'no server configured' };
      const q = [
        `transaction_id=${encodeURIComponent(a.transaction_id)}`, `attachment_type=${a.attachment_type}`, `page_index=${a.page_index}`,
        a.width ? `width=${Math.round(a.width)}` : '', a.height ? `height=${Math.round(a.height)}` : '',
      ].filter(Boolean).join('&');
      try {
        const res = await withTimeout(FileSystem.uploadAsync(`${base}/${encodeURIComponent(a.id)}?${q}`, a.local_path!, {
          httpMethod: 'PUT',
          uploadType: FileSystem.FileSystemUploadType.BINARY_CONTENT,
          // The name goes in a header, not in the address, so it never ends up in server access logs.
          headers: { ...auth(session), 'Content-Type': a.mime_type ?? 'image/jpeg', ...(isPdf(a.mime_type) ? { 'X-File-Name': encodeURIComponent(safeFileName(a.file_name)) } : null) },
        }), UPLOAD_TIMEOUT_MS);
        if (res.status === 200 || res.status === 201) return { kind: 'stored' };
        if (res.status === 410) return { kind: 'deleted' };
        if (res.status === 404) return { kind: 'not_found' };
        if (res.status === 401) return { kind: 'unauthorized' };
        // A server without PDF support yet: keep trying, so the file is backed up once the server is updated.
        if (res.status === 415 && isPdf(a.mime_type)) return { kind: 'transient', reason: 'HTTP 415' };
        if (res.status === 413 || res.status === 415 || res.status === 422) return { kind: 'rejected', status: res.status };
        return { kind: 'transient', reason: `HTTP ${res.status}` };
      } catch (e) {
        return { kind: 'transient', reason: e instanceof Error ? e.message : 'network' };
      }
    },
    async list(session, transactionId) {
      const res = await fetch(`${base}?transaction_id=${encodeURIComponent(transactionId)}`, { headers: auth(session) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { attachments?: RemoteAttachment[]; deleted_ids?: string[] };
      return { attachments: Array.isArray(body.attachments) ? body.attachments : [], deleted_ids: Array.isArray(body.deleted_ids) ? body.deleted_ids : [] };
    },
    async remove(session, attachmentId) {
      try {
        const res = await fetch(`${base}/${encodeURIComponent(attachmentId)}`, { method: 'DELETE', headers: auth(session) });
        if (res.status === 204 || res.status === 404) return 'ok';
        if (res.status === 401) return 'unauthorized';
        return 'transient';
      } catch { return 'transient'; }
    },
    async download(session, a) {
      await ensureDir();
      const dest = `${DIR}${a.id}.${extFor(a.mime_type ?? 'image/jpeg')}`;
      const res = await FileSystem.downloadAsync(`${base}/${encodeURIComponent(a.id)}`, dest, { headers: auth(session) });
      if (res.status !== 200) {
        await FileSystem.deleteAsync(dest, { idempotent: true }).catch(() => undefined);
        throw new Error('This attachment is not available offline yet. Connect to the internet to load it.');
      }
      return dest;
    },
  };
}
