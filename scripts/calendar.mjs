import { advanceParts, initialMonthlyParts, initialYearEndParts, latestDueParts, normalizeParts } from "./calendar-math.mjs";
import { CALENDAR_MODULE_ID } from "./constants.mjs";

const IMPERIAL_REQUIRED = "Koko's Traveller Bank requires Simple Calendar Reborn's Traveller: Imperial Calendar. In the calendar's quick setup, choose that preset.";

/**
 * @returns {boolean}
 */
export function calendarModuleActive() {
  return Boolean(game.modules.get(CALENDAR_MODULE_ID)?.active && globalThis.SimpleCalendar?.api);
}

/**
 * The active Simple Calendar has to be the Traveller Imperial preset:
 * Holiday (1 day) plus the Year month (364 days), seven weekdays, no leap years.
 */
export function assertImperialCalendar() {
  const calendar = api().getCurrentCalendar();
  const months = calendar.months ?? calendar.monthSettings ?? [];
  const weekdays = calendar.weekdays ?? calendar.weekdaySettings ?? [];
  const leapYear = calendar.leapYear ?? calendar.leapYearSettings ?? {};
  const holiday = months[0];
  const year = months[1];
  const matches = months.length === 2
    && Number(holiday?.numberOfDays) === 1
    && Number(year?.numberOfDays) === 364
    && (leapYear.rule ?? "none") === "none"
    && weekdays.length === 7;
  if (!matches) throw new Error(IMPERIAL_REQUIRED);
}

/**
 * @returns {number}
 */
export function currentTimestamp() {
  assertImperialCalendar();
  const timestamp = Number(api().timestamp());
  if (!Number.isFinite(timestamp)) {
    throw new Error("Simple Calendar Reborn did not return a timestamp.");
  }
  return timestamp;
}

/**
 * @returns {string}
 */
export function currentDateLabel() {
  return formatTimestamp(currentTimestamp());
}

/**
 * @param {number} timestamp
 * @returns {DateParts}
 */
export function timestampToParts(timestamp) {
  const date = api().timestampToDate(timestamp);
  if (!date) {
    throw new Error("Simple Calendar Reborn could not read that timestamp.");
  }
  assertImperialCalendar();
  return normalizeParts({
    year: date.year,
    month: date.month,
    day: date.day,
    hour: date.hour ?? 0,
    minute: date.minute ?? 0,
    seconds: date.seconds ?? date.second ?? 0
  });
}

/**
 * @param {DateParts} parts
 * @returns {number}
 */
export function partsToTimestamp(parts) {
  assertImperialCalendar();
  const timestamp = Number(api().dateToTimestamp({
    year: parts.year,
    month: parts.month,
    day: parts.day,
    hour: parts.hour ?? 0,
    minute: parts.minute ?? 0,
    seconds: parts.seconds ?? 0
  }));
  if (!Number.isFinite(timestamp)) {
    throw new Error("Simple Calendar Reborn could not convert that date.");
  }
  return timestamp;
}

/**
 * @param {number} timestamp
 * @returns {string}
 */
export function formatTimestamp(timestamp) {
  const parts = timestampToParts(timestamp);
  const formatted = api().formatDateTime({
    year: parts.year,
    month: parts.month,
    day: parts.day,
    hour: parts.hour,
    minute: parts.minute,
    seconds: parts.seconds
  });
  if (typeof formatted === "string") return formatted;
  if (formatted?.date) return `${formatted.date} ${formatted.time ?? ""}`.trim();
  return `${parts.year}-${parts.month + 1}-${parts.day + 1}`;
}

/**
 * Simple Calendar Reborn names the 364-day Imperial month "Year", which makes
 * dates read like "Year 29, 1000 00:00:00". Drop that prefix for Next due lines.
 * @param {string} label
 * @returns {string}
 */
export function stripYearPrefix(label) {
  return String(label ?? "").replace(/^Year\s+/i, "");
}

/**
 * Drop a trailing clock such as "00:00:00" from a formatted calendar label.
 * @param {string} label
 * @returns {string}
 */
