/**
 * Short date and time texts for Chat (CW-198). A message shows its time; the day is a line above the first
 * message of that day. A conversation row shows the time for today and the date for an earlier day.
 * Timestamps are in seconds, as in `ChatMessage.timestamp`.
 */
const toDate = (timestamp?: number): Date | null =>
  timestamp && Number.isFinite(timestamp) ? new Date(timestamp * 1000) : null;

const startOfDay = (date: Date): number => new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();

const DAY_MS = 24 * 60 * 60 * 1000;

/** True when the two timestamps are on the same local calendar day. A missing timestamp is not a new day. */
export const isSameMessageDay = (first?: number, second?: number): boolean => {
  const a = toDate(first);
  const b = toDate(second);
  return !a || !b || startOfDay(a) === startOfDay(b);
};

/** "21:14" */
export const formatMessageTime = (timestamp?: number): string => {
  const date = toDate(timestamp);
  return date ? date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : '';
};

/** "Today", "Yesterday" or "29 Nov 2026" */
export const formatMessageDay = (timestamp?: number, now: number = Date.now()): string => {
  const date = toDate(timestamp);
  if (!date) {
    return '';
  }
  const days = Math.round((startOfDay(new Date(now)) - startOfDay(date)) / DAY_MS);
  if (days === 0) {
    return 'Today';
  }
  if (days === 1) {
    return 'Yesterday';
  }
  return date.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: '2-digit' });
};

/** "21:14" for today, "28 Nov" for this year, "28 Nov 2025" for an earlier year. */
export const formatConversationTime = (timestamp?: number, now: number = Date.now()): string => {
  const date = toDate(timestamp);
  if (!date) {
    return '';
  }
  const today = new Date(now);
  if (startOfDay(today) === startOfDay(date)) {
    return formatMessageTime(timestamp);
  }
  return date.toLocaleDateString(
    undefined,
    date.getFullYear() === today.getFullYear()
      ? { month: 'short', day: '2-digit' }
      : { year: 'numeric', month: 'short', day: '2-digit' }
  );
};
