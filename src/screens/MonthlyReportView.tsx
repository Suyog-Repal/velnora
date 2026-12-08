import { useCallback, useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, Text, View } from 'react-native';
import { palette, radius } from '../../theme';
import { Check } from '../../icons';
import { type } from '../../typography';
import { Button, Card, Chip, EmptyBlock, SectionLabel, formatPaise, readableOn, type Colors } from '../ui/common';
import { currentMonth } from '../services/budgetService';
import { MONTH_SHORT } from '../services/dateUtils';
import { getServiceDb } from '../services/transactionService';
import { buildMonthlyReport, listReportMonths, parseReportMonth, reportMonthKey, reportMonthLabel, type MonthlyReport } from '../services/monthlyReportService';
import { exportReportCsv, exportReportPdf, saveExportedFile, type ExportResult, type ExportedFile } from '../services/monthlyReportExport';
import { clearReportFiles, expoReportExportPort } from '../services/monthlyReportExportExpo';
import { pct } from './PieChart';

/**
 * Monthly statement: choose the period (recent months, or any month by year), see its totals and categories, choose PDF
 * or CSV and download. The transactions themselves are in the file, not repeated on screen. All local.
 */
export function MonthlyReportView({ scope, colors, refreshKey }: { scope: string | null; colors: Colors; refreshKey: number }) {
  const now = currentMonth();
  const [months, setMonths] = useState<string[]>([]);
  const [month, setMonth] = useState(now);
  const [report, setReport] = useState<MonthlyReport | null>(null);
  const [loadError, setLoadError] = useState('');
  // Checkboxes, as in a bank statement screen: PDF, CSV, both or neither (then Download is off).
  const [fileTypes, setFileTypes] = useState<{ pdf: boolean; csv: boolean }>({ pdf: true, csv: false });
  const toggleType = (k: 'pdf' | 'csv') => setFileTypes((t) => ({ ...t, [k]: !t[k] }));
  const chosenTypes = (['pdf', 'csv'] as const).filter((k) => fileTypes[k]);
  const [busy, setBusy] = useState<'pdf' | 'csv' | null>(null);
  const busyRef = useRef(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [lastFile, setLastFile] = useState<ExportedFile | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => { void clearReportFiles(); }, []);

  useEffect(() => {
    let live = true;
    listReportMonths(getServiceDb(), scope).then((m) => { if (live) setMonths(m); }).catch(() => { if (live) setMonths([]); });
    return () => { live = false; };
  }, [scope, refreshKey]);

  useEffect(() => {
    let live = true;
    setReport(null); setLoadError(''); setFeedback(null); setLastFile(null);
    buildMonthlyReport(getServiceDb(), scope, month).then((r) => { if (live) setReport(r); })
      .catch(() => { if (live) setLoadError('This report could not be built. Please try again.'); });
    return () => { live = false; };
  }, [scope, month, refreshKey]);

  // Selectable range: from the oldest month with data (or this month) to the newest month with data (or this month).
  const all = [...months, now].sort();
  const first = all[0]; const last = all[all.length - 1];
  const firstYear = parseReportMonth(first).year; const lastYear = parseReportMonth(last).year;
  const years: number[] = []; for (let y = lastYear; y >= firstYear; y -= 1) years.push(y);
  const { year: selYear, monthNumber: selMonth } = parseReportMonth(month);
  const monthsOfYear: number[] = [];
  for (let m = 1; m <= 12; m += 1) { const key = reportMonthKey(selYear, m); if (key >= first && key <= last) monthsOfYear.push(m); }

  const pickYear = (y: number) => {
    // Keep the same month number when possible, otherwise the nearest selectable month of that year.
    const candidates: number[] = []; for (let m = 1; m <= 12; m += 1) { const key = reportMonthKey(y, m); if (key >= first && key <= last) candidates.push(m); }
    const m = candidates.includes(selMonth) ? selMonth : candidates.reduce((a, b) => (Math.abs(b - selMonth) < Math.abs(a - selMonth) ? b : a), candidates[0]);
    setMonth(reportMonthKey(y, m));
  };

  const run = async (kind: 'pdf' | 'csv'): Promise<boolean> => {
    if (!report || busyRef.current) return false; // one export at a time: repeated taps do nothing
    busyRef.current = true; setBusy(kind); setFeedback(null); setLastFile(null);
    let result: ExportResult;
    try { result = await (kind === 'pdf' ? exportReportPdf : exportReportCsv)(expoReportExportPort, report); }
    catch { result = { ok: false, error: 'The export failed. Please try again.' }; }
    busyRef.current = false; setBusy(null);
    setLastFile(result.file ?? null);
    if (result.ok) setFeedback({ kind: 'ok', text: `${result.fileName} is ready. Choose where to save or send it.` });
    else if (!result.cancelled) setFeedback({ kind: 'error', text: result.code ? `${result.error} (${result.code})` : result.error });
    return result.ok;
  };
  /** Both ticked: the PDF first, then the CSV once the first share sheet is closed. Stops if one fails or is cancelled. */
  const runChosen = async () => { for (const k of chosenTypes) if (!(await run(k))) break; };
  const saveCopy = async () => {
    if (!lastFile || saving) return;
    setSaving(true);
    const r = await saveExportedFile(expoReportExportPort, lastFile);
    setSaving(false);
    if (!r.cancelled) setFeedback({ kind: r.ok ? 'ok' : 'error', text: r.message });
  };

  const money = (p: number) => formatPaise(p);
  const hasMonthData = months.includes(month);

  // "Recent": this month back to six months, never before the first month with data.
  const recent: string[] = [];
  for (let k = last; recent.length < 6 && k >= first; k = shiftReportMonth(k, -1)) recent.push(k);
  const recentName = (key: string) => (key === now ? 'This month' : key === shiftReportMonth(now, -1) ? 'Last month' : reportMonthLabel(key));
  const [periodMode, setPeriodMode] = useState<'recent' | 'year'>(() => 'recent');
  const showYear = periodMode === 'year' || !recent.includes(month);

  return <View>
    {/* ------------------------------------------------------------------ Statement period */}
    <Text style={{ ...type.cardTitle, color: colors.text, marginBottom: 10 }} accessibilityRole="header">Statement period</Text>
    <View accessibilityRole="tablist" style={{ flexDirection: 'row', backgroundColor: colors.card, borderRadius: radius.lg, padding: 4, borderWidth: 1, borderColor: colors.border }}>
      {([['recent', 'Recent'], ['year', 'By year']] as const).map(([id, label]) => {
        const on = (id === 'year') === showYear;
        return <Pressable key={id} onPress={() => setPeriodMode(id)} accessibilityRole="tab" accessibilityState={{ selected: on }}
          style={{ flex: 1, minHeight: 40, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', backgroundColor: on ? colors.canvas : 'transparent', borderWidth: on ? 1 : 0, borderColor: colors.border }}>
          <Text style={{ ...type.chip, color: on ? colors.text : colors.muted }}>{label}</Text>
        </Pressable>;
      })}
    </View>

    {!showYear ? <View style={{ marginTop: 6 }}>
      {recent.map((key, i) => <RadioRow key={key} title={recentName(key)} subtitle={key === now || key === shiftReportMonth(now, -1) ? `${reportMonthLabel(key)}${months.includes(key) ? '' : ' · no transactions'}` : months.includes(key) ? undefined : 'No transactions'}
        selected={key === month} onPress={() => setMonth(key)} last={i === recent.length - 1} colors={colors} />)}
    </View> : <View style={{ marginTop: 14 }}>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        {years.map((y) => <Chip key={y} label={String(y)} active={y === selYear} onPress={() => pickYear(y)} colors={colors} />)}
      </ScrollView>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', marginTop: 10, marginHorizontal: -4 }}>
        {MONTH_SHORT.map((name, idx) => {
          const m = idx + 1; const key = reportMonthKey(selYear, m);
          const enabled = monthsOfYear.includes(m); const on = m === selMonth; const data = months.includes(key);
          return <View key={name} style={{ width: '25%', padding: 4 }}>
            <Pressable onPress={() => setMonth(key)} disabled={!enabled} accessibilityRole="button" accessibilityState={{ selected: on, disabled: !enabled }}
              accessibilityLabel={`${reportMonthLabel(key)}${data ? ', has transactions' : ''}`}
              style={({ pressed }) => ({ minHeight: 52, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', borderWidth: 1,
                borderColor: on ? palette.emerald : colors.border, backgroundColor: on ? palette.emerald : colors.card, opacity: !enabled ? 0.35 : pressed ? 0.8 : 1 })}>
              <Text style={{ ...type.chip, color: on ? readableOn(palette.emerald) : colors.text }}>{name}</Text>
              <View style={{ width: 5, height: 5, borderRadius: 3, marginTop: 4, backgroundColor: data ? (on ? readableOn(palette.emerald) : palette.emerald) : 'transparent' }} />
            </Pressable>
          </View>;
        })}
      </View>
      <Text style={{ ...type.caption, color: colors.muted, marginTop: 4 }}>A dot marks months with transactions.</Text>
    </View>}

    <View style={{ height: 1, backgroundColor: colors.border, marginVertical: 18 }} />

    {loadError ? <Text style={{ color: palette.expenseText, marginBottom: 12 }} accessibilityLiveRegion="polite">{loadError}</Text> : null}
    {!report && !loadError ? <Text style={{ ...type.body, color: colors.muted, marginVertical: 24, textAlign: 'center' }} accessibilityLiveRegion="polite">Preparing report…</Text> : null}

    {report ? <View>
      {/* ------------------------------------------------------------------ What the statement will contain */}
      {report.transactions.length === 0
        ? <EmptyBlock title={hasMonthData ? 'Nothing to report' : `No transactions in ${report.meta.monthLabel}`} colors={colors}
          text={hasMonthData ? 'This month only has own transfers or possible duplicates, which are not counted.' : 'There are no transactions dated in this month, so there is nothing to download.'} />
        : <View>
          <Card colors={colors} style={{ padding: 16 }}>
            <Text style={{ ...type.captionStrong, color: colors.muted }}>{report.meta.monthLabel}</Text>
            <Text style={{ ...type.amountLg, color: report.summary.netPaise < 0 ? palette.expenseText : colors.text, marginTop: 2 }}>{report.summary.netPaise > 0 ? '+' : ''}{money(report.summary.netPaise)}</Text>
            <Text style={{ ...type.caption, color: colors.muted }}>Net cash flow · {report.meta.transactionCount} transactions{report.summary.refundPaise ? ` · includes ${money(report.summary.refundPaise)} refunds` : ''}</Text>
            <View style={{ flexDirection: 'row', marginTop: 14, paddingTop: 12, borderTopWidth: 1, borderTopColor: colors.border }}>
              <View style={{ flex: 1 }}>
                <Text style={{ ...type.caption, color: colors.muted }}>Income · {report.summary.incomeCount}</Text>
                <Text style={{ ...type.amountMd, color: palette.accentText }} numberOfLines={1} adjustsFontSizeToFit>{money(report.summary.incomePaise)}</Text>
              </View>
              <View style={{ flex: 1, alignItems: 'flex-end' }}>
                <Text style={{ ...type.caption, color: colors.muted }}>Expenses · {report.summary.expenseCount}</Text>
                <Text style={{ ...type.amountMd, color: palette.expenseText }} numberOfLines={1} adjustsFontSizeToFit>{money(report.summary.expensePaise)}</Text>
              </View>
            </View>
          </Card>
          {report.notes.map((n) => <Text key={n} style={{ ...type.caption, color: colors.muted, marginTop: 6 }}>{n}</Text>)}

          {report.expenseCategories.length ? <>
            <SectionLabel colors={colors} style={{ marginTop: 16 }}>Where it went</SectionLabel>
            <Card colors={colors} style={{ paddingVertical: 8 }}>{report.expenseCategories.map((c) => <View key={c.category} style={{ flexDirection: 'row', alignItems: 'center', minHeight: 36, paddingVertical: 4 }}>
              <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: c.color, marginRight: 10 }} />
              <Text style={{ ...type.body, flex: 1, color: colors.text }} numberOfLines={1}>{c.category}</Text>
              <Text style={{ ...type.caption, color: colors.muted, marginRight: 10, fontVariant: ['tabular-nums'] }}>{pct(c.percentTenths)}</Text>
              <Text style={{ ...type.amountSm, color: colors.text }}>{money(c.totalPaise)}</Text>
            </View>)}</Card>
          </> : null}

          <View style={{ height: 1, backgroundColor: colors.border, marginVertical: 18 }} />

          {/* ------------------------------------------------------------------ File type */}
          <Text style={{ ...type.cardTitle, color: colors.text, marginBottom: 4 }} accessibilityRole="header">File type</Text>
          <RadioRow title="PDF" subtitle="Suitable for viewing on mobile and sharing" selected={fileTypes.pdf} onPress={() => toggleType('pdf')} square colors={colors} />
          <RadioRow title="CSV" subtitle="Suitable for analysis in spreadsheets" selected={fileTypes.csv} onPress={() => toggleType('csv')} square last colors={colors} />
          <Text style={{ ...type.caption, color: colors.muted, marginTop: 4 }}>{chosenTypes.length ? `Includes all ${report.transactions.length} transactions of ${report.meta.monthLabel}.` : 'Choose PDF, CSV or both to download.'}</Text>

          <View style={{ marginTop: 16 }}>
            <Button title="Download statement" onPress={() => void runChosen()} busy={busy !== null} disabled={busy !== null || chosenTypes.length === 0} />
          </View>
        </View>}
      {feedback ? <Text style={{ color: feedback.kind === 'error' ? palette.expenseText : palette.accentText, marginTop: 10 }} accessibilityLiveRegion="polite">{feedback.text}</Text> : null}
      {lastFile && expoReportExportPort.saveToDevice ? <Button title={saving ? 'Saving…' : `Save ${lastFile.fileName.endsWith('.pdf') ? 'PDF' : 'CSV'} to device`} kind="ghost" onPress={() => void saveCopy()} busy={saving} disabled={saving} /> : null}
    </View> : null}
  </View>;
}

