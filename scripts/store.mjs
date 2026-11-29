import { SCHEMA_VERSION, SETTING_DATA, MODULE_ID } from "./constants.mjs";

/**
 * @returns {ChronicleState}
 */
export function blankState() {
  return {
    meta: {
      lastUpdated: 0,
      schemaVersion: SCHEMA_VERSION
    },
    accounts: [],
    ledger: [],
    recurringCosts: []
  };
}

/**
 * @returns {ChronicleState}
 */
export function readState() {
  return readStored(game.settings.get(MODULE_ID, SETTING_DATA)).state;
}

/**
 * @param {ChronicleState} state
 * @returns {Promise<ChronicleState>}
 */
export async function writeState(state) {
  const next = normalizeState(state).state;
  next.meta.lastUpdated = Math.floor(Date.now() / 1000);
  next.meta.schemaVersion = SCHEMA_VERSION;
  await game.settings.set(MODULE_ID, SETTING_DATA, JSON.stringify(next));
  return next;
}

/**
 * Accept the JSON string stored in the world setting, or an already parsed object.
 * Keeping the setting as a string avoids Foundry merging arrays inside Object settings.
 * @param {unknown} raw
 * @returns {{ state: ChronicleState, changed: boolean }}
 */
export function readStored(raw) {
  if (typeof raw === "string") {
    if (!raw.trim()) return { state: blankState(), changed: true };
    try {
      return normalizeState(JSON.parse(raw));
    } catch {
      return { state: blankState(), changed: true };
    }
  }
  return normalizeState(raw);
}

/**
 * @param {unknown} raw
 * @returns {{ state: ChronicleState, changed: boolean }}
 */
export function normalizeState(raw) {
  const source = raw && typeof raw === "object" ? raw : {};
  const state = blankState();
  let changed = !raw || typeof raw !== "object";

  const meta = source.meta && typeof source.meta === "object" ? source.meta : {};
  state.meta.lastUpdated = Number.isFinite(Number(meta.lastUpdated)) ? Number(meta.lastUpdated) : 0;
  state.meta.schemaVersion = SCHEMA_VERSION;
  if (meta.schemaVersion !== SCHEMA_VERSION) changed = true;

  const accounts = Array.isArray(source.accounts) ? source.accounts : [];
  if (!Array.isArray(source.accounts)) changed = true;
  for (const account of accounts) {
    if (!account || typeof account !== "object") {
      changed = true;
      continue;
    }
    const kind = account.kind === "player" || account.kind === "ship" ? account.kind : "bank";
    const actorId = kind === "bank" ? "" : String(account.actorId ?? "");
    const access = kind === "player"
      ? "player"
      : kind === "ship"
        ? "ship"
        : ["gm", "view", "transact"].includes(account.access) ? account.access : "view";
    const currencyName = kind === "bank" ? String(account.currencyName ?? "Credits") : "Credits";
    if (account.kind !== kind || account.actorId !== actorId || account.access !== access || account.currencyName !== currencyName) {
      changed = true;
    }
    state.accounts.push({
      id: String(account.id ?? ""),
      name: String(account.name ?? "Account"),
      balance: Number.isFinite(Number(account.balance)) ? Number(account.balance) : 0,
      currencyName,
      access,
      kind,
      actorId
    });
  }

  const ledger = Array.isArray(source.ledger) ? source.ledger : [];
  if (!Array.isArray(source.ledger)) changed = true;
  for (const entry of ledger) {
    if (!entry || typeof entry !== "object") {
      changed = true;
      continue;
    }
    state.ledger.push({ ...entry });
  }

  const costs = Array.isArray(source.recurringCosts) ? source.recurringCosts : [];
  if (!Array.isArray(source.recurringCosts)) changed = true;
  for (const cost of costs) {
    if (!cost || typeof cost !== "object") {
      changed = true;
      continue;
    }
    const intervalType = ["day", "week", "month", "year"].includes(cost.intervalType) ? cost.intervalType : "month";
    const actorField = ["pension", "otherIncome", "mortgage", "livingCosts"].includes(cost.actorField)
      ? cost.actorField
      : "";
    const operatingKey = ["mortgage", "maintenance", "lifeSupport", "crewSupplies"].includes(cost.operatingKey)
      ? cost.operatingKey
      : "";
    const shipActorId = operatingKey ? String(cost.shipActorId ?? "") : "";
    const totalPayments = nonNegativeInt(cost.totalPayments);
    const paymentsMade = nonNegativeInt(cost.paymentsMade);
    state.recurringCosts.push({
      id: String(cost.id ?? ""),
      description: String(cost.description ?? ""),
      amount: Number.isFinite(Number(cost.amount)) ? Number(cost.amount) : 0,
      intervalValue: Number.isFinite(Number(cost.intervalValue)) ? Math.trunc(Number(cost.intervalValue)) : 1,
      intervalType,
      anchorDay: Number.isFinite(Number(cost.anchorDay)) ? Math.trunc(Number(cost.anchorDay)) : 0,
      anchorTimestamp: Number.isFinite(Number(cost.anchorTimestamp)) ? Number(cost.anchorTimestamp) : null,
      lastTriggeredDate: String(cost.lastTriggeredDate ?? ""),
      lastTriggeredTimestamp: optionalTimestamp(cost.lastTriggeredTimestamp),
      sourceAccountId: String(cost.sourceAccountId ?? ""),
      enabled: cost.enabled !== false,
      actorField,
      operatingKey,
      shipActorId,
      totalPayments,
      paymentsMade
    });
    const triggered = optionalTimestamp(cost.lastTriggeredTimestamp);
    if (cost.intervalType !== intervalType || cost.enabled === undefined || cost.actorField !== actorField) changed = true;
    if (cost.operatingKey && cost.operatingKey !== operatingKey) changed = true;
    if ((cost.shipActorId ?? "") !== shipActorId) changed = true;
    if ((cost.totalPayments ?? 0) !== totalPayments || (cost.paymentsMade ?? 0) !== paymentsMade) changed = true;
    if ((cost.lastTriggeredTimestamp ?? null) !== triggered) changed = true;
  }

  return { state, changed };
}

/**
 * @param {ChronicleState} state
 * @param {number} limit
 */
/**
 * A missing trigger must stay missing. Number(null) is 0, which would bill from the start of time.
 * @param {unknown} value
 * @returns {number | null}
 */
function optionalTimestamp(value) {
  if (value === null || value === undefined || value === "") return null;
  const number = Number(value);
  return Number.isFinite(number) && number > 0 ? number : null;
}

/**
 * @param {unknown} value
 * @returns {number}
 */
function nonNegativeInt(value) {
  if (value === null || value === undefined || value === "") return 0;
  const count = Number(value);
  return Number.isFinite(count) && count >= 0 ? Math.trunc(count) : 0;
}

export function trimLedger(state, limit) {
  const cap = Math.max(1, Math.trunc(limit) || 500);
  if (state.ledger.length > cap) {
    state.ledger.splice(0, state.ledger.length - cap);
  }
}
