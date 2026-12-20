import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { applyScheme, contrastRatio, palette } from '../../../tokens.ts';
import { rowMetaTagStyle } from '../../ui/rowMetaTagStyle.ts';
import { reservedCategories } from '../../ui/transactionPresentation.ts';
import { sourceTag } from '../../components/transactionRowModel.ts';

// The app has no React Native render-test runner; keep the shared row's sizing and
// wiring under test without adding a dependency or changing the row's data.
const row = readFileSync(new URL('../../components/TransactionRow.tsx', import.meta.url), 'utf8');
const chip = readFileSync(new URL('../../ui/display.tsx', import.meta.url), 'utf8');
assert.equal(rowMetaTagStyle.minHeight, 20);
assert.equal(rowMetaTagStyle.paddingHorizontal, 8);
assert.equal(rowMetaTagStyle.borderRadius, 6);
assert.equal(rowMetaTagStyle.fontSize, 11);
assert.equal(rowMetaTagStyle.fontWeight, '500');
assert.equal(rowMetaTagStyle.itemGap, 6);
assert.equal(rowMetaTagStyle.rowGap, 4);
assert.match(chip, /minHeight: row \? rowMetaTagStyle\.minHeight/);
assert.equal((row.match(/<StatusChip size="row"/g) ?? []).length, 2);
assert.doesNotMatch(row, /SourceChip|marginLeft: 6/);
assert.match(row, /flexWrap: 'wrap', columnGap: rowMetaTagStyle\.itemGap, rowGap: rowMetaTagStyle\.rowGap/);
assert.match(row, /fontSize: 15, lineHeight: 20, fontWeight: '500', fontVariant: \['tabular-nums'\]/);

// The existing model supplies one source tag per row. Reserved rows add one
// classification tag before it; the text and order are not changed.
assert.equal(reservedCategories.investment.chip, 'Investment');
assert.equal(reservedCategories.card_bill.chip, 'Card bill');
for (const [input, expected] of [
  [{ source: 'manual' }, 'Manual'],
  [{ source: 'sms' }, 'SMS'],
  [{ source: 'manual', detected_via: ['csv_import'] }, 'Statement'],
  [{ source: 'manual', detected_via: ['payment_notification'], payment_app: 'PhonePe' }, 'PhonePe'],
] as const) assert.equal(sourceTag(input).label, expected);

for (const dark of [false, true]) {
  applyScheme(dark);
  const colors = {
    neutral: [dark ? palette.darkMuted : palette.muted, palette.neutralBg],
    investment: [palette.investmentText, palette.infoBg],
    sms: [palette.report, palette.emeraldSoft],
    cardBill: [dark ? palette.darkMuted : palette.muted, palette.neutralBg],
  } as const;
  for (const [name, [text, background]] of Object.entries(colors))
    assert.ok(contrastRatio(text, background) >= 4.5, `${dark ? 'dark' : 'light'} ${name} contrast`);
}
applyScheme(false);
console.log('transaction row meta tag tests passed');
