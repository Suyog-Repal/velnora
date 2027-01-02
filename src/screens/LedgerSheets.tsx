import { categoryLabel, toTitleCase } from '../utils/format';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import * as FileSystem from 'expo-file-system/legacy';
import { ensureContrast, palette, tint } from '../../theme';
import { Button, Chip, Input, Labeled, Sheet, formatPaise, type Colors } from '../ui/common';
import { completeTransactionReview, getReviewDetails, getReviewQueue, getServiceDb, type ReviewDetails, type ReviewItem } from '../services/transactionService';
import { REVIEW_FIELD_LABELS } from '../services/transactionCompleteness';
import { AccountPicker } from '../ui/AccountPicker';
import { sourceLabel } from '../services/ledgerRules';
import { categoryIcon } from '../ui/categoryIcon';
import { getCategorySuggestions } from '../services/categorySuggestions';
import type { CategoryView } from '../services/categoryService';
import { MAX_STATEMENT_BYTES, applyStatement, defaultExcludedLines, displayName, flagStatementOverlaps, parseStatementCsv, previewStatement, type ImportSummary, type PreviewRow, type PreviewStatus } from '../services/statementImport';
import { categorizeRows } from '../services/statementCategorizer';
import { readPdfStatement, type PdfPageIssue } from '../services/pdfStatementImport';
import { withheldToRow, type PdfStatementMeta, type WithheldRecord } from '../services/pdfStatementParser';
import type { Reconciliation } from '../services/upiStatementParser';
import { expoPdfExtractPort, removeTempFile } from '../services/pdfStatementFiles';
import { rememberCategory } from '../services/merchantAliasService';
import { PayeeSuggestions, useKnownPayees } from '../components/PayeeNameTools';
import { getBaseApiUrl } from '../services/syncApi';
import type { Direction, Session, TransactionEntity } from '../db/types';

const when = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' });

export function ReviewSheet({ visible, session, colors, onClose, onComplete }: {
  visible: boolean; session: Session | null; colors: Colors; onClose: () => void; onComplete: (id: string) => void;
}) {
  const [items, setItems] = useState<ReviewItem[]>([]);
  const [error, setError] = useState('');
  useEffect(() => {
    if (!visible) return;
    setError('');
    void getReviewQueue(session).then(setItems).catch(() => setError('Could not load transactions.'));
  }, [visible]); // eslint-disable-line react-hooks/exhaustive-deps

  return <Sheet visible={visible} onClose={onClose} title="Review transactions" colors={colors}>
    {error ? <Text style={{ color: palette.expenseText, marginBottom: 8 }}>{error}</Text> : null}
    {items.length === 0 ? <Text style={{ color: colors.muted }}>Nothing needs your attention.</Text> : null}
    {items.map(({ transaction: row, missing }) => <View key={row.id} style={{ borderBottomWidth: 1, borderBottomColor: colors.border, paddingVertical: 12 }}>
      <Text style={{ color: colors.text, fontWeight: '700' }}>{toTitleCase(row.counterparty)} · {formatPaise(row.amount_paise)}</Text>
      <Text style={{ color: colors.muted, fontSize: 12, marginTop: 2 }}>{when(row.transaction_date)} · {row.direction === 'income' ? 'Money in' : 'Money out'}</Text>
      <Text style={{ color: colors.text, marginTop: 6 }}>Needs: {missing.length ? missing.map((m) => REVIEW_FIELD_LABELS[m].toLowerCase()).join(', ') : 'a quick check'}</Text>
      <View style={{ marginTop: 8 }}><Button title="Complete" onPress={() => { onClose(); onComplete(row.id); }} /></View>
    </View>)}
  </Sheet>;
}