/** One choice in a list: title and a line under it, with a round (or square) check on the right, like a statement picker. */
function RadioRow({ title, subtitle, selected, onPress, last, square, colors }: { title: string; subtitle?: string; selected: boolean; onPress: () => void; last?: boolean; square?: boolean; colors: Colors }) {
  const shape = square ? 6 : 12;
  return <Pressable onPress={onPress} accessibilityRole={square ? 'checkbox' : 'radio'} accessibilityState={square ? { checked: selected } : { selected }} accessibilityLabel={`${title}${subtitle ? `, ${subtitle}` : ''}`}
    style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', minHeight: 60, paddingVertical: 10, borderBottomWidth: last ? 0 : 1, borderBottomColor: colors.border, opacity: pressed ? 0.7 : 1 })}>
    <View style={{ flex: 1, paddingRight: 12 }}>
      <Text style={{ ...type.body, color: colors.text, fontWeight: '600' }}>{title}</Text>
      {subtitle ? <Text style={{ ...type.caption, color: colors.muted, marginTop: 2 }}>{subtitle}</Text> : null}
    </View>
    <View style={{ width: 24, height: 24, borderRadius: shape, borderWidth: selected ? 0 : 2, borderColor: colors.muted, backgroundColor: selected ? palette.emerald : 'transparent', alignItems: 'center', justifyContent: 'center' }}>
      {selected ? <Check size={15} color={readableOn(palette.emerald)} strokeWidth={3} /> : null}
    </View>
  </Pressable>;
}

/** 'YYYY-MM' moved by n months. */
function shiftReportMonth(key: string, n: number): string {
  const { year, monthNumber } = parseReportMonth(key);
  const d = new Date(year, monthNumber - 1 + n, 1);
  return reportMonthKey(d.getFullYear(), d.getMonth() + 1);
}

