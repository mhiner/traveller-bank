/**
 * Date arithmetic for the Traveller Imperial Calendar used by Simple Calendar
 * Reborn's "Traveller: Imperial Calendar" preset.
 *
 * The year is 365 numbered days. Day 001 is Holiday and is not part of a week.
 * Days 002–365 are the Year month: 13 periods of 28 days (four weeks). There
 * are no leap days. Weekday names repeat Wonday through Senday across days
 * 002–365, and the next year starts on Wonday again.
 *
 * Simple Calendar stores this as two months:
 * - month 0, day 0: Holiday (imperial day 001)
 * - month 1, days 0–363: imperial days 002–365
 */

export const IMPERIAL_DAYS_IN_YEAR = 365;
export const IMPERIAL_YEAR_MONTH_DAYS = 364;
export const IMPERIAL_PERIOD_DAYS = 28;
export const IMPERIAL_PERIODS = 13;
export const IMPERIAL_WEEK_DAYS = 7;

/**
 * @param {DateParts} parts
 * @returns {DateParts}
 */
export function normalizeParts(parts) {
  const imperial = toImperial(parts);
  return fromImperial(imperial.year, imperial.dayOfYear, timeOf(parts));
}

/**
 * @param {DateParts} a
 * @param {DateParts} b
 * @returns {number}
 */
