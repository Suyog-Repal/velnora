/**
 * Investment plans: create, edit, pause, resume, archive, restore and delete, all local (never queued for sync).
 *
 * Integrity rules:
 * - every change is one database transaction together with its history event (investment_plan_events), which stores
 *   the plan as it was right after the change, so later edits never rewrite history;
 * - pausing opens a pause period and resuming closes it, so the schedule knows which past dates were skipped;
 * - delete only hides a plan (deleted_at): its history stays, and later its transactions;
 * - the funding account is a separate field from the platform and may later be archived or missing: the plan survives.
 */
import { generateUUID } from '../db/repositories/syncQueueRepository.ts';
import { withWriteLock } from '../db/writeLock.ts';
import type { IDatabase } from '../db/types.ts';
import type { Scope } from '../services/categoryService.ts';
import type { AccountProfile } from '../services/accountService.ts';
import { localYmd, parseYmd, type Ymd } from '../services/dateUtils.ts';
import { hasEnded, nextCheck } from './schedule.ts';
import {
  CHECK_MODES, INVESTMENT_TYPES, PLATFORMS,
  type InvestmentPlan, type PausePeriod, type PlanEvent, type PlanEventKind, type PlanInput, type PlanStatus,
} from './types.ts';

export class PlanError extends Error {}

const MAX_NAME = 80;
const MAX_NOTES = 500;
const MAX_PLATFORM_NAME = 40;
/** ₹1 crore per instalment: anything above is a typing mistake. */
export const MAX_PLAN_PAISE = 1_000_000_000;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const scopeWhere = '(user_id = ? OR (user_id IS NULL AND ? IS NULL))';

export type PlanFields = Omit<InvestmentPlan, 'id' | 'user_id' | 'status' | 'archived_at' | 'deleted_at' | 'created_at' | 'updated_at'>;

/** Checks and normalises what the person entered. Throws PlanError with a message meant for the screen. */
export function validatePlanInput(input: PlanInput): PlanFields {
  const name = (input.name ?? '').trim().replace(/\s+/g, ' ');
  if (!name) throw new PlanError('Enter a name for the plan.');
  if (name.length > MAX_NAME) throw new PlanError(`Keep the name under ${MAX_NAME} characters.`);
  const type = INVESTMENT_TYPES.find((t) => t.id === input.investment_type);
  if (!type || !type.available) throw new PlanError('Choose an investment type.');
  if (!PLATFORMS.some((p) => p.id === input.platform)) throw new PlanError('Choose a platform.');
  const platformName = input.platform === 'other' ? (input.platform_name ?? '').trim() : '';
  if (input.platform === 'other' && !platformName) throw new PlanError('Enter the platform name.');
  if (platformName.length > MAX_PLATFORM_NAME) throw new PlanError(`Keep the platform name under ${MAX_PLATFORM_NAME} characters.`);
  if (!Number.isSafeInteger(input.amount_paise) || input.amount_paise <= 0) throw new PlanError('Enter the investment amount.');
  if (input.amount_paise > MAX_PLAN_PAISE) throw new PlanError('That amount is too large.');
  const buffer = input.buffer_paise ?? 0;
  if (!Number.isSafeInteger(buffer) || buffer < 0 || buffer > MAX_PLAN_PAISE) throw new PlanError('Enter a valid safety buffer, or leave it empty.');
  let weekday: number | null = null;
  let dayOfMonth: number | null = null;
  if (input.frequency === 'weekly') {
    if (!Number.isInteger(input.weekday) || input.weekday! < 0 || input.weekday! > 6) throw new PlanError('Choose the day of the week.');
    weekday = input.weekday!;
  } else if (input.frequency === 'monthly') {
    if (!Number.isInteger(input.day_of_month) || input.day_of_month! < 1 || input.day_of_month! > 31) throw new PlanError('Choose the day of the month (1 to 31).');
    dayOfMonth = input.day_of_month!;
  } else if (input.frequency !== 'daily') {
    throw new PlanError('Choose how often you invest.');
  }
  if (!parseYmd(input.start_date)) throw new PlanError('Choose the start date.');
  const end = input.end_date || null;
  if (end && !parseYmd(end)) throw new PlanError('The end date is not valid.');
  if (end && end < input.start_date) throw new PlanError('The end date must be on or after the start date.');
  if (!TIME.test(input.reminder_time ?? '')) throw new PlanError('Choose the reminder time.');
  if (!input.funding_account_id) throw new PlanError('Choose the bank account the money is debited from.');
  if (!CHECK_MODES.some((m) => m.id === input.check_mode)) throw new PlanError('Choose how Velnora should remind you.');
  const notes = (input.notes ?? '').trim();
  if (notes.length > MAX_NOTES) throw new PlanError(`Keep notes under ${MAX_NOTES} characters.`);
  return {
    name, investment_type: type.id, platform: input.platform, platform_name: platformName || null, amount_paise: input.amount_paise,
    frequency: input.frequency, weekday, day_of_month: dayOfMonth, start_date: input.start_date, end_date: end, reminder_time: input.reminder_time,
    funding_account_id: input.funding_account_id, buffer_paise: buffer, check_mode: input.check_mode, notes: notes || null,
  };
}

