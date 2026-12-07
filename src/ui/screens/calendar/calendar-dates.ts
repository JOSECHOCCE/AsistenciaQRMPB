import type { CalendarRead } from './calendar-api';

const utc = (date: string) => new Date(date + 'T00:00:00Z');
const format = (options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat('es-PE', { ...options, timeZone: 'UTC' });
const short = format({ day: 'numeric', month: 'short' });
const full = format({ weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const monthName = format({ month: 'long', year: 'numeric' });
const weekday = format({ weekday: 'long' });

export const shortSchoolDate = (value: string) => short.format(utc(value));
export const longSchoolDate = (value: string) => full.format(utc(value));
export const schoolMonthLabel = (month: string) => monthName.format(utc(month + '-01'));
export const schoolWeekday = (date: string) => weekday.format(utc(date));
export const shortTime = (time: string) => time.slice(0, 5);
export const weekdayIndex = (date: string) => (utc(date).getUTCDay() + 6) % 7;

export function addSchoolDays(date: string, days: number) {
  const next = utc(date);
  next.setUTCDate(next.getUTCDate() + days);
  return next.toISOString().slice(0, 10);
}

export function moveSchoolMonth(date: string, months: number) {
  const next = utc(date.slice(0, 7) + '-01');
  next.setUTCMonth(next.getUTCMonth() + months);
  const end = new Date(next);
  end.setUTCMonth(end.getUTCMonth() + 1, 0);
  next.setUTCDate(Math.min(Number(date.slice(8)), end.getUTCDate()));
  return next.toISOString().slice(0, 10);
}

export function schoolMonthGrid(month: string) {
  const first = month + '-01';
  const offset = weekdayIndex(first);
  const days = Number(addSchoolDays(moveSchoolMonth(first, 1), -1).slice(8));
  const start = addSchoolDays(first, -offset);
  return Array.from({ length: Math.ceil((offset + days) / 7) }, (_, row) =>
    Array.from({ length: 7 }, (_, col) => addSchoolDays(start, row * 7 + col)));
}

export function scheduleOnDate(view: CalendarRead, shiftId: string, date: string) {
  return view.schedules.find(item => item.shiftId === shiftId && item.status === 'ACTIVE'
    && item.effectiveFrom <= date && (!item.effectiveTo || item.effectiveTo >= date));
}
