import assert from 'node:assert/strict';
import { NodeSqliteAdapter } from '../../db/__tests__/testAdapter.ts';
import { runMigrations } from '../../db/migrations.ts';
import type { IDatabase } from '../../db/types.ts';
import { SELF, SplitError } from '../splitMath.ts';
import { createContact, createGroup, getBalancesWithMe, listSplitExpenses, archiveGroup, removeGroupMember, claimGuestSplitData } from '../splitService.ts';
import { createPlannedGroupExpense, listPlannedGroupExpenses, markPlannedGroupExpensePaid } from '../plannedGroupExpense.ts';
import { splitShareMessage } from '../splitShare.ts';
import { localYmd } from '../dateUtils.ts';

const db = new NodeSqliteAdapter() as unknown as IDatabase;
await runMigrations(db);
const friend = await createContact(db, null, { name: 'Keshav' });
const group = await createGroup(db, null, { name: 'Flat', memberIds: [friend.id] });
await createPlannedGroupExpense(db, null, {
  groupId: group.id, title: 'Electricity', category: 'Bills & Utilities', totalPaise: 317000,
  dueDate: localYmd(), mode: 'equal', participants: [{ party: SELF }, { party: friend.id }], payerId: SELF,
});
let plans = await listPlannedGroupExpenses(db, null, group.id);
assert.equal(plans.length, 1);
assert.equal((await getBalancesWithMe(db, null)).owedToMePaise, 0, 'planning cannot change balances');
assert.equal((await listSplitExpenses(db, null)).length, 0, 'planning cannot create spending');
await assert.rejects(archiveGroup(db, null, group.id), (e: unknown) => e instanceof SplitError && /planned/i.test(e.message));
await assert.rejects(removeGroupMember(db, null, group.id, friend.id), (e: unknown) => e instanceof SplitError && /planned/i.test(e.message));

await claimGuestSplitData(db, 'user-1', new Map());
assert.equal((await listPlannedGroupExpenses(db, null, group.id)).length, 0);
plans = await listPlannedGroupExpenses(db, 'user-1', group.id);
assert.equal(plans.length, 1, 'plans follow the group on sign in');
const expense = await markPlannedGroupExpensePaid(db, 'user-1', plans[0].id);
assert.equal(expense.total_paise, 317000);
assert.equal((await listPlannedGroupExpenses(db, 'user-1', group.id)).length, 0);
assert.equal((await getBalancesWithMe(db, 'user-1')).owedToMePaise, 158500);
assert.equal((await listSplitExpenses(db, 'user-1')).length, 1);
assert.equal((await markPlannedGroupExpensePaid(db, 'user-1', plans[0].id)).id, expense.id, 'repeat confirmation is idempotent');

const message = splitShareMessage({ title: 'Electricity', totalPaise: 317000, date: '10 Jan', groupName: 'Flat', planned: true,
  payerId: SELF, rows: expense.rows, nameOf: (id) => id === friend.id ? 'Keshav' : 'You', money: (v) => `Rs ${v / 100}` });
assert.match(message, /Payment is planned/);
assert.match(message, /Keshav: Rs 1585/);
console.log('planned group payment and sharing checks passed');