export function compareParts(a, b) {
  const left = stamp(a);
  const right = stamp(b);
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

/**
 * @param {DateParts} parts
 * @param {IntervalSpec} spec
 * @returns {DateParts}
 */
export function advanceParts(parts, spec) {
  const intervalValue = Math.trunc(Number(spec.intervalValue));
  if (!Number.isInteger(intervalValue) || intervalValue < 1) {
    throw new Error("The billing interval must be a positive whole number.");
  }
  const current = normalizeParts(parts);
  let next;
  if (spec.intervalType === "month") {
    next = addPeriods(current, intervalValue, spec.anchorDay);
  } else if (spec.intervalType === "year") {
    next = addDays(current, intervalValue * IMPERIAL_DAYS_IN_YEAR);
  } else if (spec.intervalType === "week") {
    next = addWeekdays(current, intervalValue * IMPERIAL_WEEK_DAYS);
  } else if (spec.intervalType === "day") {
    next = addDays(current, intervalValue);
  } else {
    throw new Error("The billing interval must be day, week, or month.");
  }
  if (compareParts(next, current) <= 0) {
    throw new Error("The billing interval did not move the date forward.");
  }
  return next;
}

/**
 * @param {{ anchorParts: DateParts, lastParts?: DateParts | null, intervalType: string, intervalValue: number, anchorDay: number }} spec
 * @param {DateParts} nowParts
 * @param {number} [limit]
 * @returns {{ dates: DateParts[], truncated: boolean }}
 */
export function listDue(spec, nowParts, limit = 5000) {
  const now = normalizeParts(nowParts);
  const dates = [];
  let previous = spec.lastParts ? normalizeParts(spec.lastParts) : null;
  let next = previous ? advanceParts(previous, spec) : normalizeParts(spec.anchorParts);

  while (compareParts(next, now) <= 0) {
    dates.push(next);
    if (dates.length >= limit) return { dates, truncated: true };
    previous = next;
    next = advanceParts(previous, spec);
  }
  return { dates, truncated: false };
}

/**
 * First monthly due date after `now`. Charges are at midnight on the chosen
 * day of a 28-day period. Holiday never qualifies.
 * @param {DateParts} now
 * @param {number} dueDay 1–28
 * @param {number} intervalValue
 * @returns {DateParts}
 */
export function initialMonthlyParts(now, dueDay, intervalValue) {
  const slot = assertDueSlot(dueDay);
  const current = normalizeParts(now);
  const imperial = toImperial(current);
  const index = imperial.dayOfYear === 1 ? -1 : imperial.dayOfYear - 2;
  let period = index < 0 ? 0 : Math.floor(index / IMPERIAL_PERIOD_DAYS);
  let year = imperial.year;
  if (period * IMPERIAL_PERIOD_DAYS + slot < index) period += 1;
  if (period >= IMPERIAL_PERIODS) {
    period -= IMPERIAL_PERIODS;
    year += 1;
  }
  let candidate = fromImperial(year, period * IMPERIAL_PERIOD_DAYS + slot + 2, midnight());
  if (compareParts(candidate, current) <= 0) {
    candidate = advanceParts(candidate, {
      intervalType: "month",
      intervalValue,
      anchorDay: slot
    });
  }
  return candidate;
}

/**
 * Latest occurrence of a schedule that is still at or before `now`.
 * The anchor itself counts. A future anchor has no occurrence yet.
 * @param {DateParts} anchorParts
 * @param {DateParts} nowParts
 * @param {IntervalSpec} spec
 * @returns {DateParts | null}
 */
export function latestDueParts(anchorParts, nowParts, spec) {
  const anchor = normalizeParts(anchorParts);
  const now = normalizeParts(nowParts);
  if (compareParts(anchor, now) > 0) return null;
  const intervalValue = Math.max(1, Math.trunc(Number(spec.intervalValue) || 1));
  const step = {
    intervalType: spec.intervalType,
    intervalValue,
    anchorDay: spec.anchorDay
  };
  let low = 0;
  let high = stepUpperBound(anchor, now, spec.intervalType, intervalValue);
  let best = anchor;
  while (low <= high) {
    const mid = Math.floor((low + high) / 2);
    const candidate = mid === 0 ? anchor : advanceParts(anchor, { ...step, intervalValue: intervalValue * mid });
    if (compareParts(candidate, now) <= 0) {
      best = candidate;
      low = mid + 1;
    } else {
      high = mid - 1;
    }
  }
  for (let extra = 0; extra < 4; extra += 1) {
    const next = advanceParts(best, step);
    if (compareParts(next, now) > 0) break;
    best = next;
  }
  return best;
}

/**
 * @param {DateParts} anchor
 * @param {DateParts} now
 * @param {string} intervalType
 * @param {number} intervalValue
 * @returns {number}
 */
function stepUpperBound(anchor, now, intervalType, intervalValue) {
  const left = toImperial(anchor);
  const right = toImperial(now);
  const span = (right.year - left.year) * IMPERIAL_DAYS_IN_YEAR + (right.dayOfYear - left.dayOfYear);
  const stride = intervalType === "year"
    ? IMPERIAL_DAYS_IN_YEAR
    : intervalType === "month"
      ? IMPERIAL_PERIOD_DAYS
      : intervalType === "week"
        ? IMPERIAL_WEEK_DAYS
        : 1;
  return Math.max(0, Math.floor(Math.max(0, span) / (stride * intervalValue)) + 2);
}

/**
 * Midnight on imperial day 365. A moment already on that day waits for next year.
 * @param {DateParts} now
 * @returns {DateParts}
 */
export function initialYearEndParts(now) {
  const current = normalizeParts(now);
  const imperial = toImperial(current);
  let candidate = fromImperial(imperial.year, IMPERIAL_DAYS_IN_YEAR, midnight());
  if (compareParts(candidate, current) <= 0) {
    candidate = fromImperial(imperial.year + 1, IMPERIAL_DAYS_IN_YEAR, midnight());
  }
  return candidate;
}

/**
 * Imperial day 001 is Holiday. Days 002–365 are the Year month.
 * @param {DateParts} parts
 * @returns {{ year: number, dayOfYear: number }}
 */
export function toImperial(parts) {
  const year = Math.trunc(Number(parts.year));
  const month = Math.trunc(Number(parts.month));
  const day = Math.trunc(Number(parts.day));
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) {
    throw new Error("The calendar date is not a number.");
  }
  const dayOfYear = month <= 0 ? 1 + Math.max(0, day) : 2 + day + Math.max(0, month - 1) * IMPERIAL_YEAR_MONTH_DAYS;
  return wrapDayOfYear(year, dayOfYear);
}

/**
 * @param {number} year
 * @param {number} dayOfYear
 * @param {{ hour: number, minute: number, seconds: number }} time
 * @returns {DateParts}
 */
export function fromImperial(year, dayOfYear, time) {
  const wrapped = wrapDayOfYear(year, dayOfYear);
  if (wrapped.dayOfYear === 1) {
    return { year: wrapped.year, month: 0, day: 0, ...time };
  }
  return { year: wrapped.year, month: 1, day: wrapped.dayOfYear - 2, ...time };
}

/**
 * @param {DateParts} parts
 * @param {number} days
 * @returns {DateParts}
 */
