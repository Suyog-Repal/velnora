/**
 * What an attachment is (photo, receipt or PDF), its file name, and the checks a picked PDF must pass. Pure, tested in Node.
 * A PDF is stored with the existing 'photo' type and mime_type 'application/pdf', so no database change was needed on the device.
 * The same PDF checks and name rules run again on the server (backend/app/receipts.py).
 */
import type { AttachmentType } from '../db/types.ts';

export const PDF_MIME = 'application/pdf';
/** Matches the server's limit. */
export const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024;
const MAX_FILE_NAME = 120;

export const isPdf = (mimeType: string | null | undefined): boolean => mimeType === PDF_MIME;
export const attachmentLabel = (type: AttachmentType, mimeType?: string | null): string => (isPdf(mimeType) ? 'PDF' : type === 'scan' ? 'Receipt' : 'Photo');

/** A name that is safe to show, send and use for a file: last path part, no control, invisible or special characters. */
export function safeFileName(raw: string | null | undefined): string {
  const clean = (raw ?? '').split(/[/\\]/).pop()!
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g, '')
    .replace(/[<>:"|?*%#]/g, '_').replace(/\s+/g, ' ').replace(/^[ .]+|[ .]+$/g, '');
  const stem = [...clean.replace(/\.pdf$/i, '')].slice(0, MAX_FILE_NAME - 4).join('')
    .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '').trim();
  return `${stem || 'Document'}.pdf`;
}

export type PdfProblem = 'empty' | 'too_large' | 'not_pdf';
export const PDF_PROBLEMS: Record<PdfProblem, string> = {
  empty: 'is empty',
  too_large: 'is larger than 15 MB',
  not_pdf: 'is damaged or is not a PDF',
};

/** `head` is the first KB of the file and `tail` the last 64 KB, one character per byte. Renamed and cut-off files fail. */
export function pdfProblem(size: number, head: string, tail: string): PdfProblem | null {
  if (!size) return 'empty';
  if (size > MAX_ATTACHMENT_BYTES) return 'too_large';
  return /^(?:\u00ef\u00bb\u00bf|[\0\s])*%PDF-/.test(head) && tail.includes('%%EOF') ? null : 'not_pdf';
}

export function fileSizeText(bytes: number | null | undefined): string {
  if (!bytes) return '';
  return bytes < 1024 * 1024 ? `${Math.max(1, Math.round(bytes / 1024))} KB` : `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}
