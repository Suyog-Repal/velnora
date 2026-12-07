/**
 * Balance-check rules: the shared vectors (also run by VelnoraInvestRulesTest.kt against the native twin), plus checks
 * that the rules agree with the app's own balance freshness and money formatting.
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { balanceFreshness } from '../../services/accountBalanceService.ts';
import { relativeAge } from '../../services/accountBalanceService.ts';
import { formatMinor, setActiveCurrency, CURRENCIES } from '../../ui/currency.ts';
import { ageText, balanceState, evaluateDue, formatMoney, requirementFor, type RuleInput, type RulePlan } from '../checkRules.ts';
import { moneyFormatFor } from '../alarmMirror.ts';

let passed = 0;
const test = (name: string, fn: () => void) => { fn(); passed += 1; console.log(`✓ ${name}`); };
const vectors = JSON.parse(readFileSync(new URL('./checkVectors.json', import.meta.url), 'utf8')) as {
  cases: { name: string; input: RuleInput; expect: unknown }[]; money: { paise: number; money: Parameters<typeof formatMoney>[1]; expect: string }[];
};

test(`all ${vectors.cases.length} shared cases match`, () => {
  assert.ok(vectors.cases.length >= 25);
  for (const c of vectors.cases) assert.deepEqual(evaluateDue(c.input), c.expect, c.name);
  for (const m of vectors.money) assert.equal(formatMoney(m.paise, m.money), m.expect, String(m.paise));
});

test('the spec example reads as the spec wrote it', () => {
  const c = vectors.cases.find((x) => x.name.startsWith('spec example: ₹20'))!;
  const body = (c.expect as { notifications: { body: string }[] }).notifications[0].body;
  assert.match(body, /may be insufficient for your ₹20 daily SIP .* Please maintain at least ₹20 in this account\./);
  const quiet = vectors.cases.find((x) => x.name.startsWith('spec example: balance ₹50'))!;
  assert.deepEqual((quiet.expect as { notifications: unknown[] }).notifications, []);
});

test('no notification ever claims sufficiency or shortfall from a stale, unreliable or missing balance', () => {
  for (const c of vectors.cases) {
    const result = c.expect as { notifications: { type: string; body: string }[] };
    for (const n of result.notifications) {
      if (n.type === 'unknown' || n.type === 'reminder' || n.type === 'confirm') assert.doesNotMatch(n.body, /insufficient|covers it|enough/, `${c.name}: ${n.type}`);
    }
  }
});

test('freshness matches the balance screen\'s rule at every age around the limit', () => {
  const now = Date.UTC(2026, 11, 7, 12);
  for (const hours of [0, 1, 47.99, 48, 48.0001, 49, 500, -3]) {
    for (const reliable of [true, false]) {
      const at = now - hours * 3_600_000;
      const app = balanceFreshness({ captured_at: new Date(at).toISOString(), reliable: reliable ? 1 : 0 }, new Date(now), 48).state;
      assert.equal(balanceState({ amountPaise: 1, capturedAtMs: at, reliable }, now, 48), app, `${hours} h, reliable ${reliable}`);
    }
  }
  assert.equal(balanceState(null, now, 48), 'unknown');
  for (const ms of [0, 59_999, 60_000, 3_599_999, 3_600_000, 86_399_999, 86_400_000, 172_800_000]) assert.equal(ageText(ms), relativeAge(ms));
});

test('money formatting matches the app\'s formatter for every supported currency', () => {
  for (const c of CURRENCIES) {
    setActiveCurrency(c.code);
    for (const paise of [0, 7, 99, 100, 123456, 1234567, 12345678901, -98765432]) assert.equal(formatMoney(paise, moneyFormatFor(c)), formatMinor(paise), `${c.code} ${paise}`);
  }
  setActiveCurrency('INR');
});

test('requirement: same account and date only, amounts summed, largest buffer once', () => {
  const p = (id: string, accountId: string | null, amountPaise: number, bufferPaise: number): RulePlan =>
    ({ id, name: id, amountPaise, bufferPaise, accountId, accountLabel: 'x', frequency: 'daily', mode: 'smart', platformLabel: 'x', word: 'SIP' });
  const plans = [p('a', 'sbi', 2000, 3000), p('b', 'sbi', 50000, 1000), p('c', 'bob', 99999, 99999), p('d', 'sbi', 7000, 0), p('e', null, 1, 1)];
  const occ = [{ planId: 'a', date: 'D' }, { planId: 'b', date: 'D' }, { planId: 'c', date: 'D' }, { planId: 'd', date: 'E' }, { planId: 'e', date: 'D' }];
  const r = requirementFor(plans, occ, 'sbi', 'D');
  assert.deepEqual([r.plans.map((x) => x.id), r.investPaise, r.bufferPaise, r.requiredPaise], [['a', 'b'], 52000, 3000, 55000]);
  assert.equal(requirementFor(plans, occ, 'sbi', 'E').requiredPaise, 7000);
  assert.equal(requirementFor(plans, occ, 'hdfc', 'D').requiredPaise, 0);
});

test('a notification never says a payment was made', () => {
  for (const c of vectors.cases) {
    for (const n of (c.expect as { notifications: { title: string; body: string }[] }).notifications) {
      assert.doesNotMatch(`${n.title} ${n.body}`, /\b(paid|completed|done|invested|debited successfully)\b(?! from)/i, c.name);
    }
  }
});

console.log(`\n${passed} check rule tests passed`);