/** The screen a review notification opens. Shows the whole transaction, and asks only for what actually needs attention. */
export function CompleteTransactionSheet({ transactionId, session, categories, colors, onClose, onChanged, onEdit }: {
  transactionId: string | null; session: Session | null; categories: CategoryView[]; colors: Colors; onClose: () => void; onChanged: () => void; onEdit: (tx: TransactionEntity) => void;
}) {
  const [details, setDetails] = useState<ReviewDetails | null>(null);
  const [category, setCategory] = useState('');
  const [merchant, setMerchant] = useState('');
  const [direction, setDirection] = useState<Direction>('expense');
  const [bank, setBank] = useState('');
  const [last4, setLast4] = useState('');
  const [duplicate, setDuplicate] = useState<'keep' | 'merge' | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setDetails(null); setError(''); setDuplicate(null); setCategory('');
    if (!transactionId) return;
    let live = true;
    void getReviewDetails(transactionId, session).then(async (next) => {
      if (!live) return;
      if (!next) { setError('This transaction is no longer available.'); return; }
      const suggestion = next.missing.includes('category')
        ? (await getCategorySuggestions(getServiceDb(), session?.user.id ?? null, next.transaction, { limit: 1 }).catch(() => []))[0] ?? ''
        : next.transaction.category;
      if (!live) return;
      setCategory(suggestion);
      setDetails(next); setMerchant(next.missing.includes('merchant') ? '' : next.transaction.counterparty);
      setDirection(next.transaction.direction === 'income' ? 'income' : 'expense');
      setBank(next.transaction.bank_name ?? ''); setLast4(next.transaction.account_last4 ?? '');

    }).catch(() => { if (live) setError('Could not load this transaction.'); });
    return () => { live = false; };
  }, [transactionId, session]);

  const knownPayees = useKnownPayees(!!details?.missing.includes('merchant'), session?.user.id ?? null);
  const typeCats = categories.filter((c) => c.type === direction);
  const chosen = typeCats.find((c) => c.name.toLowerCase() === category.toLowerCase());
  const changeDirection = (next: Direction) => {
    setDirection(next);
    if (!categories.some((c) => c.type === next && c.name.toLowerCase() === category.toLowerCase())) setCategory('');
  };

  if (!transactionId) return null;
  const tx = details?.transaction;
  const open = tx?.verification_status === 'needs_review';
  const needs = (field: ReviewDetails['missing'][number]) => !!open && !!details?.missing.includes(field);
  const account = last4 ? `${bank || 'Unknown bank'} ··${last4}` : bank ? `${bank}, exact account unknown` : 'Unknown';

  const save = async () => {
    if (!tx || !details || busy) return;
    if (needs('duplicate') && !duplicate) { setError('Choose whether this is one payment or two.'); return; }
    if (duplicate !== 'merge') {
      if (needs('merchant') && !merchant.trim()) { setError('Enter who it was for.'); return; }
      if (!chosen) { setError('Choose a category.'); return; }
    }
    setBusy(true); setError('');
    try {
      await completeTransactionReview(tx.id, {
        ...(needs('merchant') ? { counterparty: merchant.trim() } : {}),
        ...(chosen ? { category: chosen.name, category_id: chosen.isCustom ? chosen.id : null } : {}),
        direction,
        ...(needs('account') ? { bank_name: bank.trim() || null, account_last4: last4.trim() || null } : {}),
        ...(duplicate ? { duplicate } : {}),
      }, session);
      onChanged(); onClose();
    } catch (e) { setError(e instanceof Error ? e.message : 'Could not save.'); } finally { setBusy(false); }
  };

  const moneyColor = direction === 'income' ? '#4ade80' : '#fb923c';
  const amountColor = ensureContrast(moneyColor, colors.card, 4.5);
  const merging = duplicate === 'merge';

  return <Sheet visible onClose={onClose} title={open ? 'Pick a category' : 'Transaction'} colors={colors} closeButtonSize={44} footer={open ? <>
    {error ? <Text accessibilityRole="alert" style={{ color: palette.expenseText, marginBottom: 8 }}>{error}</Text> : null}
    <Pressable accessibilityRole="button" accessibilityState={{ disabled: busy || (!chosen && !merging), busy }}
      disabled={busy || (!chosen && !merging)} onPress={() => void save()}
      style={({ pressed }) => ({ height: 52, borderRadius: 16, backgroundColor: palette.purpleFill, alignItems: 'center', justifyContent: 'center', opacity: busy || (!chosen && !merging) ? 0.5 : pressed ? 0.85 : 1 })}>
      {busy ? <ActivityIndicator color={palette.onNavy} /> : <Text style={{ color: palette.onNavy, fontSize: 16, fontWeight: '600' }}>{merging ? 'Confirm same payment' : chosen ? `Save as ${chosen.name}` : 'Choose a category'}</Text>}
    </Pressable>
  </> : undefined}>
    {!tx ? error ? <Text style={{ color: colors.muted }}>{error}</Text> : <ActivityIndicator color={palette.report} accessibilityLabel="Loading transaction" /> : null}
    {tx ? <View style={{ borderRadius: 18, paddingVertical: 14, paddingHorizontal: 16, backgroundColor: colors.card, gap: 8, marginBottom: 16 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
        <Text style={{ color: amountColor, fontSize: 30, fontWeight: '700' }}>{direction === 'income' ? '+' : ''}{formatPaise(tx.amount_paise)}</Text>
        <View style={{ borderRadius: 999, backgroundColor: tint(moneyColor, 0.15), paddingHorizontal: 10, paddingVertical: 6 }}>
          <Text style={{ color: amountColor, fontSize: 12, fontWeight: '600' }}>{direction === 'income' ? '\u2193 Money in' : '\u2191 Money out'}</Text>
        </View>
      </View>
      <Text style={{ color: colors.text, fontSize: 16, fontWeight: '600' }}>{toTitleCase(merchant.trim() || tx.counterparty)}</Text>
      <Text numberOfLines={1} style={{ color: colors.muted, fontSize: 12 }}>{new Date(tx.transaction_date).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true }).replace(/am|pm/gi, (period) => period.toLowerCase())}{' \u00b7 '}{account}{' \u00b7 via '}{sourceLabel(tx)}</Text>
    </View> : null}
    {open && !merging ? <>
      <View accessibilityRole="radiogroup" accessibilityLabel="Transaction type" style={{ height: 44, borderRadius: 16, backgroundColor: colors.card, flexDirection: 'row', padding: 3, marginBottom: 16 }}>
        {(['expense', 'income'] as const).map((value) => <Pressable key={value} accessibilityRole="radio" accessibilityState={{ checked: direction === value }} onPress={() => changeDirection(value)}
          style={{ flex: 1, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: direction === value ? tint(palette.purpleFill, 0.15) : 'transparent' }}>
          <Text style={{ color: direction === value ? palette.report : colors.muted, fontSize: 14, fontWeight: '600' }}>{value === 'expense' ? 'Expense' : 'Income'}</Text>
        </Pressable>)}
      </View>
      <View accessibilityRole="radiogroup" accessibilityLabel="Category" style={{ gap: 8, marginBottom: 16 }}>
        {Array.from({ length: Math.ceil(typeCats.length / 4) }, (_, row) => <View key={row} style={{ flexDirection: 'row', gap: 8 }}>
          {Array.from({ length: 4 }, (_, column) => {
            const c = typeCats[row * 4 + column];
            if (!c) return <View key={column} style={{ flex: 1 }} />;
            const Icon = categoryIcon(c);
            const active = chosen?.id === c.id;
            return <Pressable key={c.id} accessibilityRole="radio" accessibilityLabel={c.name} accessibilityState={{ checked: active }} onPress={() => setCategory(c.name)}
              style={({ pressed }) => ({ flex: 1, height: 80, borderRadius: 16, borderWidth: active ? 2 : 1, borderColor: active ? c.color : colors.border, backgroundColor: active ? tint(c.color, 0.15) : colors.card, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 3, gap: 6, opacity: pressed ? 0.8 : 1 })}>
              <Icon size={24} color={c.color} />
              <Text numberOfLines={2} style={{ color: colors.text, fontSize: 11, lineHeight: 14, textAlign: 'center' }}>{categoryLabel(c.name)}</Text>
            </Pressable>;
          })}
        </View>)}
        {!typeCats.length ? <Text style={{ color: colors.muted }}>No {direction} categories available.</Text> : null}
      </View>
    </> : null}
    {tx && !open ? <View style={{ marginTop: 12 }}><Text style={{ color: colors.muted, marginBottom: 10 }}>Nothing is missing here.</Text><Button title="Edit transaction" kind="ghost" onPress={() => { onClose(); onEdit(tx); }} /></View> : null}
    {needs('duplicate') && details?.duplicateOf ? <Labeled label="POSSIBLE DUPLICATE" colors={colors} hint={`May be the same payment as ${toTitleCase(details.duplicateOf.counterparty)} on ${when(details.duplicateOf.transaction_date)}. Not counted in totals until you choose.`}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        <Chip label="Same payment" active={duplicate === 'merge'} onPress={() => setDuplicate('merge')} colors={colors} />
        <Chip label="Two payments" active={duplicate === 'keep'} onPress={() => setDuplicate('keep')} colors={colors} />
      </View>
    </Labeled> : null}
    {needs('merchant') && duplicate !== 'merge' ? <Labeled label="WHO WAS IT FOR?" colors={colors}><Input colors={colors} value={merchant} onChangeText={setMerchant} placeholder="Merchant or person" maxLength={80} accessibilityLabel="Merchant" />
      <View style={{ marginTop: 8 }}><PayeeSuggestions query={merchant} known={knownPayees} colors={colors} onPick={setMerchant} /></View></Labeled> : null}
    {needs('account') && duplicate !== 'merge' ? <Labeled label={direction === 'income' ? 'WHICH BANK RECEIVED IT?' : 'WHICH BANK PAID?'} colors={colors} hint="Its balance is updated with this payment. Choose “Not a bank” for cash or a wallet.">
      <AccountPicker scope={tx?.user_id ?? null} value={{ bank_name: bank || null, account_last4: last4 || null }} noneLabel="Not a bank" colors={colors}
        onChange={(v) => { setBank(v?.bank_name ?? ''); setLast4(v?.account_last4 ?? ''); }} />
    </Labeled> : null}
  </Sheet>;
}

