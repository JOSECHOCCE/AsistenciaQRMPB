import type { Pool } from 'pg';
import { describe, expect, it, vi } from 'vitest';
import { resolveCalendar } from '../../src/server/structure/calendar_resolver.js';

const schoolId = '10000000-0000-4000-8000-000000000001';
const academicYearId = '10000000-0000-4000-8000-000000000002';

function calendar(startDate: string, endDate: string, storedDays: object[] = []) {
  const year = startDate.slice(0, 4);
  const query = vi.fn()
    .mockResolvedValueOnce({ rows: [{ start_date: year + '-01-01', end_date: year + '-12-31' }] })
    .mockResolvedValueOnce({ rows: storedDays })
    .mockResolvedValueOnce({ rows: [] });
  return resolveCalendar({ query } as unknown as Pool, schoolId, { academicYearId, startDate, endDate });
}

describe('automatic national holidays in the school calendar', () => {
  it('returns the two named Holy Week holidays in 2027 alongside the weekend', async () => {
    const { days } = await calendar('2027-03-25', '2027-03-27');
    expect(days.map(({ date, dayType, isSchoolDay, reason }) => [date, dayType, isSchoolDay, reason])).toEqual([
      ['2027-03-25', 'HOLIDAY', false, 'Jueves Santo'],
      ['2027-03-26', 'HOLIDAY', false, 'Viernes Santo'],
      ['2027-03-27', 'WEEKEND', false, null],
    ]);
  });

  it('recognizes fixed national holidays in 2027', async () => {
    const { days } = await calendar('2027-07-23', '2027-07-23');
    expect(days[0]).toMatchObject({ dayType: 'HOLIDAY', isSchoolDay: false, reason: 'Día de la Fuerza Aérea del Perú' });
  });

  it('keeps the 2026 Holy Week dates', async () => {
    const { days } = await calendar('2026-04-02', '2026-04-03');
    expect(days.map(({ dayType, isSchoolDay, reason }) => [dayType, isSchoolDay, reason])).toEqual([
      ['HOLIDAY', false, 'Jueves Santo'], ['HOLIDAY', false, 'Viernes Santo'],
    ]);
  });

  it('gives an explicit school day precedence over the national holiday', async () => {
    const { days } = await calendar('2027-03-26', '2027-03-26', [
      { date: '2027-03-26', is_school_day: true, day_type: 'REGULAR', description: 'Jornada autorizada' },
    ]);
    expect(days[0]).toMatchObject({ dayType: 'REGULAR', isSchoolDay: true, reason: 'Jornada autorizada' });
  });
});
