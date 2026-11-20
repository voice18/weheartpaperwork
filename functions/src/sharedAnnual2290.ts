export type Annual2290Record = { enabled?: boolean; reviewedPeriods?: Record<string, { reviewedOn: string; note?: string }> };

// The annual date prompts a review for July-use vehicles. It does not assert
// that a particular truck owes tax or has missed its own first-use deadline.
export function annual2290Period(today: string): string {
  const year = Number(today.slice(0, 4));
  return String(Number(today.slice(5, 7)) >= 7 ? year : year - 1);
}

export function annual2290ReviewDate(period: string): string {
  // Internal review target, intentionally earlier than the July-use filing
  // deadline. This is not presented as an IRS due date.
  return `${period}-08-15`;
}

export function annual2290ReminderDate(record: Annual2290Record | null | undefined, today: string): string | null {
  if (record?.enabled !== true) return null;
  const period = annual2290Period(today);
  const due = annual2290ReviewDate(period);
  if (record.reviewedPeriods?.[period] || today > due) return null;
  return due;
}