// ───────────────────────── change listeners ─────────────────────────

type Listener = (scope: Scope) => void;
const listeners = new Set<Listener>();
/** Called after every plan change (the reminder engine re-syncs from here). Returns an unsubscribe function. */
export function onPlansChanged(listener: Listener): () => void { listeners.add(listener); return () => { listeners.delete(listener); }; }
const notify = (scope: Scope) => { for (const l of [...listeners]) { try { l(scope); } catch { /* a listener never breaks a save */ } } };

// ───────────────────────── reads ─────────────────────────

export async function getPlan(db: IDatabase, scope: Scope, id: string): Promise<InvestmentPlan | null> {
  return db.getFirstAsync<InvestmentPlan>(`SELECT * FROM investment_plans WHERE id = ? AND deleted_at IS NULL AND ${scopeWhere}`, id, scope, scope);
}

export async function listPlans(db: IDatabase, scope: Scope, opts: { includeArchived?: boolean } = {}): Promise<InvestmentPlan[]> {
  return db.getAllAsync<InvestmentPlan>(
    `SELECT * FROM investment_plans WHERE deleted_at IS NULL ${opts.includeArchived ? '' : "AND status != 'archived'"} AND ${scopeWhere} ORDER BY created_at ASC`,
    scope, scope,
  );
}

export async function getPauses(db: IDatabase, scope: Scope, planId: string): Promise<PausePeriod[]> {
  const rows = await db.getAllAsync<PausePeriod>(`SELECT paused_from, resumed_on FROM investment_plan_pauses WHERE plan_id = ? AND ${scopeWhere} ORDER BY paused_from`, planId, scope, scope);
  return rows.map((r) => ({ paused_from: r.paused_from, resumed_on: r.resumed_on }));
}

export async function getPlanEvents(db: IDatabase, scope: Scope, planId: string): Promise<PlanEvent[]> {
  return db.getAllAsync<PlanEvent>(`SELECT * FROM investment_plan_events WHERE plan_id = ? AND ${scopeWhere} ORDER BY created_at DESC, rowid DESC`, planId, scope, scope);
}

export type PlanState = 'active' | 'paused' | 'completed' | 'archived';
/** What to show: stored status, except that an active plan whose end date has passed reads as completed. */
export function planState(plan: Pick<InvestmentPlan, 'status' | 'frequency' | 'weekday' | 'day_of_month' | 'start_date' | 'end_date' | 'reminder_time'>, today: Ymd): PlanState {
  if (plan.status === 'archived') return 'archived';
  if (plan.status === 'paused') return 'paused';
  if (plan.status === 'completed' || hasEnded(plan, today)) return 'completed';
  return 'active';
}

export type FundingState = 'ok' | 'archived' | 'missing';
export interface PlanView {
  plan: InvestmentPlan;
  state: PlanState;
  pauses: PausePeriod[];
  account: AccountProfile | null;
  /** ok; archived (still shown, but pick another); missing (deleted or never set): smart checks cannot run. */
  funding: FundingState;
  next: { date: Ymd; at: Date } | null;
}

export async function planView(db: IDatabase, scope: Scope, plan: InvestmentPlan, now: Date): Promise<PlanView> {
  const pauses = await getPauses(db, scope, plan.id);
  const account = plan.funding_account_id
    ? await db.getFirstAsync<AccountProfile>(`SELECT * FROM account_profiles WHERE id = ? AND ${scopeWhere}`, plan.funding_account_id, scope, scope)
    : null;
  const funding: FundingState = !account || account.merged_into ? 'missing' : account.archived_at ? 'archived' : 'ok';
  const state = planState(plan, localYmd(now));
  return { plan, state, pauses, account, funding, next: state === 'active' ? nextCheck(plan, now, pauses) : null };
}

