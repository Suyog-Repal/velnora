import assert from 'node:assert/strict';
import { calendarState, frequencyUnit, nextDateLabel, fundingTone, barHeight, percentLabel, resolvePlatform, comparisonParts } from '../displayModel.ts';
import { monthlySeries, yearPeriod, allocation, analyzePeriod, type CalendarDay, type InvestData } from '../analytics.ts';
import { applyScheme, palette, contrastRatio } from '../../../tokens.ts';
const day = (states: string[], extraCount = 0) => ({ date: '2026-12-12', scheduled: states.map(status => ({ status })), extraCount, extraPaise: 0 }) as CalendarDay;
for (const [states, expected] of [
  [['done'], 'done'], [['done', 'done'], 'done'], [['done', 'not_recorded'], 'partial'],
  [['upcoming'], 'upcoming'], [['not_recorded'], 'not_recorded'], [['pending', 'done'], 'pending'],
  [['failed', 'pending', 'not_recorded'], 'failed'], [['pending', 'not_recorded'], 'pending'],
  [['done', 'upcoming'], 'partial'], [[], null], [['cancelled'], 'cancelled'],
] as [string[], string | null][]) assert.equal(calendarState(day(states)), expected);
assert.equal(calendarState(undefined), null);
assert.equal(calendarState(day([], 1)), 'extra');
assert.equal(calendarState(day(['upcoming'], 1)), 'upcoming');
assert.equal(frequencyUnit('daily'), 'per day');
assert.equal(frequencyUnit('weekly'), 'per week');
assert.equal(frequencyUnit('monthly'), 'per month');
assert.equal(frequencyUnit('quarterly'), 'per quarter');
assert.equal(frequencyUnit('yearly'), 'per year');
assert.equal(frequencyUnit('other'), '');
assert.equal(nextDateLabel('2026-12-12', '2026-12-12'), 'today');
assert.equal(nextDateLabel('2027-01-01', '2026-12-31'), 'tomorrow');
assert.equal(nextDateLabel('2027-01-02', '2026-12-31'), '2 Jan 2027');
assert.equal(fundingTone('enough'), 'success');
assert.equal(fundingTone('low'), 'warning');
assert.equal(fundingTone('unknown'), 'neutral');
assert.equal(fundingTone('not_checked'), 'neutral');
assert.equal(fundingTone('no_account', false), null);
assert.equal(barHeight(0, 100), 0);
assert.equal(barHeight(1, 10000), 4);
assert.ok(barHeight(100, 100) < 120);
assert.equal(comparisonParts(-40000, -800).sign, '−');
assert.equal(comparisonParts(-40000, -800).percent, ' (−80.0%)');
assert.equal(comparisonParts(40000, 800).arrow, 'up');
assert.equal(comparisonParts(0, 0).sign, '');
assert.equal(percentLabel(968), '96.8%');
assert.equal(resolvePlatform('phonepe').packageId, 'com.phonepe.app');
assert.equal(resolvePlatform(undefined, 'PhonePe').packageId, 'com.phonepe.app');
assert.equal(resolvePlatform('groww').packageId, undefined);
assert.equal(resolvePlatform('groww').assetKey, 'groww');
assert.equal(resolvePlatform('other', 'Unknown Platform').initials, 'UP');
for (const kind of ['financial', 'calendar'] as const) {
  const slots = monthlySeries([], yearPeriod(2026, kind));
  assert.equal(slots.length, 12);
  assert.equal(slots[0].month, kind === 'financial' ? '2026-04' : '2026-01');
  assert.equal(slots[11].month, kind === 'financial' ? '2027-03' : '2026-12');
  assert.ok(slots.every(s => s.contributedPaise === 0));
}
const data = {
  plans: [
    { id: 'a', name: 'HDFC Silver ETF FoF Direct Growth', platform: 'groww', investment_type: 'mutual_fund', start_date: '2026-06-02', end_date: null, day_of_month: 2, frequency: 'monthly', reminder_time: '09:00' },
    { id: 'b', name: 'HDFC Flexi Cap Fund', platform: 'phonepe', investment_type: 'mutual_fund', start_date: '2026-12-09', end_date: null, frequency: 'daily', reminder_time: '09:00' },
  ], pauses: new Map(),
  txns: [
    ...Array.from({ length: 6 }, (_, i) => ({ plan_id: 'a', kind: 'contribution', amount_paise: 50000, status: 'completed', occurred_date: '2026-' + String(6 + i).padStart(2, '0') + '-02', scheduled_date: '2026-' + String(6 + i).padStart(2, '0') + '-02', platform: 'groww' })),
    ...Array.from({ length: 5 }, (_, i) => ({ plan_id: 'b', kind: 'contribution', amount_paise: 2000, status: 'completed', occurred_date: '2026-12-' + String(8 + i).padStart(2, '0'), scheduled_date: i ? '2026-12-' + String(8 + i).padStart(2, '0') : null, platform: 'phonepe' })),
  ],
} as unknown as InvestData;
const before = JSON.stringify(data);
const period = { from: '2026-06-13', to: '2026-12-12' };
const slices = allocation(data, { ...period, from: '2026-06-01' }, 'plan');
assert.deepEqual(slices.map(s => s.tenths), [968, 32]);
const stats = analyzePeriod(data, { from: '2026-06-01', to: period.to }, period.to);
assert.equal(stats.totals.contributedPaise, 310000);
assert.equal(stats.totals.contributionCount, 11);
assert.equal(JSON.stringify(data), before);
for (const dark of [false, true]) {
  applyScheme(dark);
  assert.ok(contrastRatio(palette.onNavy, palette.purpleFill) >= 4.5);
  assert.ok(contrastRatio(palette.report, palette.emeraldSoft) >= 4.5);
}
console.log('Investment display helpers passed. Fixture unchanged: 3,100 contributed, 11 recorded, allocation 96.8% / 3.2%.');
