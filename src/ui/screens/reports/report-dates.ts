function calendarDate(value: string) {
  return new Date(`${value}T00:00:00Z`);
}

const monthFormat = new Intl.DateTimeFormat('es-PE', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const dayFormat = new Intl.DateTimeFormat('es-PE', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
const weekdayFormat = new Intl.DateTimeFormat('es-PE', { weekday: 'long', timeZone: 'UTC' });
const monthShortFormat = new Intl.DateTimeFormat('es-PE', { month: 'short', timeZone: 'UTC' });
const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

export const reportMonthLabel = (month: string) => capitalize(monthFormat.format(calendarDate(`${month}-01`)));
export const reportDateLabel = (day: string) => dayFormat.format(calendarDate(day));
export const reportWeekday = (day: string) => capitalize(weekdayFormat.format(calendarDate(day)));

export function moveReportMonth(month: string, offset: number) {
  const date = calendarDate(`${month}-01`);
  date.setUTCMonth(date.getUTCMonth() + offset);
  return date.toISOString().slice(0, 7);
}

export function reportWeeks(days: string[]) {
  const scheduledDays = new Set(days);
  const weeks = new Map<string, string[]>();
  for (const day of days) {
    const monday = calendarDate(day);
    monday.setUTCDate(monday.getUTCDate() - monday.getUTCDay() + 1);
    const start = monday.toISOString().slice(0, 10);
    if (!weeks.has(start)) {
      const dates = Array.from({ length: 5 }, (_, index) => {
        const date = calendarDate(start);
        date.setUTCDate(date.getUTCDate() + index);
        return date.toISOString().slice(0, 10);
      });
      weeks.set(start, dates);
    }
  }
  return Array.from(weeks, ([start, dates]) => {
    const scheduled = dates.filter((date) => scheduledDays.has(date));
    const first = scheduled[0];
    const last = scheduled[scheduled.length - 1];
    const month = monthShortFormat.format(calendarDate(last)).replace(/\.$/, '');
    return {
      start,
      label: first === last ? `${Number(first.slice(-2))} ${month}` :
        `${Number(first.slice(-2))}–${Number(last.slice(-2))} ${month}`,
      dates: dates.map((date) => scheduledDays.has(date) ? date : null),
    };
  });
}
