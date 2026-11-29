const MONEY_SCALE = 100;
const MONEY_LIMIT = 1e15;

/**
 * @param {unknown} value
 * @returns {number}
 */
export function roundMoney(value) {
  const amount = Number(value);
  if (!Number.isFinite(amount)) {
    throw new Error("Amount must be a finite number.");
  }
  return Math.round((amount + Number.EPSILON) * MONEY_SCALE) / MONEY_SCALE;
}

/**
 * Magnitude of a player or GM transaction. Direction is chosen by the caller.
 * @param {unknown} value
 * @returns {number}
 */
export function assertPositiveAmount(value) {
  const amount = roundMoney(value);
  if (amount <= 0) {
    throw new Error("Amount must be greater than zero.");
  }
  if (amount > MONEY_LIMIT) {
    throw new Error("Amount is too large.");
  }
  return amount;
}

/**
 * @param {unknown} value
 * @returns {number}
 */
export function assertFiniteMoney(value) {
  const amount = roundMoney(value);
  if (Math.abs(amount) > MONEY_LIMIT) {
    throw new Error("Amount is too large.");
  }
  return amount;
}

/**
 * @param {number} value
 * @returns {string}
 */
export function formatMoney(value) {
  return roundMoney(value).toLocaleString(undefined, { maximumFractionDigits: 2 });
}
