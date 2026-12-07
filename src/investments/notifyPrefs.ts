/**
 * Investment reminder options (spec section 7), one set per device, stored locally. Per-plan behaviour is the plan's
 * check mode; these switch the optional extras on or off for every plan.
 */
import { MetadataRepository } from '../db/repositories/metadataRepository.ts';
import type { IDatabase } from '../db/types.ts';

export interface InvestNotifyPrefs {
  /** Smart plans: a neutral "couldn't verify your balance" note when the balance is missing, old or unverified. */
  unknownAlert: boolean;
  /** Smart plans: a plain reminder on the day even when the balance is enough (off: silence when it is enough). */
  generalReminder: boolean;
  /** Every plan: the same check the day before, at the same time, so there is time to add money. On unless switched off. */
  advanceReminder: boolean;
}

export const DEFAULT_NOTIFY_PREFS: InvestNotifyPrefs = { unknownAlert: true, generalReminder: false, advanceReminder: true };
const KEYS: Record<keyof InvestNotifyPrefs, string> = {
  unknownAlert: 'invest_notify_unknown', generalReminder: 'invest_notify_general', advanceReminder: 'invest_notify_advance',
};

export async function getNotifyPrefs(db: IDatabase): Promise<InvestNotifyPrefs> {
  const repo = new MetadataRepository(db);
  const out = { ...DEFAULT_NOTIFY_PREFS };
  for (const key of Object.keys(KEYS) as (keyof InvestNotifyPrefs)[]) {
    const raw = await repo.get(KEYS[key]);
    if (raw === '1' || raw === '0') out[key] = raw === '1';
  }
  return out;
}

export async function setNotifyPref(db: IDatabase, key: keyof InvestNotifyPrefs, value: boolean): Promise<InvestNotifyPrefs> {
  if (!(key in KEYS)) throw new Error('Unknown setting');
  await new MetadataRepository(db).set(KEYS[key], value ? '1' : '0');
  return getNotifyPrefs(db);
}
