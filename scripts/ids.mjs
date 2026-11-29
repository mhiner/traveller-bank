/**
 * @param {string} prefix
 * @returns {string}
 */
export function createId(prefix) {
  const bytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
  return `${prefix}_${hex}`;
}

/**
 * Accept generated ids and the short labels used by macros (`acct_party_fund`).
 * @param {unknown} value
 * @param {string} label
 * @returns {string}
 */
export function assertId(value, label) {
  const id = String(value ?? "").trim();
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(id)) {
    throw new Error(`${label} must be 1-64 letters, numbers, underscores, or hyphens.`);
  }
  return id;
}
