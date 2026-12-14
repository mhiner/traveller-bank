import { call } from "./gateway.mjs";
import { canViewAccount, presentAccount } from "./permissions.mjs";
import { readState } from "./store.mjs";

/** @type {() => void} */
let openLedger = () => {
  throw new Error("Koko's Traveller Bank is still loading.");
};

/**
 * @param {() => void} opener
 */
export function registerUi(opener) {
  openLedger = opener;
}

/**
 * Public API. Player calls are forwarded to the primary GM, who is the only
 * client that writes the world setting.
 */
export const kokosTravellerBank = {
  /**
   * @param {string} accountId
   * @param {string} description
   * @param {number} amount
   * @returns {Promise<LedgerEntry>}
   */
  async deposit(accountId, description, amount) {
    const result = await call("deposit", { accountId, description, amount });
    return result.transactions[0];
  },

  /**
   * @param {string} accountId
   * @param {string} description
   * @param {number} amount Positive magnitude. The ledger records type "withdraw".
   * @returns {Promise<LedgerEntry>}
   */
  async withdraw(accountId, description, amount) {
    const result = await call("withdraw", { accountId, description, amount });
    return result.transactions[0];
  },

  /**
   * Deposit, withdraw, or transfer funds in a single call.
   * `shipActorId` on a deposit or withdrawal posts to that ship's account, not the caller's character.
   * @param {{
   *   direction: "deposit" | "withdraw" | "transfer",
   *   accountId?: string,
   *   sourceAccountId?: string,
   *   targetAccountId?: string,
   *   shipActorId?: string,
   *   description: string,
   *   amount: number,
   *   rejectOverdraft?: boolean
   * }} data
   * @returns {Promise<LedgerEntry[]>}
   */
  async moveFunds(data) {
    const result = await call("transact", data);
    return result.transactions;
  },

  /**
   * @param {string} sourceAccountId
   * @param {string} targetAccountId
   * @param {string} description
   * @param {number} amount
   * @returns {Promise<LedgerEntry[]>}
   */
  async transfer(sourceAccountId, targetAccountId, description, amount) {
    const result = await call("transfer", { sourceAccountId, targetAccountId, description, amount });
    return result.transactions;
  },

  /**
   * @param {object} data
   * @returns {Promise<Account>}
   */
  async createAccount(data) {
    const result = await call("createAccount", data);
    return result.account;
  },

  /**
   * @param {string} actorId
   * @returns {Promise<Account>}
   */
  async createPlayerAccount(actorId) {
    const result = await call("createPlayerAccount", { actorId });
    return result.account;
  },

  /**
   * @param {string} actorId
   * @returns {Promise<Account>}
   */
  async createShipAccount(actorId) {
    const result = await call("createShipAccount", { actorId });
    return result.account;
  },

  /**
   * @param {object} data
   * @returns {Promise<Account>}
   */
  async updateAccount(data) {
    const result = await call("updateAccount", data);
    return result.account;
  },

  /**
   * @param {string} accountId
   * @returns {Promise<void>}
   */
  async deleteAccount(accountId) {
    await call("deleteAccount", { accountId });
  },

  /**
   * @param {object} data
   * @returns {Promise<{ cost: RecurringCost, transactions: LedgerEntry[] }>}
   */
  async createRecurringCost(data) {
    const result = await call("createRecurring", data);
    return { cost: result.cost, transactions: result.transactions };
  },

  /**
   * Monthly mortgage, maintenance, life support, and crew supplies for one ship on an account.
   * @param {{ sourceAccountId: string, shipActorId: string, shipCost: number, percentPaidOff?: number, prepaidCredits?: number, staterooms: number, crew: number }} data
   * @returns {Promise<{ lines: { key: string, description: string, amount: number }[], transactions: LedgerEntry[], accountName: string, shipName: string }>}
   */
  async createShipOperatingCosts(data) {
    const result = await call("createShipOperatingCosts", data);
    return {
      lines: result.lines,
      transactions: result.transactions,
      accountName: result.accountName,
      shipName: result.shipName
    };
  },

  /**
   * @param {object} data
   * @returns {Promise<RecurringCost>}
   */
  async updateRecurringCost(data) {
    const result = await call("updateRecurring", data);
    return result.cost;
  },

  /**
   * @param {string} costId
   * @returns {Promise<void>}
   */
  async deleteRecurringCost(costId) {
    await call("deleteRecurring", { costId });
  },

  /**
   * Post every recurring cost whose due date is current or earlier.
   * @returns {Promise<LedgerEntry[]>}
   */
  async processRecurringCosts() {
    const result = await call("processRecurring", {});
    return result.transactions;
  },

  /**
   * @param {string} accountId
   * @returns {Account | null}
   */
  getAccount(accountId) {
    const account = readState().accounts.find((entry) => entry.id === accountId) ?? null;
    return presentAccount(account, game.user);
  },

  /**
   * Accounts visible to the current user, with live cash on player and ship accounts.
   * @returns {Account[]}
   */
  getAccounts() {
    return readState().accounts
      .filter((account) => canViewAccount(game.user, account))
      .map((account) => presentAccount(account, game.user));
  },

  /**
   * Read one recurring cost by id if its account is visible to the current user.
   * @param {string} costId
   * @returns {RecurringCost | null}
   */
  getRecurringCost(costId) {
    const id = String(costId ?? "").trim();
    if (!id) return null;
    const state = readState();
    const cost = state.recurringCosts.find((entry) => entry.id === id);
    if (!cost) return null;
    const account = state.accounts.find((entry) => entry.id === cost.sourceAccountId);
    if (!account || !canViewAccount(game.user, account)) return null;
    return { ...cost };
  },

  /**
   * Find recurring costs visible to the current user by account and/or description.
   * Account filters accept an account id (`sourceAccountId`/`accountId`), linked actor id (`actorId`),
   * or a flexible `account` string matching account id, actor id, or account name.
   * Description accepts a string (case-insensitive substring by default, or exact with `exact: true`) or RegExp.
   * @param {{
   *   account?: string,
   *   accountId?: string,
   *   sourceAccountId?: string,
   *   actorId?: string,
   *   description?: string | RegExp,
   *   exact?: boolean,
   *   enabled?: boolean
   * }} [query]
   * @returns {RecurringCost[]}
   */
  findRecurringCosts(query = {}) {
    return queryRecurringCosts(readState(), game.user, query);
  },

  /**
   * Clone of the world data. Players can already read the world setting;
   * writes still go through the primary GM.
   * @returns {ChronicleState}
   */
  getData() {
    return readState();
  },

  open() {
    openLedger();
  }
};

