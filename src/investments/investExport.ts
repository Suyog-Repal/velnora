/**
 * Investment exports (CSV and PDF), for the date range on screen. They reuse the monthly report's platform port
 * (cache folder, print, share sheet, save to device), so files stay on the device until the person shares them.
 *
 * What the files say, and don't: contributions, redemptions, dividends, fees and adjustments are separate rows/columns;
 * the realized result is shown only when every redemption has a stated cost; current value and returns are always
 * "not available" (Velnora has no valuation data). Planned dates are never listed as payments.
 */
import { csvCell, paiseToPlain } from '../services/monthlyReportService.ts';
import { PDF_PAGE, escapeHtml } from '../services/monthlyReportHtml.ts';
import { safeErrorCode, type ExportResult, type ReportExportPort } from '../services/monthlyReportExport.ts';
import { formatDisplayDate, localHm, type Ymd } from '../services/dateUtils.ts';
import { formatMoney, type RuleMoney } from './checkRules.ts';
import { analyzePeriod, monthlySeries, type InvestData, type Period } from './analytics.ts';
import { TXN_KIND_LABELS, TXN_SOURCE_LABELS, TXN_STATUS_LABELS, type InvestmentTransaction } from './txnService.ts';
import { platformLabel, typeLabel, type InvestmentPlan } from './types.ts';

export interface ExportContext {
  data: InvestData;
  period: Period;
  today: Ymd;
  currencyCode: string;
  money: RuleMoney;
  /** Account id -> its label, for the "Account" column. */
  accounts: Map<string, string>;
  generatedAt: Date;
}

const inPeriod = (t: InvestmentTransaction, p: Period) => t.occurred_date >= p.from && t.occurred_date <= p.to;
/** Oldest first, as a statement reads. */
export function rowsFor(ctx: ExportContext): InvestmentTransaction[] {
  return ctx.data.txns.filter((t) => inPeriod(t, ctx.period)).sort((a, b) => (a.occurred_at < b.occurred_at ? -1 : a.occurred_at > b.occurred_at ? 1 : a.created_at < b.created_at ? -1 : 1));
}

export function investFileName(kind: 'pdf' | 'csv', p: Period): string {
  return `Velnora_Investments_${p.from}_to_${p.to}.${kind}`;
}

// ───────────────────────── CSV ─────────────────────────

export function csvColumns(code: string): string[] {
  return ['Date', 'Time', 'Plan', 'Investment type', 'Platform', 'Transaction type', 'Status', `Contribution (${code})`, `Redemption (${code})`,
    `Other amount (${code})`, `Cost of redeemed units (${code})`, 'Plan date', 'Account', 'Source', 'Linked bank payment', 'Reference', 'Notes'];
}

/**
 * One row per recorded entry in the range. Contributions and redemptions have their own columns; dividends, fees,
 * realized results and adjustments go in "Other amount" (an adjustment keeps its sign). UTF-8 with BOM and CRLF, like
 * the monthly report CSV. No valuation or return column: there is no such data.
 */
export function buildInvestCsv(ctx: ExportContext): string {
  const plans = new Map(ctx.data.plans.map((p) => [p.id, p]));
  const lines = [csvColumns(ctx.currencyCode).map(csvCell).join(',')];
  for (const t of rowsFor(ctx)) {
    const plan = plans.get(t.plan_id);
    const amount = paiseToPlain(t.amount_paise);
    lines.push([
      t.occurred_date, localHm(new Date(t.occurred_at)), csvCell(plan?.name ?? 'Deleted plan'), csvCell(plan ? typeLabel(plan.investment_type) : ''),
      csvCell(platformLabel({ platform: t.platform as InvestmentPlan['platform'], platform_name: t.platform_name })), TXN_KIND_LABELS[t.kind], TXN_STATUS_LABELS[t.status],
      t.kind === 'contribution' ? amount : '', t.kind === 'redemption' ? amount : '', t.kind !== 'contribution' && t.kind !== 'redemption' ? amount : '',
      t.cost_basis_paise === null ? '' : paiseToPlain(t.cost_basis_paise), t.scheduled_date ?? '', csvCell(t.account_id ? ctx.accounts.get(t.account_id) ?? '' : ''),
      TXN_SOURCE_LABELS[t.source], t.transaction_id ? 'Yes' : 'No', csvCell(t.external_ref ?? ''), csvCell(t.notes ?? ''),
    ].join(','));
  }
  return `﻿${lines.join('\r\n')}\r\n`;
}

