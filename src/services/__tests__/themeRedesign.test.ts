/**
 * Application-wide theme redesign + Home Quick Access:
 *  - the dark and light roles are the specified charcoal / neutral tokens (no navy left),
 *  - text roles stay readable (WCAG >= 4.5:1 for body text, >= 3:1 for large/secondary UI),
 *  - the brand emerald changes per scheme for the default accent, and text on every filled accent stays readable,
 *  - theme preference parsing: only system / light / dark are honoured, dark is the default for new installs only,
 *  - Quick Access configuration is normalised, reorderable, hideable and round-trips through storage,
 *  - Today card copy is pluralised correctly.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import './welcomeScreen.test.ts';
import './transactionsFilters.test.ts';
import { DEFAULT_THEME_MODE, applyScheme, contrastRatio, palette, parseThemeMode, semantic, themeColors } from '../../../tokens.ts';
import {
  DEFAULT_QUICK_ACCESS, QUICK_ACCESS_LABELS, move, normalizeQuickAccess, reviewCta, serializeQuickAccess, setVisible, todaySummaryLine, visibleShortcuts,
} from '../quickAccess.ts';

const NAVY = ['#10243E', '#081827', '#29405A', '#162F4B', '#0B1726'];

// 1. Main design roles and the single accent.
assert.equal(themeColors(true).canvas, '#0F0E14');
assert.equal(themeColors(false).canvas, '#F7F6FB');

// 2. No navy anywhere in the scheme roles or the semantic roles.
for (const dark of [true, false]) {
  applyScheme(dark);
  const values = [...Object.values(themeColors(dark)), ...Object.values(semantic(dark)).filter((v): v is string => typeof v === 'string')];
  for (const v of values) assert.ok(!NAVY.includes(v.toUpperCase()), `${dark ? 'dark' : 'light'} theme still uses navy ${v}`);
  for (const v of [palette.navy, palette.navyDeep, palette.darkCanvas, palette.darkCard]) assert.ok(!NAVY.includes(v.toUpperCase()), `palette navy ${v}`);
}
console.log('ok: no navy colours remain');

// 3. Readability.
for (const dark of [true, false]) {
  applyScheme(dark);
  const c = themeColors(dark);
  for (const bg of [c.canvas, c.card, c.canvas2, c.elevated, c.input]) {
    assert.ok(contrastRatio(c.text, bg) >= 7, `${dark} text on ${bg}`);
    assert.ok(contrastRatio(c.muted, bg) >= 4.5, `${dark} secondary text ${c.muted} on ${bg}: ${contrastRatio(c.muted, bg).toFixed(2)}`);
    assert.ok(contrastRatio(palette.accentText, bg) >= 4.5, `${dark} accent text on ${bg}`);
    assert.ok(contrastRatio(palette.expenseText, bg) >= 4.5, `${dark} expense text on ${bg}: ${contrastRatio(palette.expenseText, bg).toFixed(2)}`);
  }
  assert.ok(contrastRatio(c.faint, c.card) >= 3, `${dark} faint (large/secondary) text`);
  for (const accent of [palette.info, palette.report, palette.amber]) assert.ok(contrastRatio(accent, c.card) >= 3, `${dark} supporting accent ${accent}`);
}
console.log('ok: text roles readable in both themes');

// 4. Purple filled buttons use one contrast-safe accent in both modes.
for (const dark of [false, true]) {
  applyScheme(dark);
  assert.equal(palette.emerald, palette.purpleFill);
  assert.ok(contrastRatio(palette.onNavy, palette.purpleFill) >= 4.5);
  for (const [foreground, background] of [
    [palette.report, palette.emeraldSoft], [palette.incomeText, palette.successBg],
    [palette.amber, palette.warningBg], [palette.expenseText, palette.dangerBg], [palette.investmentText, palette.infoBg],
  ]) assert.ok(contrastRatio(foreground, background) >= 4.5, foreground + ' on ' + background);
}

const themeSource = readFileSync(new URL('../../../theme.ts', import.meta.url), 'utf8');
const appSource = readFileSync(new URL('../../../App.tsx', import.meta.url), 'utf8');
assert.match(themeSource, /retiredAccentKey = 'velnora\.accent\.v1'/);
assert.match(themeSource, /AsyncStorage\.removeItem\(retiredAccentKey\)/);
assert.doesNotMatch(themeSource, /(?:getItem|setItem)\(retiredAccentKey\)/);
assert.doesNotMatch(themeSource + appSource, /\b(?:useAccent|applyAccent|setAccent)\b/);

// 5. Theme preference: semantic values only; dark only as the default for new installs.
{
  assert.equal(DEFAULT_THEME_MODE, 'dark');
  assert.equal(parseThemeMode('system'), 'system');
  assert.equal(parseThemeMode('light'), 'light');
  assert.equal(parseThemeMode('dark'), 'dark');
  for (const bad of [null, undefined, '', 'Dark', 'auto', 'night', '{"mode":"dark"}']) assert.equal(parseThemeMode(bad as string | null), null);
  // An existing preference wins over the default (what useThemeMode does with the stored value).
  const resolve = (stored: string | null) => parseThemeMode(stored) ?? DEFAULT_THEME_MODE;
  assert.equal(resolve('light'), 'light', 'existing light users are not switched to dark');
  assert.equal(resolve('system'), 'system');
  assert.equal(resolve(null), 'dark', 'new install');
  console.log('ok: theme preference parsing and defaults');
}

// 6. Quick Access configuration.
{
  assert.deepEqual(visibleShortcuts(DEFAULT_QUICK_ACCESS), ['add', 'split', 'expected', 'report', 'investments']);
  assert.deepEqual(Object.values(QUICK_ACCESS_LABELS), ['Add Transaction', 'Split', 'Expected Payment', 'Monthly Report', 'Investments']);
  for (const bad of [null, undefined, 42, 'not json', '{}', '[1,2]', JSON.stringify({ id: 'add' })]) {
    assert.deepEqual(normalizeQuickAccess(bad), DEFAULT_QUICK_ACCESS.map((i) => ({ ...i })), `invalid ${String(bad)} -> default`);
  }
  // stored order kept, duplicates and unknown ids dropped, missing ids appended visible
  const stored = JSON.stringify([{ id: 'report', visible: false }, { id: 'bogus' }, { id: 'add' }, { id: 'report', visible: true }]);
  const n = normalizeQuickAccess(stored);
  assert.deepEqual(n, [{ id: 'report', visible: false }, { id: 'add', visible: true }, { id: 'split', visible: true }, { id: 'expected', visible: true }, { id: 'investments', visible: true }]);
  // move and hide; out-of-range moves are no-ops; inputs are never mutated
  const moved = move(DEFAULT_QUICK_ACCESS, 'report', -1);
  assert.deepEqual(moved.map((i) => i.id), ['add', 'split', 'report', 'expected', 'investments']);
  assert.deepEqual(move(DEFAULT_QUICK_ACCESS, 'add', -1).map((i) => i.id), ['add', 'split', 'expected', 'report', 'investments']);
  assert.deepEqual(move(DEFAULT_QUICK_ACCESS, 'investments', 1).map((i) => i.id), ['add', 'split', 'expected', 'report', 'investments']);
  const hidden = setVisible(moved, 'expected', false);
  assert.deepEqual(visibleShortcuts(hidden), ['add', 'split', 'report', 'investments']);
  assert.deepEqual(visibleShortcuts(DEFAULT_QUICK_ACCESS), ['add', 'split', 'expected', 'report', 'investments'], 'default untouched');
  // storage round-trip
  assert.deepEqual(normalizeQuickAccess(serializeQuickAccess(hidden)), hidden);
  // Migration: the removed Income / Expense id is replaced in place by an enabled Split, whatever its old visibility
  const legacyDefault = JSON.stringify([{ id: 'add', visible: true }, { id: 'expected', visible: true }, { id: 'report', visible: true }, { id: 'incomeExpense', visible: true }]);
  assert.deepEqual(normalizeQuickAccess(legacyDefault).map((i) => i.id), ['add', 'expected', 'report', 'split', 'investments'], 'an old default list keeps its order with Split where Income / Expense was');
  const legacyCustom = JSON.stringify([{ id: 'incomeExpense', visible: false }, { id: 'report', visible: false }, { id: 'add', visible: true }, { id: 'expected', visible: true }]);
  assert.deepEqual(normalizeQuickAccess(legacyCustom), [{ id: 'split', visible: true }, { id: 'report', visible: false }, { id: 'add', visible: true }, { id: 'expected', visible: true }, { id: 'investments', visible: true }], 'hidden Income / Expense becomes a visible Split in the same slot');
  assert.ok(!JSON.stringify(normalizeQuickAccess(legacyCustom)).includes('incomeExpense'), 'the removed id never survives');
  assert.deepEqual(serializeQuickAccess(normalizeQuickAccess(legacyCustom)).includes('incomeExpense'), false, 'and is not written back');
  // customised before Split existed and never had Income / Expense: Split is added, enabled
  const noSplit = JSON.stringify([{ id: 'report', visible: false }, { id: 'add', visible: true }, { id: 'expected', visible: false }]);
  assert.deepEqual(normalizeQuickAccess(noSplit), [{ id: 'report', visible: false }, { id: 'add', visible: true }, { id: 'expected', visible: false }, { id: 'split', visible: true }, { id: 'investments', visible: true }]);
  // Reset to default is the default list (a fresh copy)
  assert.deepEqual(DEFAULT_QUICK_ACCESS.map((x) => ({ ...x })), [{ id: 'add', visible: true }, { id: 'split', visible: true }, { id: 'expected', visible: true }, { id: 'report', visible: true }, { id: 'investments', visible: true }]);
  // Investments (added later) appears, visible, at the end of a layout saved before it existed
  const beforeInvest = JSON.stringify([{ id: 'report', visible: true }, { id: 'add', visible: false }, { id: 'split', visible: true }, { id: 'expected', visible: true }]);
  assert.deepEqual(normalizeQuickAccess(beforeInvest).at(-1), { id: 'investments', visible: true });
  console.log('ok: Quick Access normalise / reorder / hide / persist');
}

// 7. Today card copy.
{
  assert.equal(todaySummaryLine({ totalCount: 195, verifiedCount: 157, detectedCount: 11, needsReviewCount: 27 }), '195 transactions: 157 verified, 11 detected, 27 to review');
  assert.equal(todaySummaryLine({ totalCount: 1, verifiedCount: 1, detectedCount: 0, needsReviewCount: 0 }), '1 transaction: 1 verified, 0 detected, 0 to review');
  assert.equal(reviewCta(27), 'Review 27 transactions');
  assert.equal(reviewCta(1), 'Review 1 transaction');
  console.log('ok: Today card copy');
}

console.log('themeRedesign: all passed');