/**
 * Filter recurring costs visible to `user` by optional account and description criteria.
 * @param {ChronicleState} state
 * @param {{ isGM?: boolean }} user
 * @param {{
 *   account?: string,
 *   accountId?: string,
 *   sourceAccountId?: string,
 *   actorId?: string,
 *   description?: string | RegExp,
 *   exact?: boolean,
 *   enabled?: boolean
 * }} [query]
 * @returns {RecurringCost[]}
 */
export function queryRecurringCosts(state, user, query = {}) {
  const visible = state.accounts
    .filter((account) => canViewAccount(user, account))
    .map((account) => presentAccount(account, user));
  const allowedIds = filterAccountIds(visible, query);
  const desc = query?.description;
  const hasDesc = desc !== undefined && desc !== null && (desc instanceof RegExp || String(desc).trim() !== "");
  const needle = hasDesc && !(desc instanceof RegExp) ? String(desc).trim().toLowerCase() : "";
  const exact = query?.exact === true;

  return state.recurringCosts
    .filter((cost) => allowedIds.has(cost.sourceAccountId))
    .filter((cost) => {
      if (typeof query?.enabled === "boolean" && (cost.enabled !== false) !== query.enabled) {
        return false;
      }
      if (!hasDesc) return true;
      const text = String(cost.description ?? "");
      if (desc instanceof RegExp) return desc.test(text);
      return exact ? text.trim().toLowerCase() === needle : text.toLowerCase().includes(needle);
    })
    .map((cost) => ({ ...cost }));
}

/**
 * @param {Account[]} visible
 * @param {object} query
 * @returns {Set<string>}
 */
function filterAccountIds(visible, query) {
  let candidates = visible;
  const explicitId = query?.sourceAccountId ?? query?.accountId;
  if (explicitId !== undefined && explicitId !== null && String(explicitId).trim() !== "") {
    const id = String(explicitId).trim();
    candidates = candidates.filter((account) => account.id === id);
  }
  if (query?.actorId !== undefined && query?.actorId !== null && String(query.actorId).trim() !== "") {
    const actorId = String(query.actorId).trim();
    candidates = candidates.filter((account) => account.actorId === actorId);
  }
  if (query?.account !== undefined && query?.account !== null && String(query.account).trim() !== "") {
    const ref = String(query.account).trim();
    const refLower = ref.toLowerCase();
    candidates = candidates.filter((account) => (
      account.id === ref
      || (account.actorId && account.actorId === ref)
      || String(account.name ?? "").trim().toLowerCase() === refLower
    ));
  }
  return new Set(candidates.map((account) => account.id));
}
