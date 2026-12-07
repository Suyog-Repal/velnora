/**
 * Investment schedule date logic: daily / weekly / monthly occurrences, short months, leap years, start and end dates,
 * pauses, the next reminder, daylight-saving gaps and timezone changes. Pure functions only.
 *
 * Runs in America/New_York so daylight saving actually happens (India has none); a timezone switch is tested below.
 */
process.env.TZ = 'America/New_York';
import assert from 'node:assert/strict';
import {
  addDays, checkInstant, dayOfWeek, describeSchedule, hasEnded, isPaused, monthlyDate, nextCheck, nextOccurrence, occurrencesBetween, occursOn, ordinal, relativeDayLabel,
} from '../schedule.ts';
import type { PausePeriod, ScheduleSpec } from '../types.ts';

let passed = 0;
const test = (name: string, fn: () => void) => { fn(); passed += 1; console.log(`✓ ${name}`); };
const spec = (over: Partial<ScheduleSpec>): ScheduleSpec => ({ frequency: 'daily', weekday: null, day_of_month: null, start_date: '2026-01-01', end_date: null, reminder_time: '08:00', ...over });
const monthly = (day: number, over: Partial<ScheduleSpec> = {}) => spec({ frequency: 'monthly', day_of_month: day, ...over });
const weekly = (weekday: number, over: Partial<ScheduleSpec> = {}) => spec({ frequency: 'weekly', weekday, ...over });

test('calendar arithmetic is exact across month, year and leap boundaries', () => {
  assert.equal(addDays('2026-12-31', 1), '2027-01-01');
  assert.equal(addDays('2028-02-28', 1), '2028-02-29');
  assert.equal(addDays('2027-02-28', 1), '2027-03-01');
  assert.equal(addDays('2026-03-01', -1), '2026-02-28');
  assert.equal(addDays('2026-03-07', 1), '2026-03-08', 'the daylight-saving day is still one day');
  assert.equal(dayOfWeek('2026-12-07'), 1, 'Monday');
  assert.equal(dayOfWeek('2026-03-08'), 0, 'Sunday');
});

test('monthly: a day the month lacks becomes its last day (30-day months, February, leap years)', () => {
  assert.equal(monthlyDate(2026, 1, 31), '2026-02-28');
  assert.equal(monthlyDate(2028, 1, 31), '2028-02-29', '2028 is a leap year');
  assert.equal(monthlyDate(2028, 1, 29), '2028-02-29');
  assert.equal(monthlyDate(2027, 1, 29), '2027-02-28');
  assert.equal(monthlyDate(2100, 1, 29), '2100-02-28', '2100 is not a leap year');
  assert.equal(monthlyDate(2026, 3, 31), '2026-04-30');
  assert.equal(monthlyDate(2026, 0, 31), '2026-01-31');
  assert.equal(monthlyDate(2026, 5, 15), '2026-06-15');
  assert.deepEqual(occurrencesBetween(monthly(31), '2026-01-01', '2026-12-31'), [
    '2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30', '2026-05-31', '2026-06-30', '2026-07-31', '2026-08-31', '2026-09-30', '2026-10-31', '2026-11-30', '2026-12-31',
  ]);
  assert.deepEqual(occurrencesBetween(monthly(30), '2028-01-01', '2028-03-31'), ['2028-01-30', '2028-02-29', '2028-03-30']);
  assert.ok(occursOn(monthly(31), '2026-02-28'));
  assert.ok(!occursOn(monthly(31), '2026-02-27'));
  assert.ok(occursOn(monthly(28), '2026-02-28'), 'the 28th is the 28th');
});

test('daily and weekly occurrences respect start and end dates (both inclusive)', () => {
  const d = spec({ start_date: '2026-12-05', end_date: '2026-12-09' });
  assert.deepEqual(occurrencesBetween(d, '2026-12-01', '2026-12-31'), ['2026-12-05', '2026-12-06', '2026-12-07', '2026-12-08', '2026-12-09']);
  assert.ok(!occursOn(d, '2026-12-04') && occursOn(d, '2026-12-05') && occursOn(d, '2026-12-09') && !occursOn(d, '2026-12-10'));
  assert.deepEqual(occurrencesBetween(weekly(1, { start_date: '2026-12-01' }), '2026-12-01', '2026-12-31'), ['2026-12-07', '2026-12-14', '2026-12-21', '2026-12-28']);
  assert.deepEqual(occurrencesBetween(weekly(0, { start_date: '2026-12-06', end_date: '2026-12-20' }), '2026-01-01', '2027-01-01'), ['2026-12-06', '2026-12-13', '2026-12-20']);
  assert.deepEqual(occurrencesBetween(monthly(5, { start_date: '2026-12-06' }), '2026-12-01', '2027-02-28'), ['2027-01-05', '2027-02-05'], 'a start after this month\'s date waits for next month');
  assert.deepEqual(occurrencesBetween(d, '2026-12-10', '2026-12-01'), [], 'an inverted range is empty');
  assert.equal(occurrencesBetween(spec({}), '2026-01-01', '2026-12-31', [], 10).length, 10, 'the limit caps long ranges');
  assert.equal(occurrencesBetween(spec({}), '2028-01-01', '2028-12-31').length, 366, 'leap year has 366 daily occurrences');
});