export async function listPlanViews(db: IDatabase, scope: Scope, now: Date, opts: { includeArchived?: boolean } = {}): Promise<PlanView[]> {
  const out: PlanView[] = [];
  for (const plan of await listPlans(db, scope, opts)) out.push(await planView(db, scope, plan, now));
  return out;
}

// ───────────────────────── writes ─────────────────────────

async function inTransaction<T>(db: IDatabase, task: () => Promise<T>): Promise<T> {
  return withWriteLock(async () => {
    await db.execAsync('BEGIN TRANSACTION');
    try { const out = await task(); await db.execAsync('COMMIT'); return out; }
    catch (e) { await db.execAsync('ROLLBACK'); throw e; }
  });
}

async function addEvent(db: IDatabase, scope: Scope, planId: string, kind: PlanEventKind, today: Ymd, nowIso: string): Promise<void> {
  const plan = await db.getFirstAsync<InvestmentPlan>('SELECT * FROM investment_plans WHERE id = ?', planId);
  await db.runAsync(
    'INSERT INTO investment_plan_events (id, plan_id, user_id, kind, effective_date, snapshot, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    generateUUID(), planId, scope, kind, today, JSON.stringify(plan), nowIso,
  );
}

/** The funding account must belong to this person and still exist; a newly chosen one must not be archived. */
async function checkAccount(db: IDatabase, scope: Scope, accountId: string, allowArchived: boolean): Promise<void> {
  const a = await db.getFirstAsync<AccountProfile>(`SELECT * FROM account_profiles WHERE id = ? AND merged_into IS NULL AND ${scopeWhere}`, accountId, scope, scope);
  if (!a) throw new PlanError('That bank account no longer exists. Choose another one.');
  if (a.archived_at && !allowArchived) throw new PlanError('That bank account is archived. Choose another one or restore it first.');
}

async function loadForWrite(db: IDatabase, scope: Scope, id: string): Promise<InvestmentPlan> {
  const plan = await getPlan(db, scope, id);
  if (!plan) throw new PlanError('Plan not found.');
  return plan;
}

export async function createPlan(db: IDatabase, scope: Scope, input: PlanInput, now = new Date()): Promise<InvestmentPlan> {
  const f = validatePlanInput(input);
  const id = generateUUID();
  const nowIso = now.toISOString();
  await inTransaction(db, async () => {
    await checkAccount(db, scope, f.funding_account_id!, false);
    await db.runAsync(
      `INSERT INTO investment_plans (id, user_id, name, investment_type, platform, platform_name, amount_paise, frequency, weekday, day_of_month,
         start_date, end_date, reminder_time, funding_account_id, buffer_paise, check_mode, status, notes, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, ?, ?)`,
      id, scope, f.name, f.investment_type, f.platform, f.platform_name, f.amount_paise, f.frequency, f.weekday, f.day_of_month,
      f.start_date, f.end_date, f.reminder_time, f.funding_account_id, f.buffer_paise, f.check_mode, f.notes, nowIso, nowIso,
    );
    await addEvent(db, scope, id, 'created', localYmd(now), nowIso);
  });
  notify(scope);
  return (await getPlan(db, scope, id))!;
}

/** Replaces the editable fields. Status, pauses and history stay; an archived plan must be restored first. */
export async function updatePlan(db: IDatabase, scope: Scope, id: string, input: PlanInput, now = new Date()): Promise<InvestmentPlan> {
  const f = validatePlanInput(input);
  const nowIso = now.toISOString();
  await inTransaction(db, async () => {
    const plan = await loadForWrite(db, scope, id);
    if (plan.status === 'archived') throw new PlanError('Restore this plan before editing it.');
    // Keeping the same (now archived) account is allowed; switching to a different account needs an active one.
    await checkAccount(db, scope, f.funding_account_id!, f.funding_account_id === plan.funding_account_id);
    await db.runAsync(
      `UPDATE investment_plans SET name = ?, investment_type = ?, platform = ?, platform_name = ?, amount_paise = ?, frequency = ?, weekday = ?, day_of_month = ?,
         start_date = ?, end_date = ?, reminder_time = ?, funding_account_id = ?, buffer_paise = ?, check_mode = ?, notes = ?, updated_at = ?
       WHERE id = ?`,
      f.name, f.investment_type, f.platform, f.platform_name, f.amount_paise, f.frequency, f.weekday, f.day_of_month,
      f.start_date, f.end_date, f.reminder_time, f.funding_account_id, f.buffer_paise, f.check_mode, f.notes, nowIso, id,
    );
    await addEvent(db, scope, id, 'edited', localYmd(now), nowIso);
  });
  notify(scope);
  return (await getPlan(db, scope, id))!;
}

