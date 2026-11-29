import { MODULE_ID } from "../constants.mjs";
import { formatMoney, roundMoney } from "../money.mjs";

/**
 * @param {LedgerEntry[]} transactions
 * @param {ChronicleState} state
 * @param {boolean} truncated
 * @returns {string}
 */
export function recurringChat(transactions, state, truncated) {
  const mode = game.settings.get(MODULE_ID, "recurringChat");
  if (mode === "none") return "";
  const lines = transactions.length > 12
    ? summarizeCharges(transactions, state)
    : transactions.map((entry) => chargeLine(entry, state));
  const warning = truncated
    ? "<p>Some later charges were left unposted because the time jump was too large. Advance time again to continue.</p>"
    : "";
  return `<p><strong>Koko's Traveller Bank</strong> posted recurring entries.</p><ul>${lines.join("")}</ul>${warning}`;
}

/**
 * @param {string} html
 * @returns {Promise<void>}
 */
export async function postChat(html) {
  const mode = game.settings.get(MODULE_ID, "recurringChat");
  if (!html || mode === "none") return;
  const message = {
    content: html,
    speaker: { alias: "Koko's Traveller Bank" }
  };
  if (mode === "gm") message.whisper = game.users.filter((user) => user.isGM).map((user) => user.id);
  await ChatMessage.create(message);
}

/**
 * @param {LedgerEntry} entry
 * @param {ChronicleState} state
 * @returns {string}
 */
function chargeLine(entry, state) {
  const account = state.accounts.find((candidate) => candidate.id === entry.targetAccountId);
  const sign = entry.type === "withdraw" ? "−" : "+";
  const currency = account?.currencyName ?? "";
  return `<li>${escapeHtml(entry.dateDisplay)} — ${escapeHtml(entry.description)}: ${sign}${escapeHtml(formatMoney(entry.amount))} ${escapeHtml(currency)} (${escapeHtml(account?.name ?? entry.targetAccountId)}) → ${escapeHtml(formatMoney(entry.postTransactionBalance))}</li>`;
}

/**
 * @param {LedgerEntry[]} transactions
 * @param {ChronicleState} state
 * @returns {string[]}
 */
function summarizeCharges(transactions, state) {
  const groups = new Map();
  for (const entry of transactions) {
    const key = `${entry.recurringCostId ?? entry.description}:${entry.targetAccountId}`;
    const group = groups.get(key) ?? { entry, count: 0, total: 0 };
    group.count += 1;
    group.total = roundMoney(group.total + (entry.type === "withdraw" ? -entry.amount : entry.amount));
    group.entry = entry;
    groups.set(key, group);
  }
  return [...groups.values()].map((group) => {
    const account = state.accounts.find((candidate) => candidate.id === group.entry.targetAccountId);
    const sign = group.total < 0 ? "−" : "+";
    return `<li>${escapeHtml(group.entry.description)} × ${group.count}: ${sign}${escapeHtml(formatMoney(Math.abs(group.total)))} ${escapeHtml(account?.currencyName ?? "")} (${escapeHtml(account?.name ?? group.entry.targetAccountId)}) → ${escapeHtml(formatMoney(group.entry.postTransactionBalance))}</li>`;
  });
}

/**
 * @param {unknown} value
 * @returns {string}
 */
function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}