function addDays(parts, days) {
  const imperial = toImperial(parts);
  return fromImperial(imperial.year, imperial.dayOfYear + days, timeOf(parts));
}

/**
 * Walk forward along Wonday–Senday. Holiday is not a weekday, so a week that
 * crosses the new year still lands on the same weekday.
 * @param {DateParts} parts
 * @param {number} weekdays
 * @returns {DateParts}
 */
function addWeekdays(parts, weekdays) {
  const imperial = toImperial(parts);
  let year = imperial.year;
  let dayOfYear = imperial.dayOfYear;
  let remaining = weekdays;
  while (remaining > 0) {
    dayOfYear += 1;
    if (dayOfYear > IMPERIAL_DAYS_IN_YEAR) {
      dayOfYear = 1;
      year += 1;
    }
    if (dayOfYear !== 1) remaining -= 1;
  }
  return fromImperial(year, dayOfYear, timeOf(parts));
}

/**
 * @param {DateParts} parts
 * @param {number} count
 * @param {number} anchorDay Zero-based day inside the 28-day period.
 * @returns {DateParts}
 */
function addPeriods(parts, count, anchorDay) {
  const slot = assertDueSlot(Number(anchorDay) + 1);
  const imperial = toImperial(parts);
  const index = imperial.dayOfYear === 1 ? -1 : imperial.dayOfYear - 2;
  const period = index < 0 ? -1 : Math.floor(index / IMPERIAL_PERIOD_DAYS);
  let nextPeriod = period + count;
  let year = imperial.year + Math.floor(nextPeriod / IMPERIAL_PERIODS);
  nextPeriod = ((nextPeriod % IMPERIAL_PERIODS) + IMPERIAL_PERIODS) % IMPERIAL_PERIODS;
  return fromImperial(year, nextPeriod * IMPERIAL_PERIOD_DAYS + slot + 2, timeOf(parts));
}

/**
 * @param {number} dueDay
 * @returns {number}
 */
function assertDueSlot(dueDay) {
  const day = Math.trunc(dueDay);
  if (!Number.isInteger(day) || day < 1 || day > IMPERIAL_PERIOD_DAYS) {
    throw new Error("Due day must be between 1 and 28.");
  }
  return day - 1;
}

/**
 * @param {number} year
 * @param {number} dayOfYear
 * @returns {{ year: number, dayOfYear: number }}
 */
function wrapDayOfYear(year, dayOfYear) {
  let zero = Math.trunc(dayOfYear) - 1;
  if (!Number.isFinite(zero)) throw new Error("The calendar date is not a number.");
  const years = Math.floor(zero / IMPERIAL_DAYS_IN_YEAR);
  zero -= years * IMPERIAL_DAYS_IN_YEAR;
  if (zero < 0) {
    zero += IMPERIAL_DAYS_IN_YEAR;
  }
  return { year: year + years, dayOfYear: zero + 1 };
}

/**
 * @param {DateParts} parts
 * @returns {{ hour: number, minute: number, seconds: number }}
 */
function timeOf(parts) {
  return {
    hour: clampTime(parts.hour),
    minute: clampTime(parts.minute),
    seconds: clampTime(parts.seconds)
  };
}

/**
 * @returns {{ hour: number, minute: number, seconds: number }}
 */
function midnight() {
  return { hour: 0, minute: 0, seconds: 0 };
}

/**
 * @param {unknown} value
 * @returns {number}
 */
function clampTime(value) {
  const number = Math.trunc(Number(value ?? 0));
  if (!Number.isFinite(number) || number < 0) return 0;
  return number;
}

/**
 * @param {DateParts} parts
 * @returns {number}
 */
function stamp(parts) {
  const imperial = toImperial(parts);
  const time = timeOf(parts);
  return (((imperial.year * IMPERIAL_DAYS_IN_YEAR + (imperial.dayOfYear - 1)) * 24 + time.hour) * 60 + time.minute) * 60 + time.seconds;
}

/**
 * @typedef {object} DateParts
 * @property {number} year
 * @property {number} month
 * @property {number} day
 * @property {number} [hour]
 * @property {number} [minute]
 * @property {number} [seconds]
 */

/**
 * @typedef {object} IntervalSpec
 * @property {"day" | "week" | "month" | "year"} intervalType
 * @property {number} intervalValue
 * @property {number} [anchorDay]
 */
