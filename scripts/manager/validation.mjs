import { MODULE_ID } from "../constants.mjs";
import { assertId } from "../ids.mjs";

/**
 * @param {ChronicleState} state
 * @param {string} accountId
 * @returns {Account}
 */
export function requireAccount(state, accountId) {
  const id = assertId(accountId, "Account");
  const account = state.accounts.find((candidate) => candidate.id === id);
  if (!account) throw new Error(`Unknown account ${id}.`);
  return account;
}

/**
 * @param {ChronicleState} state
 * @param {string} costId
 * @returns {RecurringCost}
 */
export function requireCost(state, costId) {
  const id = assertId(costId, "Recurring cost");
  const cost = state.recurringCosts.find((candidate) => candidate.id === id);
  if (!cost) throw new Error(`Unknown recurring cost ${id}.`);
  return cost;
}

/**
 * @param {User} user
 */
export function requireGM(user) {
  if (!user?.isGM) throw new Error("Only a GM can change Koko's Traveller Bank setup.");
}

/**
 * @param {unknown} value
 * @param {string} label
 * @param {number} max
 * @returns {string}
 */
export function assertText(value, label, max) {
  const text = String(value ?? "").trim();
  if (!text) throw new Error(`${label} is required.`);
  if (text.length > max) throw new Error(`${label} must be ${max} characters or fewer.`);
  return text;
}

/**
 * @param {unknown} value
 * @returns {"gm" | "view" | "transact"}
 */
export function assertAccess(value) {
  const access = value || "view";
  if (!["gm", "view", "transact"].includes(access)) {
    throw new Error("Account access must be gm, view, or transact.");
  }
  return access;
}

/**
 * @param {unknown} value
 * @returns {"day" | "week" | "month" | "year"}
 */
export function assertIntervalType(value) {
  if (!["day", "week", "month", "year"].includes(value)) {
    throw new Error("Interval must be day, week, month, or year.");
  }
  return value;
}

/**
 * @param {unknown} value
 * @returns {number}
 */
export function assertIntervalValue(value) {
  const interval = Math.trunc(Number(value));
  if (!Number.isInteger(interval) || interval < 1 || interval > 10000) {
    throw new Error("Interval length must be a whole number from 1 to 10000.");
  }
  return interval;
}

/**
 * @param {unknown} value
 * @param {string} label
 * @returns {number}
 */
export function assertPaymentCount(value, label) {
  if (value === "" || value === null || value === undefined) return 0;
  const count = Number(value);
  if (!Number.isInteger(count) || count < 0 || count > 1_000_000) {
    throw new Error(`${label} must be a whole number 0 or greater.`);
  }
  return count;
}

/**
 * @returns {boolean}
 */
export function playerTransactionsEnabled() {
  return Boolean(game.settings.get(MODULE_ID, "playerTransactions"));
}

/**
 * @returns {number}
 */
export function ledgerLimit() {
  return Number(game.settings.get(MODULE_ID, "ledgerLimit")) || 500;
}

/**
 * @param {string} field
 * @returns {string}
 */
export function playerFieldLabel(field) {
  const key = `KOKOS_TRAVELLER_BANK.Player.${field}`;
  const localized = game.i18n?.localize?.(key);
  return localized && localized !== key ? localized : field;
}

/**
 * @param {string} key
 * @returns {string}
 */
export function operatingLabel(key) {
  const i18nKey = `KOKOS_TRAVELLER_BANK.Operating.${key}`;
  const localized = game.i18n?.localize?.(i18nKey);
  return localized && localized !== i18nKey ? localized : key;
}
