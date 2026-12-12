import { assertFiniteMoney, roundMoney } from "./money.mjs";

/** Recurring withdrawals created by the ship operating cost calculator. */
export const SHIP_OPERATING_KEYS = ["mortgage", "maintenance", "lifeSupport", "crewSupplies"];

/** Account select value that creates a ship account for the chosen spacecraft. */
export const CREATE_SHIP_ACCOUNT = "create-ship-account";

/**
 * Account to pre-select for a ship. The ship's own account is the default.
 * A form reopening with an account the user already chose keeps that account.
 * A ship with no account asks for one to be created.
 * @param {{ id?: string, kind?: string, actorId?: string }[]} accounts
 * @param {string} shipId
 * @param {unknown} requestedId
 * @returns {string}
 */
export function operatingAccountChoice(accounts, shipId, requestedId) {
  const list = Array.isArray(accounts) ? accounts : [];
  const linked = list.find((account) => account?.kind === "ship" && account.actorId === shipId);
  const requested = String(requestedId ?? "");
  if (requested && requested !== CREATE_SHIP_ACCOUNT && list.some((account) => account?.id === requested)) {
    return requested;
  }
  return linked?.id ?? CREATE_SHIP_ACCOUNT;
}

/**
 * Ledger and recurring description that identifies both the ship and the cost.
 * @param {string} shipName
 * @param {string} label
 * @returns {string}
 */
export function shipOperatingDescription(shipName, label) {
  const ship = String(shipName ?? "").trim();
  const text = ship ? `${ship} — ${label}` : String(label ?? "").trim();
  return text.slice(0, 200);
}

/**
 * Monthly ship operating withdrawals.
 * Mortgage is ship cost / 240. Maintenance is ship cost * 0.001 / 12.
 * Life support is 1,000 per stateroom. Crew supplies are 1,000 per crew member.
 * @param {{ shipCost: unknown, percentPaidOff?: unknown, prepaidCredits?: unknown, staterooms: unknown, crew: unknown }} input
 * @returns {{ mortgage: number, maintenance: number, lifeSupport: number, crewSupplies: number }}
 */
export function shipOperatingAmounts(input) {
  const cost = requiredMoney(input?.shipCost, "Ship cost");
  const rooms = requiredCount(input?.staterooms, "Staterooms");
  const people = requiredCount(input?.crew, "Crew");
  return {
    mortgage: roundCredit(unpaidShipCost(cost, input) / 240),
    maintenance: roundCredit((cost * 0.001) / 12),
    lifeSupport: roundMoney(1000 * rooms),
    crewSupplies: roundMoney(1000 * people)
  };
}

/**
 * Amounts for a live preview. A field that is blank or invalid stays null.
 * @param {{ shipCost?: unknown, percentPaidOff?: unknown, prepaidCredits?: unknown, staterooms?: unknown, crew?: unknown }} input
 * @returns {{ mortgage: number | null, maintenance: number | null, lifeSupport: number | null, crewSupplies: number | null }}
 */
export function previewShipOperatingAmounts(input) {
  /** @type {{ mortgage: number | null, maintenance: number | null, lifeSupport: number | null, crewSupplies: number | null }} */
  const amounts = { mortgage: null, maintenance: null, lifeSupport: null, crewSupplies: null };
  try {
    const cost = requiredMoney(input?.shipCost, "Ship cost");
    amounts.maintenance = roundCredit((cost * 0.001) / 12);
    amounts.mortgage = roundCredit(unpaidShipCost(cost, input) / 240);
  } catch {
    amounts.mortgage = null;
  }
  try {
    amounts.lifeSupport = roundMoney(1000 * requiredCount(input?.staterooms, "Staterooms"));
  } catch {
    amounts.lifeSupport = null;
  }
  try {
    amounts.crewSupplies = roundMoney(1000 * requiredCount(input?.crew, "Crew"));
  } catch {
    amounts.crewSupplies = null;
  }
  return amounts;
}


function unpaidShipCost(cost, input) {
  const percent = optionalPercent(input?.percentPaidOff);
  const prepaid = optionalCredits(input?.prepaidCredits);
  const paidDown = roundMoney((cost * percent) / 100);
  const unpaid = roundMoney(cost - paidDown - prepaid);
  return unpaid > 0 ? unpaid : 0;
}


function optionalPercent(value) {
  if (value === "" || value === null || value === undefined) return 0;
  const percent = Number(value);
  if (!Number.isInteger(percent) || percent < 0 || percent > 100) {
    throw new Error("Percent paid off must be a whole number from 0 to 100.");
  }
  return percent;
}

/**
 * @param {unknown} value
 * @returns {number}
 */
function optionalCredits(value) {
  if (value === "" || value === null || value === undefined) return 0;
  const credits = Number(value);
  if (!Number.isInteger(credits) || credits < 0) {
    throw new Error("Additional pre-paid credits must be a whole number.");
  }
  if (credits > 1e15) throw new Error("Additional pre-paid credits is too large.");
  return credits;
}

/**
 * Round to the nearest whole credit.
 * @param {number} value
 * @returns {number}
 */
function roundCredit(value) {
  return Math.round(value + Number.EPSILON);
}

/**
 * @param {unknown} value
 * @param {string} label
 * @returns {number}
 */
function requiredMoney(value, label) {
  if (value === "" || value === null || value === undefined) throw new Error(`${label} is required.`);
  const amount = assertFiniteMoney(value);
  if (amount < 0) throw new Error(`${label} cannot be negative.`);
  return amount;
}

/**
 * @param {unknown} value
 * @param {string} label
 * @returns {number}
 */
function requiredCount(value, label) {
  if (value === "" || value === null || value === undefined) throw new Error(`${label} is required.`);
  const count = Number(value);
  if (!Number.isInteger(count) || count < 0) throw new Error(`${label} must be a whole number.`);
  if (count > 1_000_000) throw new Error(`${label} is too large.`);
  return count;
}