test('pauses skip days from paused_from up to (not including) resumed_on; an open pause stops everything', () => {
  const closed: PausePeriod[] = [{ paused_from: '2026-12-10', resumed_on: '2026-12-13' }];
  assert.deepEqual(occurrencesBetween(spec({}), '2026-12-09', '2026-12-14', closed), ['2026-12-09', '2026-12-13', '2026-12-14']);
  assert.ok(isPaused('2026-12-12', closed) && !isPaused('2026-12-13', closed));
  assert.equal(nextOccurrence(spec({}), '2026-12-10', closed), '2026-12-13');
  const open: PausePeriod[] = [{ paused_from: '2026-12-10', resumed_on: null }];
  assert.equal(nextOccurrence(spec({}), '2026-12-10', open), null);
  assert.equal(nextOccurrence(spec({}), '2026-12-08', open), '2026-12-08', 'days before the pause still count');
  assert.equal(nextOccurrence(monthly(5), '2026-12-06', [{ paused_from: '2026-12-01', resumed_on: '2027-03-01' }]), '2027-03-05');
  assert.deepEqual(occurrencesBetween(spec({}), '2026-12-10', '2026-12-10', [{ paused_from: '2026-12-10', resumed_on: '2026-12-10' }]), ['2026-12-10'], 'pause and resume on the same day skips nothing');
  const long: PausePeriod[] = [{ paused_from: '2026-01-01', resumed_on: '2036-01-01' }];
  const t = Date.now();
  assert.equal(nextOccurrence(spec({}), '2026-01-01', long), '2036-01-01');
  assert.ok(Date.now() - t < 200, 'a ten-year pause is skipped, not scanned day by day');
});

test('next occurrence: from start, after end, monthly from the middle of a month', () => {
  assert.equal(nextOccurrence(spec({ start_date: '2027-01-01' }), '2026-12-07'), '2027-01-01');
  assert.equal(nextOccurrence(spec({ end_date: '2026-12-06' }), '2026-12-07'), null);
  assert.equal(nextOccurrence(monthly(31), '2026-02-01'), '2026-02-28');
  assert.equal(nextOccurrence(monthly(31), '2026-03-01'), '2026-03-31');
  assert.equal(nextOccurrence(weekly(3), '2026-12-07'), '2026-12-09');
  assert.equal(nextOccurrence(monthly(5, { end_date: '2027-01-04' }), '2026-12-06'), null, 'the end date falls before the next 5th');
  assert.ok(hasEnded(spec({ end_date: '2026-12-06' }), '2026-12-07'));
  assert.ok(!hasEnded(spec({ end_date: '2026-12-07' }), '2026-12-07'));
  assert.ok(hasEnded(monthly(5, { end_date: '2027-01-04' }), '2026-12-07'), 'no occurrence left before the end date');
  assert.ok(!hasEnded(spec({}), '2026-12-07'));
});

test('next check: today while its time is ahead (or exactly now), otherwise the next date', () => {
  const s = spec({ reminder_time: '08:00' });
  assert.equal(nextCheck(s, new Date(2026, 11, 7, 7, 59))!.date, '2026-12-07');
  assert.equal(nextCheck(s, new Date(2026, 11, 7, 8, 0))!.date, '2026-12-07', 'exactly at the time still counts');
  assert.equal(nextCheck(s, new Date(2026, 11, 7, 8, 1))!.date, '2026-12-08');
  const at = nextCheck(s, new Date(2026, 11, 7, 9, 0))!.at;
  assert.deepEqual([at.getFullYear(), at.getMonth(), at.getDate(), at.getHours(), at.getMinutes()], [2026, 11, 8, 8, 0]);
  assert.equal(nextCheck(monthly(31), new Date(2026, 1, 28, 9, 0))!.date, '2026-03-31');
  assert.equal(nextCheck(spec({ end_date: '2026-12-07' }), new Date(2026, 11, 7, 9, 0)), null, 'the last day\'s time has passed');
  assert.equal(nextCheck(s, new Date(2026, 11, 7, 7, 0), [{ paused_from: '2026-12-01', resumed_on: null }]), null);
});