export function stripClock(label) {
  return String(label ?? "").replace(/\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s*[AP]M)?\s*$/i, "");
}

/**
 * @param {number} timestamp
 * @returns {string}
 */
export function formatDueTimestamp(timestamp) {
  return stripYearPrefix(formatTimestamp(timestamp));
}

/**
 * First due date for a new recurring cost.
 * Monthly charges land at midnight on a day of the 28-day Imperial period.
 * Day charges count Holiday. Week charges skip Holiday so the weekday is kept.
 * @param {{ intervalType: string, intervalValue: number, dueDay?: number | null, chargeNow?: boolean }} request
 * @returns {{ anchorParts: DateParts, anchorDay: number, anchorTimestamp: number }}
 */
export function buildAnchor(request) {
  assertImperialCalendar();
  const now = timestampToParts(currentTimestamp());
  const intervalType = request.intervalType;
  const intervalValue = request.intervalValue;

  if (request.chargeNow) {
    const anchorDay = intervalType === "month" ? resolveDueDay(request.dueDay, now) - 1 : now.day;
    return { anchorParts: { ...now }, anchorDay, anchorTimestamp: partsToTimestamp(now) };
  }

  if (intervalType === "month") {
    const dueDay = resolveDueDay(request.dueDay, now);
    const anchorParts = initialMonthlyParts(now, dueDay, intervalValue);
    return { anchorParts, anchorDay: dueDay - 1, anchorTimestamp: partsToTimestamp(anchorParts) };
  }

  if (intervalType === "year") {
    const anchorParts = initialYearEndParts(now);
    return { anchorParts, anchorDay: 0, anchorTimestamp: partsToTimestamp(anchorParts) };
  }

  const anchorParts = advanceParts(now, { intervalType, intervalValue, anchorDay: now.day });
  return {
    anchorParts,
    anchorDay: anchorParts.day,
    anchorTimestamp: partsToTimestamp(anchorParts)
  };
}

/**
 * @param {number} previousTimestamp
 * @param {{ intervalType: string, intervalValue: number, anchorDay: number }} cost
 * @returns {{ timestamp: number, parts: DateParts }}
 */
/**
 * The newest due instant at or before `now`, or null when the anchor is still ahead.
 * @param {number} anchorTimestamp
 * @param {number} nowTimestamp
 * @param {{ intervalType: string, intervalValue: number, anchorDay: number }} cost
 * @returns {number | null}
 */
export function latestDueTimestamp(anchorTimestamp, nowTimestamp, cost) {
  const parts = latestDueParts(timestampToParts(anchorTimestamp), timestampToParts(nowTimestamp), cost);
  return parts ? partsToTimestamp(parts) : null;
}

export function nextOccurrence(previousTimestamp, cost) {
  const parts = timestampToParts(previousTimestamp);
  const nextParts = advanceParts(parts, {
    intervalType: cost.intervalType,
    intervalValue: cost.intervalValue,
    anchorDay: cost.anchorDay
  });
  const timestamp = partsToTimestamp(nextParts);
  if (!(timestamp > previousTimestamp)) {
    throw new Error("The next billing date did not move forward on this calendar.");
  }
  return { timestamp, parts: nextParts };
}

/**
 * @param {number | null | undefined | ""} dueDay
 * @param {DateParts} now
 * @returns {number}
 */
function resolveDueDay(dueDay, now) {
  if (dueDay === null || dueDay === undefined || dueDay === "") {
    const imperialDay = now.month <= 0 ? 2 : now.day + 2;
    const withinPeriod = ((imperialDay - 2) % 28) + 1;
    return withinPeriod;
  }
  const dayNumber = Math.trunc(Number(dueDay));
  if (!Number.isInteger(dayNumber) || dayNumber < 1 || dayNumber > 28) {
    throw new Error("Due day must be between 1 and 28.");
  }
  return dayNumber;
}

/**
 * @returns {SimpleCalendarApi}
 */
function api() {
  const calendar = globalThis.SimpleCalendar?.api;
  if (!calendar) {
    throw new Error("Simple Calendar Reborn is not ready.");
  }
  return calendar;
}
