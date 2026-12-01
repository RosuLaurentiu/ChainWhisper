import { describe, expect, it } from 'vitest';
import { formatConversationTime, formatMessageDay, formatMessageTime, isSameMessageDay } from './messageTime';

const at = (year: number, month: number, day: number, hour = 12, minute = 0) =>
  Math.floor(new Date(year, month - 1, day, hour, minute).getTime() / 1000);
const now = new Date(2026, 10, 29, 18, 0).getTime();

describe('messageTime (CW-198)', () => {
  it('names today and yesterday and gives a date for an earlier day', () => {
    expect(formatMessageDay(at(2026, 11, 29, 0, 5), now)).toBe('Today');
    expect(formatMessageDay(at(2026, 11, 28, 23, 55), now)).toBe('Yesterday');
    expect(formatMessageDay(at(2026, 11, 20), now)).toContain('2026');
    expect(formatMessageDay(undefined, now)).toBe('');
  });

  it('compares local calendar days', () => {
    expect(isSameMessageDay(at(2026, 11, 29, 0, 5), at(2026, 11, 29, 23, 55))).toBe(true);
    expect(isSameMessageDay(at(2026, 11, 28, 23, 55), at(2026, 11, 29, 0, 5))).toBe(false);
    expect(isSameMessageDay(undefined, at(2026, 11, 29))).toBe(true);
  });

  it('shows the time for today and a date for an earlier day in a conversation row', () => {
    const today = at(2026, 11, 29, 9, 30);
    expect(formatConversationTime(today, now)).toBe(formatMessageTime(today));
    expect(formatConversationTime(at(2026, 11, 20), now)).not.toContain('2026');
    expect(formatConversationTime(at(2025, 11, 20), now)).toContain('2025');
    expect(formatConversationTime(0, now)).toBe('');
  });
});
