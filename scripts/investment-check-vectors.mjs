// Rebuilds src/investments/__tests__/checkVectors.json (npm run invest-vectors). Inputs are hand-written below; the
// expected values come from checkRules.ts, so READ the diff before keeping it: the vectors are what keeps the Kotlin twin
// (VelnoraInvestRules.kt) and checkRules.ts in step, and a wrong expectation would be copied into both.
import { writeFileSync } from 'node:fs';
import { evaluateDue, formatMoney } from '../src/investments/checkRules.ts';

const NOW = Date.UTC(2026, 11, 7, 2, 30); // 08:00 IST on 7 Dec 2026
const H = 3_600_000;
const INR = { symbol: '₹', groupSeparator: ',', indianGrouping: true };
const prefs = (over = {}) => ({ staleHours: 48, unknownAlert: true, generalReminder: false, money: INR, ...over });
const plan = (id, over = {}) => ({ id, name: id, amountPaise: 2000, frequency: 'daily', accountId: 'sbi', accountLabel: 'SBI ··1234', bufferPaise: 0, mode: 'smart', platformLabel: 'PhonePe', word: 'SIP', ...over });
const bal = (rupees, hoursAgo = 1, reliable = true) => ({ amountPaise: Math.round(rupees * 100), capturedAtMs: NOW - hoursAgo * H, reliable });
const est = (rupees, hoursAgo = 1) => ({ ...bal(rupees, hoursAgo), estimated: true });
const D = '2026-12-07';
const occ = (...ids) => ids.map((planId) => ({ planId, date: D }));
const due = (...ids) => ids.map((planId) => ({ planId, date: D, kind: 'check' }));