const STATUS_TEXT: Record<PreviewStatus, string> = { new: 'New', matched: 'Already recorded', possible: 'Possible duplicate', already_imported: 'Imported before' };

const dayLabel = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '');

/**
 * Statement import, one sheet for both file types. CSV is read on the phone. A PDF is sent to the person's own Velnora
 * server to read its text (they are told first; nothing is stored there) and is then parsed here. Either way the person
 * reviews every line, can leave lines out and change categories, and nothing touches the ledger until they confirm.
 */
export function StatementImportSheet({ visible, mode, scope, session, categories, refreshSession, colors, onClose, onImported }: {
  visible: boolean; mode: 'csv' | 'pdf'; scope: string | null; session: Session | null; categories: CategoryView[]; refreshSession?: (stale: Session) => Promise<Session | null>;
  colors: Colors; onClose: () => void; onImported: () => void;
}) {
  const pdf = mode === 'pdf';
  const [preview, setPreview] = useState<PreviewRow[] | null>(null);
  const [skipped, setSkipped] = useState<Set<number>>(new Set());
  const [edited, setEdited] = useState<Map<number, string>>(new Map());
  const [editing, setEditing] = useState<number | null>(null);
  const [remember, setRemember] = useState(true);
  const [parseErrors, setParseErrors] = useState(0);
  const [fileName, setFileName] = useState('');
  const [meta, setMeta] = useState<PdfStatementMeta | null>(null);
  const [summary, setSummary] = useState<(ImportSummary & { needsCategory: number }) | null>(null);
  const [error, setError] = useState('');
  const [stage, setStage] = useState('');
  const [busy, setBusy] = useState(false);
  const [read, setRead] = useState<{ pageCount: number; pagesProcessed: number; pageIssues: PdfPageIssue[]; incomplete: boolean; withheld: WithheldRecord[]; reconciliation: Reconciliation | null; recordsDetected: number } | null>(null);
  const [chosen, setChosen] = useState<Map<number, 'income' | 'expense'>>(new Map()); // direction the person picked for a withheld record
  const [showEvidence, setShowEvidence] = useState<number | null>(null);
  const [acceptIncomplete, setAcceptIncomplete] = useState(false);

  useEffect(() => { if (visible) { setPreview(null); setSummary(null); setError(''); setSkipped(new Set()); setEdited(new Map()); setEditing(null); setMeta(null); setStage(''); setRead(null); setChosen(new Map()); setShowEvidence(null); setAcceptIncomplete(false); } }, [visible]);

  const pickCsv = async () => {
    const res = await DocumentPicker.getDocumentAsync({ type: ['text/csv', 'text/comma-separated-values', 'application/csv', 'application/vnd.ms-excel', 'text/plain'], copyToCacheDirectory: true, multiple: false });
    if (res.canceled || !res.assets[0]) return;
    const asset = res.assets[0];
    if ((asset.size ?? 0) > MAX_STATEMENT_BYTES) { setError('This file is too large. Export a shorter date range.'); return; }
    const text = await FileSystem.readAsStringAsync(asset.uri);
    await FileSystem.deleteAsync(asset.uri, { idempotent: true }).catch(() => undefined); // the cached copy is not kept
    const parsed = parseStatementCsv(text);
    if (!parsed.headerFound) { setError('Could not find date, description and amount columns. Please export the statement as CSV, or use Import PDF Statement.'); return; }
    if (parsed.rows.length === 0) { setError('No transactions were found in this file.'); return; }
    setParseErrors(parsed.errors.length);
    setFileName(asset.name ?? '');
    setPreview(await previewStatement(getServiceDb(), scope, parsed.rows));
  };

  const pickPdf = async () => {
    const res = await DocumentPicker.getDocumentAsync({ type: 'application/pdf', copyToCacheDirectory: true, multiple: false });
    if (res.canceled || !res.assets[0]) return; // cancelling is not an error
    const asset = res.assets[0];
    try {
      setStage('Reading your statement…');
      const result = await readPdfStatement({ uri: asset.uri, name: asset.name ?? '', mimeType: asset.mimeType, size: asset.size }, session, expoPdfExtractPort(getBaseApiUrl()), refreshSession,
        (step, page, total) => setStage(step === 'reading' ? 'Statement read. Checking each transaction...' : `Checking page ${page} of ${total}...`));
      if (!result.ok) { setError(result.message); return; }
      setStage('Comparing with your ledger...');
      const db = getServiceDb();
      const rows = await categorizeRows(db, scope, result.rows);
      const checked = await flagStatementOverlaps(db, scope, await previewStatement(db, scope, rows));
      setParseErrors(result.errors.length);
      setFileName(asset.name ?? '');
      setMeta(result.meta);
      setRead({ pageCount: result.pageCount, pagesProcessed: result.pagesProcessed, pageIssues: result.pageIssues, incomplete: result.incomplete, withheld: result.withheld, reconciliation: result.reconciliation, recordsDetected: result.recordsDetected });
      setSkipped(defaultExcludedLines(checked)); // a possible duplicate is added only if the person says so
      setPreview(checked);
    } finally { await removeTempFile(asset.uri); }
  };

  const pick = async () => {
    if (busy) return;
    setError(''); setBusy(true);
    try { await (pdf ? pickPdf() : pickCsv()); } catch { setError(pdf ? 'Could not read that file. Nothing was imported.' : 'Could not read that file.'); } finally { setBusy(false); setStage(''); }
  };

  const withEdits = (rows: PreviewRow[]): PreviewRow[] => rows.map((p) => {
    const category = edited.get(p.row.line);
    return category ? { ...p, row: { ...p.row, category, categoryConfidence: 'user' as const, needsReview: false } } : p;
  });

  const confirm = async () => {
    if (!preview || busy) return;
    setBusy(true); setError('');
    try {
      let final = withEdits(preview);
      // Records the reader would not import on its own become rows only because the person chose their direction; saved as "needs review".
      const extra = (read?.withheld ?? []).flatMap((w) => { const d = chosen.get(w.index); const row = d ? withheldToRow(w, d) : null; return row ? [row] : []; });
      if (extra.length) {
        const db = getServiceDb();
        final = [...final, ...(await flagStatementOverlaps(db, scope, await previewStatement(db, scope, await categorizeRows(db, scope, extra))))];
      }
      const included = (p: PreviewRow) => !skipped.has(p.row.line);
      const done = await applyStatement(getServiceDb(), scope, final, included, Math.max(0, parseErrors - extra.length));
      const needsCategory = final.filter((p) => p.status === 'new' && included(p) && p.row.needsReview).length;
      if (remember && session && edited.size) {
        // Only what the person chose, and only because they left the box ticked.
        for (const p of final) {
          const category = edited.get(p.row.line);
          if (category && included(p)) await rememberCategory(getServiceDb(), session.user.id, displayName(p.row.narration), category).catch(() => undefined);
        }
      }
      setSummary({ ...done, needsCategory });
      setPreview(null);
      onImported();
    } catch { setError('The import stopped. Lines already added are kept, and importing again will not repeat them.'); } finally { setBusy(false); }
  };

  const toggle = (line: number) => setSkipped((prev) => { const next = new Set(prev); if (!next.delete(line)) next.add(line); return next; });
  const count = (status: PreviewStatus) => preview?.filter((p) => p.status === status).length ?? 0;
  const importable = preview?.filter((p) => (p.status === 'new' || p.status === 'possible') && !skipped.has(p.row.line)) ?? [];
  // Totals follow the ledger's own rules (transfers are neither income nor expense; refunds are money back, not income), in whole paise.
  const sumPaise = (test: (p: PreviewRow) => boolean) => (preview ?? []).filter(test).reduce((sum, p) => sum + Math.round(p.row.amount * 100), 0);
  const isKind = (p: PreviewRow, ...kinds: string[]) => kinds.includes(p.row.kind);
  const totalIn = sumPaise((p) => p.row.direction === 'income' && !isKind(p, 'transfer', 'refund', 'reversal'));
  const totalOut = sumPaise((p) => p.row.direction === 'expense' && !isKind(p, 'transfer'));
  const totalRefund = sumPaise((p) => p.row.direction === 'income' && isKind(p, 'refund', 'reversal'));
  const totalTransfer = sumPaise((p) => isKind(p, 'transfer'));
  const flaggedRows = (preview ?? []).filter((p) => p.row.reviewReasons?.length).length;
  const withheldCount = read?.withheld.length ?? 0;
  const undecided = (read?.withheld ?? []).filter((w) => !chosen.has(w.index)).length;
  const rec = read?.reconciliation ?? null;
  const blockedByIncomplete = !!read?.incomplete && !acceptIncomplete;
  const toCheck = preview?.filter((p) => p.status === 'new' && p.row.needsReview && !edited.has(p.row.line)).length ?? 0;
  const title = pdf ? 'Import PDF Statement' : 'Import CSV';

  const footer = preview ? <View>
    <Button title={importable.length ? `Import ${importable.length} transaction${importable.length === 1 ? '' : 's'}` : 'Confirm import'} onPress={() => (blockedByIncomplete ? setError('Some pages could not be read. Choose "Import only what was read" to continue, or cancel and try again.') : void confirm())} busy={busy} />
    <Text onPress={busy ? undefined : onClose} accessibilityRole="button" style={{ color: colors.muted, textAlign: 'center', paddingTop: 12 }}>Cancel and import nothing</Text>
  </View> : undefined;

  return <Sheet visible={visible} onClose={busy ? () => undefined : onClose} title={title} colors={colors} footer={footer}>
    {error ? <Text style={{ color: palette.expenseText, marginBottom: 8 }}>{error}</Text> : null}
    {summary ? <View>
      <Text style={{ color: colors.text, fontWeight: '700', marginBottom: 6 }}>Import finished</Text>
      {[['Transactions found', summary.found], ['Added', summary.added], ['Matched to existing', summary.matched], ['Possible duplicates', summary.possibleDuplicates], ['Need a category check', summary.needsCategory], ['Imported before', summary.alreadyImported], ['Lines not understood', summary.errors]].map(([k, v]) =>
        <Text key={String(k)} style={{ color: colors.muted, marginBottom: 2 }}>{k}: {v}</Text>)}
      <Text style={{ color: colors.muted, marginTop: 8 }}>Saved on this phone. They are sent to your account in the background, and show as synced only once the server confirms.</Text>
      {summary.needsCategory > 0 ? <Text style={{ color: colors.muted, marginTop: 6 }}>Transactions that need a category are in Review transactions on your Profile.</Text> : null}
    </View> : preview ? <View>
      {pdf ? <View style={{ marginBottom: 10 }}>
        <Text style={{ color: colors.text, fontWeight: '700' }} numberOfLines={1}>{fileName}</Text>
        <Text style={{ color: colors.muted, marginTop: 2 }}>{[meta?.bankName, meta?.periodStart ? `${dayLabel(meta.periodStart)} to ${dayLabel(meta.periodEnd)}` : null].filter(Boolean).join(' · ') || 'Statement period not found'}</Text>
        {read ? <Text style={{ color: read.incomplete ? palette.expenseText : colors.muted, marginTop: 2 }}>
          Pages read: {read.pagesProcessed} of {read.pageCount}{read.incomplete ? ` - INCOMPLETE${read.pageIssues.length ? ` (page ${read.pageIssues.map((i) => i.page).join(', ')} could not be read)` : ''}` : ''}
        </Text> : null}
        {read ? <Text style={{ color: colors.muted, marginTop: 2 }}>
          Records found {read.recordsDetected} - read confidently {preview.length - flaggedRows} - to review {flaggedRows} - not imported {withheldCount}
        </Text> : null}
        <Text style={{ color: colors.muted, marginTop: 2 }}>Money in {formatPaise(totalIn)} - Money out {formatPaise(totalOut)}{totalRefund ? ` - Refunds ${formatPaise(totalRefund)}` : ''}{totalTransfer ? ` - Own transfers ${formatPaise(totalTransfer)} (not counted)` : ''}</Text>
        {rec ? <Text style={{ color: rec.status === 'matched' ? colors.text : palette.expenseText, marginTop: 2 }}>
          {rec.status === 'matched' ? 'Checked against the statement: ' : rec.status === 'mismatch' ? 'DOES NOT MATCH the statement: ' : ''}
          {rec.stated.sentPaise !== null ? `it states sent ${formatPaise(rec.stated.sentPaise)}, received ${formatPaise(rec.stated.receivedPaise ?? 0)}. ` : ''}{rec.note}
          {rec.status === 'mismatch' && rec.sentDifferencePaise ? ` Sent differs by ${formatPaise(Math.abs(rec.sentDifferencePaise))}.` : ''}{rec.status === 'mismatch' && rec.receivedDifferencePaise ? ` Received differs by ${formatPaise(Math.abs(rec.receivedDifferencePaise))}.` : ''}
        </Text> : null}
        {read?.incomplete ? <View style={{ marginTop: 6 }}><Chip label={acceptIncomplete ? 'Importing only what was read' : 'Import only what was read'} active={acceptIncomplete} onPress={() => setAcceptIncomplete((v) => !v)} colors={colors} /></View> : null}
      </View> : null}
      {withheldCount ? <View style={{ marginBottom: 10, borderWidth: 1, borderColor: palette.expenseText, borderRadius: 10, padding: 10 }}>
        <Text style={{ color: palette.expenseText, fontWeight: '700' }}>{withheldCount} record{withheldCount === 1 ? '' : 's'} not imported: Velnora could not be sure</Text>
        {read?.withheld.map((w) => <View key={w.index} style={{ marginTop: 8 }}>
          <Text style={{ color: colors.text }} numberOfLines={2}>{[w.dateText, w.timeText, w.description || 'Unreadable description', w.amountText].filter(Boolean).join(' - ')}</Text>
          <Text style={{ color: colors.muted, fontSize: 12 }}>Page {w.page} - {w.reasons.join(', ')}</Text>
          <Text onPress={() => setShowEvidence(showEvidence === w.index ? null : w.index)} accessibilityRole="button" style={{ color: palette.accentText, fontSize: 12, paddingVertical: 3 }}>{showEvidence === w.index ? 'Hide original lines' : 'Show original lines'}</Text>
          {showEvidence === w.index ? w.original.map((line, i) => <Text key={i} style={{ color: colors.muted, fontSize: 12 }}>{line}</Text>) : null}
          {w.choosable ? <View style={{ flexDirection: 'row', gap: 6, paddingTop: 2 }}>
            {(['income', 'expense'] as const).map((d) => <Chip key={d} label={d === 'income' ? 'Money in' : 'Money out'} active={chosen.get(w.index) === d} colors={colors}
              onPress={() => setChosen((prev) => { const next = new Map(prev); if (next.get(w.index) === d) next.delete(w.index); else next.set(w.index, d); return next; })} />)}
          </View> : <Text style={{ color: colors.muted, fontSize: 12 }}>Needs a date and amount that can be read before it can be added.</Text>}
        </View>)}
        {undecided ? <Text style={{ color: colors.muted, marginTop: 8, fontSize: 12 }}>Records you do not choose are left out and are not counted anywhere.</Text> : null}
      </View> : null}
      <Text style={{ color: colors.muted, marginBottom: 8 }}>{preview.length} found · {count('new')} new · {count('matched')} already recorded · {count('possible')} possible duplicates · {count('already_imported')} imported before{toCheck ? ` · ${toCheck} to check` : ''}{parseErrors ? ` · ${parseErrors} lines not understood` : ''}. Tap a line to leave it out{pdf ? ', or its category to change it' : ''}.</Text>
      {pdf && session ? <View style={{ marginBottom: 8 }}><Chip label={remember ? 'Remember my category choices' : 'Do not remember my choices'} active={remember} onPress={() => setRemember((v) => !v)} colors={colors} /></View> : null}
      {preview.slice(0, 200).map((p) => {
        const toggleable = p.status === 'new' || p.status === 'possible';
        const off = toggleable && skipped.has(p.row.line);
        const category = edited.get(p.row.line) ?? p.row.category;
        const flagged = p.status === 'new' && p.row.needsReview && !edited.has(p.row.line);
        return <View key={p.row.line} style={{ borderBottomWidth: 1, borderBottomColor: colors.border, paddingVertical: 8, opacity: off ? 0.45 : 1 }}>
          <Text onPress={toggleable ? () => toggle(p.row.line) : undefined} style={{ color: colors.text }} numberOfLines={1}>{when(p.row.date)}{p.row.timeText ? ` ${p.row.timeText}` : ''} · {p.row.direction === 'income' ? '+' : '-'}{formatPaise(Math.round(p.row.amount * 100))} · {p.row.narration}</Text>
          <Text style={{ color: flagged ? palette.expenseText : colors.muted, fontSize: 12 }}>
            {off ? 'Left out' : STATUS_TEXT[p.status]}{p.matchLabel ? ` · ${p.matchLabel}` : ''}{p.status === 'new' && category ? ` · ${p.row.kind === 'transfer' ? 'Own transfer' : p.row.kind === 'refund' || p.row.kind === 'reversal' ? 'Refund' : p.row.direction === 'income' ? 'Income' : 'Expense'} · ${category}` : ''}{flagged ? ' · Check category' : ''}{pdf && p.row.referenceId ? ` · ref ...${p.row.referenceId.slice(-6)}` : ''}
          </Text>
          {p.row.reviewReasons?.length ? <Text style={{ color: palette.expenseText, fontSize: 12 }}>Review: {p.row.reviewReasons.join(', ')}</Text> : null}
          {pdf && p.row.original?.length ? <Text onPress={() => setShowEvidence(showEvidence === -p.row.line ? null : -p.row.line)} accessibilityRole="button" style={{ color: palette.accentText, fontSize: 12, paddingVertical: 3 }}>{showEvidence === -p.row.line ? 'Hide original lines' : 'Show original lines'}</Text> : null}
          {showEvidence === -p.row.line ? <View>{p.row.original?.map((line, i) => <Text key={i} style={{ color: colors.muted, fontSize: 12 }}>{line}</Text>)}<Text style={{ color: colors.muted, fontSize: 12 }}>Direction: {p.row.directionConfidence ?? 'n/a'} confidence - {(p.row.directionEvidence ?? []).join('; ')}</Text></View> : null}
          {pdf && p.status === 'new' && !off ? <Text onPress={() => setEditing(editing === p.row.line ? null : p.row.line)} accessibilityRole="button" style={{ color: palette.accentText, fontSize: 12, paddingVertical: 4 }}>{editing === p.row.line ? 'Close' : 'Change category'}</Text> : null}
          {editing === p.row.line ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, paddingTop: 4 }}>
            {categories.filter((c) => c.type === p.row.direction).map((c) => <Chip key={c.id} label={c.name} active={category === c.name} colors={colors} onPress={() => { setEdited((prev) => new Map(prev).set(p.row.line, c.name)); setEditing(null); }} />)}
          </View> : null}
        </View>;
      })}
      {preview.length > 200 ? <Text style={{ color: colors.muted, marginTop: 8 }}>Showing the first 200 of {preview.length} lines. All will be imported.</Text> : null}
    </View> : <View>
      {busy && stage ? <Text style={{ color: colors.text, marginBottom: 12 }}>{stage}</Text> : null}
      <Text style={{ color: colors.muted, marginBottom: 12 }}>
        {pdf
          ? 'Choose a bank statement PDF with selectable text. To read it, the PDF is sent securely to your Velnora server, which returns the text and does not keep the file or the text. You see every line before anything is added. Scanned (picture) statements and password-protected PDFs are not supported.'
          : 'Choose a CSV statement downloaded from your bank. It is read on this phone, and you see every line before anything is added.'}
      </Text>
      <Button title={pdf ? 'Agree and choose PDF' : 'Choose CSV file'} onPress={() => void pick()} busy={busy} />
    </View>}
  </Sheet>;
}