test('daylight saving: the check stays at the chosen local time, and a time that does not exist moves forward', () => {
  // US clocks jump 02:00 -> 03:00 on 8 Mar 2026 and fall back 02:00 -> 01:00 on 1 Nov 2026.
  const before = checkInstant('2026-03-07', '08:00');
  const after = checkInstant('2026-03-08', '08:00');
  assert.equal(before.getHours(), 8); assert.equal(after.getHours(), 8);
  assert.equal(after.getTime() - before.getTime(), 23 * 3_600_000, 'the spring-forward day is 23 hours long');
  const gap = checkInstant('2026-03-08', '02:30');
  assert.equal(gap.getHours(), 3, '02:30 does not exist that day: it fires at 03:30');
  assert.equal(gap.getDate(), 8, 'and still on the same day');
  const fallBack = checkInstant('2026-11-01', '08:00').getTime() - checkInstant('2026-10-31', '08:00').getTime();
  assert.equal(fallBack, 25 * 3_600_000, 'across the fall-back night, 08:00 to 08:00 is 25 hours');
  assert.equal(checkInstant('2026-11-01', '08:00').getHours(), 8);
  const next = nextCheck(spec({}), new Date(2026, 2, 7, 9, 0))!;
  assert.deepEqual([next.date, next.at.getHours()], ['2026-03-08', 8]);
  assert.deepEqual(occurrencesBetween(spec({}), '2026-03-07', '2026-03-09'), ['2026-03-07', '2026-03-08', '2026-03-09'], 'no day lost or doubled');
});

test('a timezone change keeps every date and moves the instant to the new local time', () => {
  const s = monthly(5, { reminder_time: '09:30' });
  const ny = occurrencesBetween(s, '2026-01-01', '2026-12-31');
  process.env.TZ = 'Asia/Kolkata';
  try {
    assert.deepEqual(occurrencesBetween(s, '2026-01-01', '2026-12-31'), ny, 'dates do not depend on the timezone');
    const at = checkInstant('2026-12-05', '09:30');
    assert.equal(at.toISOString(), '2026-12-05T04:00:00.000Z', '09:30 in India is 04:00 UTC');
    // 20:00 UTC on 7 Dec is already 8 Dec (01:30) in India: "today" follows the phone's clock.
    assert.equal(nextCheck(spec({ reminder_time: '08:00' }), new Date('2026-12-07T20:00:00Z'))!.date, '2026-12-08');
  } finally {
    process.env.TZ = 'America/New_York';
  }
  assert.equal(checkInstant('2026-12-05', '09:30').toISOString(), '2026-12-05T14:30:00.000Z', '09:30 in New York (EST) is 14:30 UTC');
});

test('invalid input is refused rather than guessed', () => {
  assert.throws(() => checkInstant('2026-02-30', '08:00'));
  assert.throws(() => checkInstant('2026-02-10', '24:00'));
  assert.ok(!occursOn(spec({}), '2026-02-30'));
  assert.deepEqual(occurrencesBetween(spec({ frequency: 'weekly', weekday: null }), '2026-01-01', '2026-02-01'), []);
});

test('schedule wording', () => {
  assert.equal(describeSchedule(spec({ reminder_time: '08:00' })), 'Daily at 08:00 AM');
  assert.equal(describeSchedule(weekly(1, { reminder_time: '19:05' })), 'Every Monday at 07:05 PM');
  assert.equal(describeSchedule(monthly(5)), 'Monthly on the 5th at 08:00 AM');
  assert.equal(describeSchedule(monthly(31)), 'Monthly on the 31st (last day in shorter months) at 08:00 AM');
  assert.deepEqual([1, 2, 3, 4, 11, 12, 13, 21, 22, 23, 31].map(ordinal), ['1st', '2nd', '3rd', '4th', '11th', '12th', '13th', '21st', '22nd', '23rd', '31st']);
  assert.equal(relativeDayLabel('2026-12-07', '2026-12-07'), 'Today');
  assert.equal(relativeDayLabel('2026-12-08', '2026-12-07'), 'Tomorrow');
  assert.equal(relativeDayLabel('2026-12-11', '2026-12-07'), 'Fri, 11 Dec 2026');
});

console.log(`\n${passed} schedule tests passed`);