// ───────────────────────── PDF (HTML) ─────────────────────────

export function renderInvestHtml(ctx: ExportContext): string {
  const m = (paise: number) => escapeHtml(formatMoney(paise, ctx.money));
  const a = analyzePeriod(ctx.data, ctx.period, ctx.today);
  const t = a.totals;
  const months = monthlySeries(ctx.data.txns, ctx.period).filter((b) => b.contributedPaise || b.redeemedPaise);
  const plans = new Map(ctx.data.plans.map((p) => [p.id, p]));
  const card = (label: string, value: string, sub = '') => `<div class="card"><div class="cl">${escapeHtml(label)}</div><div class="cv">${value}</div><div class="cs">${escapeHtml(sub)}</div></div>`;
  const realized = t.redemptionCount === 0 ? card('Realized gain / loss', '—', 'No redemptions in this range')
    : t.realizedPaise === null ? card('Realized gain / loss', 'Unknown', `${t.redemptionsWithoutCost} redemption(s) without a stated cost`)
    : card(`Realized ${t.realizedPaise >= 0 ? 'gain' : 'loss'}`, m(Math.abs(t.realizedPaise)), 'From the costs you entered');
  const table = (head: string[], rows: string[][], right: number[]) => `<table><thead><tr>${head.map((h, i) => `<th${right.includes(i) ? ' class="r"' : ''}>${escapeHtml(h)}</th>`).join('')}</tr></thead><tbody>${
    rows.length ? rows.map((r) => `<tr>${r.map((c, i) => `<td${right.includes(i) ? ' class="r"' : ''}>${c}</td>`).join('')}</tr>`).join('') : `<tr><td colspan="${head.length}" class="muted">Nothing recorded.</td></tr>`
  }</tbody></table>`;

  return `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
  @page { margin: 28pt 30pt; }
  body { font-family: -apple-system, Roboto, 'Segoe UI', sans-serif; color: #0F172A; font-size: 9pt; }
  h1 { font-size: 17pt; margin: 0; color: #0B1B3F; } .sub { color: #64748B; margin: 2pt 0 12pt; }
  h2 { font-size: 11pt; margin: 16pt 0 6pt; color: #0B1B3F; }
  .cards { display: flex; flex-wrap: wrap; gap: 6pt; } .card { flex: 1 1 30%; border: 1px solid #E2E8F0; border-radius: 6pt; padding: 7pt; }
  .cl { color: #64748B; font-size: 7.5pt; text-transform: uppercase; letter-spacing: .4pt; } .cv { font-size: 13pt; font-weight: 700; margin-top: 2pt; } .cs { color: #64748B; font-size: 7.5pt; margin-top: 2pt; }
  table { width: 100%; border-collapse: collapse; } th { text-align: left; color: #64748B; font-weight: 600; border-bottom: 1px solid #CBD5E1; padding: 4pt 3pt; font-size: 8pt; }
  td { border-bottom: 1px solid #EEF2F7; padding: 4pt 3pt; vertical-align: top; } tr { page-break-inside: avoid; } .r { text-align: right; white-space: nowrap; } .muted { color: #64748B; }
  .note { color: #475569; font-size: 8pt; margin-top: 10pt; line-height: 1.4; }
  </style></head><body>
  <h1>Investments</h1>
  <div class="sub">${escapeHtml(formatDisplayDate(ctx.period.from))} – ${escapeHtml(formatDisplayDate(ctx.period.to))} · Generated ${escapeHtml(ctx.generatedAt.toLocaleString('en-IN'))} · Amounts in ${escapeHtml(ctx.currencyCode)}</div>
  <div class="cards">
    ${card('Contributed', m(t.contributedPaise), `${t.contributionCount} contribution(s)`)}
    ${card('Redeemed', m(t.redeemedPaise), `${t.redemptionCount} redemption(s)`)}
    ${realized}
    ${card('Pending', m(t.pendingPaise), `${t.pendingCount} not yet confirmed`)}
    ${card('Plan dates not recorded', String(a.notRecordedCount), 'Past dates with no contribution recorded')}
    ${card('Current value', 'Not available', 'Velnora has no valuation data')}
  </div>
  ${t.dividendPaise || t.feePaise ? `<div class="note">Dividends / interest ${m(t.dividendPaise)} · Fees ${m(t.feePaise)}</div>` : ''}
  <h2>By month</h2>
  ${table(['Month', 'Contributed', 'Contributions', 'Redeemed'], months.map((b) => [escapeHtml(b.label), m(b.contributedPaise), String(b.contributions), m(b.redeemedPaise)]), [1, 2, 3])}
  <h2>By investment</h2>
  ${table(['Plan', 'Platform', 'Contributed', 'Redeemed', 'Dates not recorded'], a.perPlan.map((r) => [escapeHtml(r.name), escapeHtml(r.platform), m(r.contributedPaise), m(r.redeemedPaise), String(r.notRecorded)]), [2, 3, 4])}
  <h2>Transactions</h2>
  ${table(['Date', 'Plan', 'Type', 'Status', 'Amount', 'Source'], rowsFor(ctx).map((x) => [
    escapeHtml(formatDisplayDate(x.occurred_date)), escapeHtml(plans.get(x.plan_id)?.name ?? 'Deleted plan'), escapeHtml(TXN_KIND_LABELS[x.kind]),
    escapeHtml(TXN_STATUS_LABELS[x.status]), m(x.amount_paise), escapeHtml(x.transaction_id ? 'Bank payment' : TXN_SOURCE_LABELS[x.source]),
  ]), [4])}
  <div class="note">Contributions and redemptions move money between your bank and your investments: they are not spending or income.
  Failed and cancelled entries are listed but not counted; pending entries are shown apart. Current value and returns are not shown because
  Velnora does not connect to your platform. Reminders are not payments: a plan date counts only when you record its contribution.</div>
  </body></html>`;
}

