import type { IDatabase } from '../db/types.ts';
import { generateUUID } from '../db/repositories/syncQueueRepository.ts';
import { SELF, SplitError, buildPartyAmounts, computeShares, type ShareInput, type SplitMode } from './splitMath.ts';
import { createSplitExpense, getSplitExpense, type SplitExpense } from './splitService.ts';
import { localYmd, parseYmd } from './dateUtils.ts';

export interface PlannedGroupExpense {
  id: string; user_id: string | null; group_id: string; title: string; category: string;
  total_paise: number; due_date: string; mode: SplitMode; participants_json: string;
  payer_id: string; status: 'pending' | 'paid'; paid_expense_id: string | null;
  created_at: string; updated_at: string;
}

const owner = '(user_id = ? OR (user_id IS NULL AND ? IS NULL))';

export async function listPlannedGroupExpenses(db: IDatabase, scope: string | null, groupId: string): Promise<PlannedGroupExpense[]> {
  return db.getAllAsync<PlannedGroupExpense>(`SELECT * FROM planned_group_expenses WHERE ${owner} AND group_id = ? AND status = 'pending' ORDER BY due_date, created_at`, scope, scope, groupId);
}

export async function createPlannedGroupExpense(db: IDatabase, scope: string | null, input: {
  groupId: string; title: string; category: string; totalPaise: number; dueDate: string;
  mode: SplitMode; participants: ShareInput[]; payerId: string;
}): Promise<void> {
  const title = input.title.trim().replace(/\s+/g, ' ');
  if (!title || title.length > 80) throw new SplitError('Enter a bill name (up to 80 characters).');
  if (!Number.isSafeInteger(input.totalPaise) || input.totalPaise <= 0) throw new SplitError('Enter an amount greater than zero.');
  if (!parseYmd(input.dueDate) || input.dueDate < localYmd()) throw new SplitError('Choose today or a future payment date.');
  const group = await db.getFirstAsync<{ id: string }>(`SELECT id FROM split_groups WHERE id = ? AND ${owner} AND deleted_at IS NULL AND archived_at IS NULL`, input.groupId, scope, scope);
  if (!group) throw new SplitError('This group is no longer active.');
  const members = await db.getAllAsync<{ contact_id: string }>('SELECT contact_id FROM group_members WHERE group_id = ?', input.groupId);
  const allowed = new Set([SELF, ...members.map((m) => m.contact_id)]);
  if (!input.participants.length || input.participants.some((p) => !allowed.has(p.party)) || !allowed.has(input.payerId)) throw new SplitError('Choose members of this group.');
  const shares = computeShares(input.mode, input.totalPaise, input.participants);
  buildPartyAmounts(input.totalPaise, shares, [{ party: input.payerId, paidPaise: input.totalPaise }]);
  const at = new Date().toISOString();
  await db.runAsync(`INSERT INTO planned_group_expenses (id, user_id, group_id, title, category, total_paise, due_date, mode, participants_json, payer_id, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, generateUUID(), scope, input.groupId, title, input.category, input.totalPaise, input.dueDate, input.mode, JSON.stringify(input.participants), input.payerId, at, at);
}

/** A plan has no balance. Confirming payment creates the real split expense once. */
export async function markPlannedGroupExpensePaid(db: IDatabase, scope: string | null, id: string): Promise<SplitExpense> {
  const plan = await db.getFirstAsync<PlannedGroupExpense>(`SELECT * FROM planned_group_expenses WHERE id = ? AND ${owner}`, id, scope, scope);
  if (!plan) throw new SplitError('This planned bill was not found.');
  const linked = await db.getFirstAsync<{ id: string }>('SELECT id FROM split_expenses WHERE planned_id = ? AND deleted_at IS NULL', id);
  let expense = linked ? await getSplitExpense(db, scope, linked.id) : null;
  if (!expense && plan.status !== 'pending') throw new SplitError('This bill is already marked paid.');
  if (!expense) {
    try {
      expense = await createSplitExpense(db, scope, {
        plannedId: plan.id, groupId: plan.group_id, title: plan.title, category: plan.category, totalPaise: plan.total_paise,
        expenseDate: localYmd(), mode: plan.mode,
        participants: JSON.parse(plan.participants_json) as ShareInput[],
        payers: [{ party: plan.payer_id, paidPaise: plan.total_paise }],
      });
    } catch (error) {
      // A second confirmation may have inserted the same plan first. The unique index prevents two expenses.
      const raced = await db.getFirstAsync<{ id: string }>('SELECT id FROM split_expenses WHERE planned_id = ? AND deleted_at IS NULL', id);
      if (!raced) throw error;
      expense = await getSplitExpense(db, scope, raced.id);
      if (!expense) throw error;
    }
  }
  await db.runAsync(`UPDATE planned_group_expenses SET status = 'paid', paid_expense_id = ?, updated_at = ? WHERE id = ? AND ${owner}`,
    expense.id, new Date().toISOString(), id, scope, scope);
  return expense;
}

export async function deletePlannedGroupExpense(db: IDatabase, scope: string | null, id: string): Promise<void> {
  await db.runAsync(`DELETE FROM planned_group_expenses WHERE id = ? AND status = 'pending' AND ${owner}`, id, scope, scope);
}
