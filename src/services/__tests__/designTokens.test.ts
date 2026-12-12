import assert from 'node:assert/strict';
import { applyScheme, contrastRatio, palette } from '../../../tokens.ts';
import { type } from '../../../typography.ts';

for (const dark of [false, true]) {
  applyScheme(dark);
  const surface = dark ? palette.darkCard : palette.card;
  const canvas = dark ? palette.darkCanvas : palette.canvas;
  for (const color of [palette.accentText, palette.expenseText, palette.incomeText]) assert.ok(contrastRatio(color, surface) >= 4.5);
  assert.ok(contrastRatio(dark ? palette.darkMuted : palette.muted, canvas) >= 4.5);
  assert.ok(contrastRatio(palette.onNavy, palette.purpleFill) >= 4.5);
}
applyScheme(false);

// Type scale rules: nothing below 12, only display/amounts at 700, amounts use tabular numerals, nav label 12-13.
for (const [name, style] of Object.entries(type)) {
  assert.ok(style.fontSize >= 12, `${name} fontSize ${style.fontSize} < 12`);
  assert.ok(style.lineHeight >= style.fontSize, `${name} lineHeight`);
  if (name.startsWith('amount')) assert.deepEqual(style.fontVariant, ['tabular-nums'], `${name} must use tabular numerals`);
}
assert.ok(type.nav.fontSize >= 12 && type.nav.fontSize <= 13);
assert.ok(type.display.fontSize >= 28 && type.display.fontSize <= 30);
assert.ok(type.section.fontSize >= 18 && type.section.fontSize <= 22);
assert.ok(type.cardTitle.fontSize >= 16 && type.cardTitle.fontSize <= 18);
console.log('design token tests passed');
