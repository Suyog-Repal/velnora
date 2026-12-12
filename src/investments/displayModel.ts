import type { CalendarDay } from './analytics.ts';
import { addDays } from './schedule.ts';
import { formatDisplayDate } from '../services/dateUtils.ts';
export type CellState = 'done' | 'partial' | 'upcoming' | 'not_recorded' | 'pending' | 'failed' | 'extra' | 'cancelled' | null;
export function calendarState(day?: CalendarDay): CellState {
  if (!day) return null;
  const states = day.scheduled.map(e => e.status);
  if (states.includes('failed')) return 'failed';
  if (states.includes('pending')) return 'pending';
  if (states.length && states.every(s => s === 'done')) return 'done';
  if (states.includes('done')) return 'partial';
  if (states.includes('not_recorded')) return 'not_recorded';
  if (states.includes('upcoming')) return 'upcoming';
  if (states.includes('cancelled')) return 'cancelled';
  return day.extraCount ? 'extra' : null;
}
export const frequencyUnit = (frequency: string) => ({ daily: 'per day', weekly: 'per week', monthly: 'per month', quarterly: 'per quarter', yearly: 'per year' }[frequency] ?? '');
export const nextDateLabel = (date: string, today: string) => date === today ? 'today' : date === addDays(today, 1) ? 'tomorrow' : formatDisplayDate(date).replace(/^0/, '');
export const fundingTone = (state?: string, linked = true) => !linked ? null : state === 'enough' ? 'success' : state === 'low' ? 'warning' : 'neutral';
export const barHeight = (value: number, max: number, height = 120) => value > 0 ? Math.max(4, height * value / Math.max(1, max * 1.08)) : 0;
export const percentLabel = (tenths: number) => (tenths / 10).toFixed(1) + '%';
export const comparisonParts = (amount: number, tenths: number | null) => ({ arrow: amount < 0 ? 'down' : 'up', sign: amount < 0 ? '−' : amount > 0 ? '+' : '', percent: tenths === null ? '' : ' (' + (tenths < 0 ? '−' : tenths > 0 ? '+' : '') + percentLabel(Math.abs(tenths)) + ')' });
export function resolvePlatform(platformId?: string, name?: string) {
  const value = (platformId && platformId !== 'other' ? platformId : name ?? '').trim().toLowerCase();
  const packageId = value === 'phonepe' ? 'com.phonepe.app' : value === 'google pay' || value === 'googlepay' ? 'com.google.android.apps.nbu.paisa.user' : undefined;
  const title = name || platformId || 'Other';
  return { packageId, assetKey: value === 'groww' ? 'groww' : undefined, initials: title.trim().split(/\s+/).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?' };
}