const cases = [
  ['spec example: ₹20 daily SIP, SBI balance ₹10 -> low-balance alert', { plans: [plan('HDFC Flexi Cap')], occurrences: occ('HDFC Flexi Cap'), balances: { sbi: bal(10) }, prefs: prefs(), due: due('HDFC Flexi Cap') }],
  ['spec example: balance ₹50 -> silence', { plans: [plan('HDFC Flexi Cap')], occurrences: occ('HDFC Flexi Cap'), balances: { sbi: bal(50) }, prefs: prefs(), due: due('HDFC Flexi Cap') }],
  ['buffer is added to the amount: ₹20 + ₹30 buffer, balance ₹40 -> low', { plans: [plan('A', { bufferPaise: 3000 })], occurrences: occ('A'), balances: { sbi: bal(40) }, prefs: prefs(), due: due('A') }],
  ['exactly the required amount is enough', { plans: [plan('A', { bufferPaise: 3000 })], occurrences: occ('A'), balances: { sbi: bal(50) }, prefs: prefs(), due: due('A') }],
  ['two plans on one account and day: amounts summed, largest buffer once', { plans: [plan('A', { bufferPaise: 3000 }), plan('B', { amountPaise: 50000, bufferPaise: 10000, frequency: 'monthly' })], occurrences: occ('A', 'B'), balances: { sbi: bal(600) }, prefs: prefs(), due: due('A', 'B') }],
  ['the same two plans with ₹620 are covered', { plans: [plan('A', { bufferPaise: 3000 }), plan('B', { amountPaise: 50000, bufferPaise: 10000 })], occurrences: occ('A', 'B'), balances: { sbi: bal(620) }, prefs: prefs(), due: due('A', 'B') }],
  ['a later plan the same day counts toward the requirement and is covered by the alert', { plans: [plan('Morning'), plan('Evening', { amountPaise: 30000 })], occurrences: occ('Morning', 'Evening'), balances: { sbi: bal(100) }, prefs: prefs(), due: due('Morning') }],
  ['a plan not occurring that day is not counted', { plans: [plan('Daily'), plan('Monthly', { amountPaise: 500000 })], occurrences: occ('Daily'), balances: { sbi: bal(30) }, prefs: prefs(), due: due('Daily') }],
  ['different accounts are never combined', { plans: [plan('A', { amountPaise: 2000 }), plan('B', { amountPaise: 50000, accountId: 'bob', accountLabel: 'Bank of Baroda ··5678' })], occurrences: occ('A', 'B'), balances: { sbi: bal(25), bob: bal(1000) }, prefs: prefs(), due: due('A', 'B') }],
  ['one low account, one fine account: only the low one alerts', { plans: [plan('A'), plan('B', { amountPaise: 50000, accountId: 'bob', accountLabel: 'Bank of Baroda ··5678' })], occurrences: occ('A', 'B'), balances: { sbi: bal(25), bob: bal(100) }, prefs: prefs(), due: due('A', 'B') }],
  ['a stale balance makes no claim: neutral note', { plans: [plan('A')], occurrences: occ('A'), balances: { sbi: bal(5, 49) }, prefs: prefs(), due: due('A') }],
  ['a stale balance with the neutral note off: silence', { plans: [plan('A')], occurrences: occ('A'), balances: { sbi: bal(5, 49) }, prefs: prefs({ unknownAlert: false }), due: due('A') }],
  ['exactly at the staleness limit is still fresh', { plans: [plan('A')], occurrences: occ('A'), balances: { sbi: bal(5, 48) }, prefs: prefs(), due: due('A') }],
  ['an unreliable balance makes no claim', { plans: [plan('A')], occurrences: occ('A'), balances: { sbi: bal(5000, 1, false) }, prefs: prefs(), due: due('A') }],
  ['no balance saved makes no claim', { plans: [plan('A')], occurrences: occ('A'), balances: {}, prefs: prefs(), due: due('A') }],
  ['a balance dated in the future counts as just taken', { plans: [plan('A')], occurrences: occ('A'), balances: { sbi: bal(1, -2) }, prefs: prefs(), due: due('A') }],
  ['reminder-only: a plain reminder, no balance claim even when low', { plans: [plan('A', { mode: 'reminder' })], occurrences: occ('A'), balances: { sbi: bal(1) }, prefs: prefs(), due: due('A') }],
  ['manual confirmation asks to check the balance, buffer included', { plans: [plan('A', { mode: 'manual', bufferPaise: 5000 })], occurrences: occ('A'), balances: { sbi: bal(1000) }, prefs: prefs(), due: due('A') }],
  ['general reminder on: a sufficient balance still gets a plain reminder', { plans: [plan('A')], occurrences: occ('A'), balances: { sbi: bal(500) }, prefs: prefs({ generalReminder: true }), due: due('A') }],
  ['the day-before reminder says tomorrow', { plans: [plan('A')], occurrences: occ('A'), balances: { sbi: bal(10) }, prefs: prefs(), due: [{ planId: 'A', date: D, kind: 'advance' }] }],
  ['a smart plan without a funding account', { plans: [plan('A', { accountId: null, accountLabel: '' })], occurrences: occ('A'), balances: {}, prefs: prefs(), due: due('A') }],
  ['reminder and manual plans without a funding account', { plans: [plan('R', { accountId: null, accountLabel: '', mode: 'reminder' }), plan('M', { accountId: null, accountLabel: '', mode: 'manual' })], occurrences: occ('R', 'M'), balances: {}, prefs: prefs(), due: due('R', 'M') }],
  ['mixed modes on one account', { plans: [plan('S'), plan('R', { mode: 'reminder', platformLabel: 'Groww' }), plan('M', { mode: 'manual' })], occurrences: occ('S', 'R', 'M'), balances: { sbi: bal(10) }, prefs: prefs(), due: due('S', 'R', 'M') }],
  ['duplicate and unknown due events are ignored', { plans: [plan('A')], occurrences: occ('A'), balances: { sbi: bal(10) }, prefs: prefs(), due: [...due('A'), ...due('A'), { planId: 'ghost', date: D, kind: 'check' }] }],
  ['large amounts use Indian grouping', { plans: [plan('Big', { amountPaise: 12500050, frequency: 'weekly', word: 'investment' })], occurrences: occ('Big'), balances: { sbi: bal(99999.99, 30) }, prefs: prefs(), due: due('Big') }],
  ['other currencies keep their own grouping', { plans: [plan('Big', { amountPaise: 12500000 })], occurrences: occ('Big'), balances: { sbi: bal(12345.5, 26) }, prefs: prefs({ money: { symbol: '€', groupSeparator: '.', indianGrouping: false } }), due: due('Big') }],
  ['an estimated balance below the amount alerts and says it is estimated', { plans: [plan('A')], occurrences: occ('A'), balances: { sbi: est(10) }, prefs: prefs(), due: due('A') }],
  ['an estimated balance that covers it stays silent', { plans: [plan('A')], occurrences: occ('A'), balances: { sbi: est(50) }, prefs: prefs(), due: due('A') }],
  ['an estimated balance with the general reminder says estimated', { plans: [plan('A')], occurrences: occ('A'), balances: { sbi: est(500) }, prefs: prefs({ generalReminder: true }), due: due('A') }],
  ['names sort by code units, not locale', { plans: [plan('b-plan'), plan('B-plan'), plan('Ä-plan')], occurrences: occ('b-plan', 'B-plan', 'Ä-plan'), balances: { sbi: bal(1, 3 * 24) }, prefs: prefs(), due: due('b-plan', 'Ä-plan', 'B-plan') }],
];

const money = [[0, INR], [5, INR], [99999, INR], [100000, INR], [12345678901, INR], [-250000, INR], [123456789, { symbol: '$', groupSeparator: ',', indianGrouping: false }], [123456789, { symbol: 'AED ', groupSeparator: ',', indianGrouping: false }]];

const out = {
  note: 'Shared by src/investments/__tests__/checkRules.test.ts and VelnoraInvestRulesTest.kt. Inputs are hand-written; expected values were generated from checkRules.ts and reviewed.',
  nowMs: NOW,
  cases: cases.map(([name, input]) => ({ name, input: { ...input, nowMs: NOW }, expect: evaluateDue({ ...input, nowMs: NOW }) })),
  money: money.map(([paise, m]) => ({ paise, money: m, expect: formatMoney(paise, m) })),
};
writeFileSync(new URL('../src/investments/__tests__/checkVectors.json', import.meta.url), `${JSON.stringify(out, null, 2)}\n`);
console.log(out.cases.length, 'cases');