async function openPause(db: IDatabase, scope: Scope, planId: string, today: Ymd, nowIso: string): Promise<void> {
  const open = await db.getFirstAsync<{ id: string }>('SELECT id FROM investment_plan_pauses WHERE plan_id = ? AND resumed_on IS NULL', planId);
  if (!open) await db.runAsync('INSERT INTO investment_plan_pauses (id, plan_id, user_id, paused_from, resumed_on, created_at) VALUES (?, ?, ?, ?, NULL, ?)', generateUUID(), planId, scope, today, nowIso);
}

async function setStatus(db: IDatabase, scope: Scope, id: string, now: Date, from: PlanStatus[], to: PlanStatus, kind: PlanEventKind, wrongState: string,
  extra: (plan: InvestmentPlan, today: Ymd, nowIso: string) => Promise<void>): Promise<InvestmentPlan> {
  const nowIso = now.toISOString();
  const today = localYmd(now);
  await inTransaction(db, async () => {
    const plan = await loadForWrite(db, scope, id);
    if (!from.includes(plan.status)) throw new PlanError(wrongState);
    await extra(plan, today, nowIso);
    await db.runAsync(
      `UPDATE investment_plans SET status = ?, archived_at = ?, updated_at = ? WHERE id = ?`,
      to, to === 'archived' ? nowIso : null, nowIso, id,
    );
    await addEvent(db, scope, id, kind, today, nowIso);
  });
  notify(scope);
  return (await getPlan(db, scope, id))!;
}

/** No reminders from today until resumed. Past occurrences are untouched. */
export const pausePlan = (db: IDatabase, scope: Scope, id: string, now = new Date()) =>
  setStatus(db, scope, id, now, ['active', 'completed'], 'paused', 'paused', 'Only an active plan can be paused.', (_p, today, iso) => openPause(db, scope, id, today, iso));

/** Reminders restart from today (if today's time has not passed). */
export const resumePlan = (db: IDatabase, scope: Scope, id: string, now = new Date()) =>
  setStatus(db, scope, id, now, ['paused'], 'active', 'resumed', 'Only a paused plan can be resumed.', async (_p, today) => {
    await db.runAsync('UPDATE investment_plan_pauses SET resumed_on = ? WHERE plan_id = ? AND resumed_on IS NULL', today, id);
  });

/** Hidden from the main list, no reminders. History stays; it can be restored. */
export const archivePlan = (db: IDatabase, scope: Scope, id: string, now = new Date()) =>
  setStatus(db, scope, id, now, ['active', 'paused', 'completed'], 'archived', 'archived', 'This plan is already archived.', (_p, today, iso) => openPause(db, scope, id, today, iso));

/** Back from the archive as paused, so nothing fires until the person resumes it on purpose. */
export const restorePlan = (db: IDatabase, scope: Scope, id: string, now = new Date()) =>
  setStatus(db, scope, id, now, ['archived'], 'paused', 'restored', 'Only an archived plan can be restored.', async () => undefined);

/** Hides the plan everywhere and stops its reminders. Its history (and later its transactions) is kept. */
export async function deletePlan(db: IDatabase, scope: Scope, id: string, now = new Date()): Promise<void> {
  const nowIso = now.toISOString();
  const today = localYmd(now);
  await inTransaction(db, async () => {
    await loadForWrite(db, scope, id);
    await openPause(db, scope, id, today, nowIso);
    await db.runAsync('UPDATE investment_plans SET deleted_at = ?, updated_at = ? WHERE id = ?', nowIso, nowIso, id);
    await addEvent(db, scope, id, 'deleted', today, nowIso);
  });
  notify(scope);
}
