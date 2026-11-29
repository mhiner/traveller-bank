export const MODULE_ID = "kokos-traveller-bank";

/** Foundry package id for Simple Calendar Reborn (not the original Simple Calendar). */
export const CALENDAR_MODULE_ID = "foundryvtt-simple-calendar-reborn";

export const SOCKET_NAME = `module.${MODULE_ID}`;

export const SETTING_DATA = "data";

export const SCHEMA_VERSION = 1;

/** Safety cap so a multi-year clock jump cannot write an unbounded ledger in one pass. */
export const MAX_OCCURRENCES_PER_COST = 5000;

export const HOOK_TRANSACTION = "kokosTravellerBankTransaction";

export const HOOK_RECURRING = "kokosTravellerBankRecurring";

export const HOOK_REFRESH = "kokosTravellerBankRefresh";

export const CALENDAR_DATE_HOOK = "simple-calendar-date-time-change";

export const CALENDAR_READY_HOOK = "simple-calendar-ready";

export const CALENDAR_PRIMARY_GM_HOOK = "simple-calendar-primary-gm";

export function logInfo(message) {
  console.info(`${MODULE_ID} | ${message}`);
}

export function logError(message, error) {
  console.error(`${MODULE_ID} | ${message}`, error);
}