// ───────────────────────── run ─────────────────────────

/** Creates the file and opens the share sheet. Same outcomes as the monthly report export. Never throws. */
export async function exportInvestments(port: ReportExportPort, ctx: ExportContext, kind: 'pdf' | 'csv'): Promise<ExportResult> {
  const fileName = investFileName(kind, ctx.period);
  const mimeType = kind === 'pdf' ? 'application/pdf' : 'text/csv';
  let step = 'create';
  let file: { uri: string; fileName: string; mimeType: string } | undefined;
  try {
    const dir = await port.prepareDir();
    const target = `${dir}${fileName}`;
    if (kind === 'pdf') await port.moveFile(await port.printHtmlToPdf(renderInvestHtml(ctx), PDF_PAGE), target);
    else await port.writeUtf8(target, buildInvestCsv(ctx));
    file = { uri: target, fileName, mimeType };
    step = 'share';
    if (!(await port.canShare())) return { ok: false, error: 'Sharing is not available on this device. You can save the file to your device instead.', file };
    await port.share(target, { mimeType, uti: kind === 'pdf' ? 'com.adobe.pdf' : 'public.comma-separated-values-text', dialogTitle: 'Velnora investments' });
    return { ok: true, fileName, file };
  } catch (e) {
    const code = safeErrorCode(e);
    if (step === 'share' && /cancel|dismiss|abort/i.test(e instanceof Error ? e.message : String(e))) return { ok: false, cancelled: true, error: 'Sharing was cancelled.', file };
    console.warn(`[Velnora export] investments ${kind} ${step} failed`, code ?? 'no-code');
    if (step === 'share') return { ok: false, error: 'The file was created but the share sheet could not open. You can save it to your device instead.', file, code };
    return { ok: false, code, error: kind === 'pdf' ? 'The PDF could not be created. Check free storage and try again.' : 'The CSV could not be saved. Check free storage and try again.' };
  }
}
