/**
 * Investments module (local only): shared types and the small registries the UI and services read. Nothing in
 * src/investments is ever queued for sync; see the guard in src/investments/__tests__/plans.test.ts.
 */
import type { Ymd } from '../services/dateUtils.ts';

export type Frequency = 'daily' | 'weekly' | 'monthly';
export type CheckMode = 'smart' | 'reminder' | 'manual';
/** Stored status. 'completed' is also derived on screen when an end date has passed (see planState). */
export type PlanStatus = 'active' | 'paused' | 'completed' | 'archived';
export type PlanEventKind = 'created' | 'edited' | 'paused' | 'resumed' | 'archived' | 'restored' | 'completed' | 'deleted';

/**
 * Investment types. The model takes any of these; only the ones marked available are offered today (mutual funds first,
 * per the spec). Adding a type later is a registry change, not a schema change.
 */
export const INVESTMENT_TYPES = [
  { id: 'mutual_fund', label: 'Mutual fund', available: true },
  { id: 'stock', label: 'Stocks', available: false },
  { id: 'etf', label: 'ETF', available: false },
  { id: 'fd', label: 'Fixed deposit', available: false },
  { id: 'rd', label: 'Recurring deposit', available: false },
  { id: 'other', label: 'Other', available: false },
] as const;
export type InvestmentType = (typeof INVESTMENT_TYPES)[number]['id'];

/** Where the plan is paid. A platform is never a bank: the funding account is a separate field. */
export const PLATFORMS = [
  { id: 'phonepe', label: 'PhonePe' },
  { id: 'groww', label: 'Groww' },
  { id: 'other', label: 'Other' },
] as const;
export type PlatformId = (typeof PLATFORMS)[number]['id'];

export const CHECK_MODES: readonly { id: CheckMode; label: string; description: string }[] = [
  { id: 'smart', label: 'Smart balance check', description: 'Checks the funding account balance before each date and alerts you only if it may be too low.' },
  { id: 'reminder', label: 'Reminder only', description: 'Reminds you before each date, whatever the balance.' },
  { id: 'manual', label: 'Manual confirmation', description: 'Asks you to confirm or update the balance before each date.' },
];

export const FREQUENCY_LABELS: Record<Frequency, string> = { daily: 'Daily', weekly: 'Weekly', monthly: 'Monthly' };

/** The schedule part of a plan: everything the pure date functions need. */
export interface ScheduleSpec {
  frequency: Frequency;
  /** 0 = Sunday ... 6 = Saturday (weekly plans only). */
  weekday: number | null;
  /** 1..31 (monthly plans only); a month without that day uses its last day. */
  day_of_month: number | null;
  start_date: Ymd;
  end_date: Ymd | null;
  /** 'HH:mm', device local time. */
  reminder_time: string;
}

/** A pause: no occurrences on days >= paused_from and < resumed_on (open while resumed_on is null). */
export interface PausePeriod { paused_from: Ymd; resumed_on: Ymd | null }

export interface InvestmentPlan extends ScheduleSpec {
  id: string;
  user_id: string | null;
  name: string;
  investment_type: InvestmentType;
  platform: PlatformId;
  /** The platform's name when platform is 'other'. */
  platform_name: string | null;
  amount_paise: number;
  funding_account_id: string | null;
  /** Extra amount to keep on top of the investment amount (0 = none). */
  buffer_paise: number;
  check_mode: CheckMode;
  status: PlanStatus;
  notes: string | null;
  archived_at: string | null;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
}

/** What a person fills in to create or edit a plan. */
export interface PlanInput {
  name: string;
  investment_type: InvestmentType;
  platform: PlatformId;
  platform_name?: string | null;
  amount_paise: number;
  frequency: Frequency;
  weekday?: number | null;
  day_of_month?: number | null;
  start_date: Ymd;
  end_date?: Ymd | null;
  reminder_time: string;
  funding_account_id: string | null;
  buffer_paise?: number;
  check_mode: CheckMode;
  notes?: string | null;
}

export interface PlanEvent {
  id: string;
  plan_id: string;
  user_id: string | null;
  kind: PlanEventKind;
  effective_date: Ymd;
  /** The plan as it was right after this change (JSON), so history survives later edits. */
  snapshot: string;
  created_at: string;
}

export function platformLabel(plan: Pick<InvestmentPlan, 'platform' | 'platform_name'>): string {
  if (plan.platform === 'other') return plan.platform_name?.trim() || 'Other';
  return PLATFORMS.find((p) => p.id === plan.platform)?.label ?? 'Other';
}

export function typeLabel(type: string): string {
  return INVESTMENT_TYPES.find((t) => t.id === type)?.label ?? 'Investment';
}
