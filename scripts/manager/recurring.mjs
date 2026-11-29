import { buildAnchor, currentTimestamp, formatTimestamp, latestDueTimestamp, nextOccurrence } from "../calendar.mjs";
import { MAX_OCCURRENCES_PER_COST } from "../constants.mjs";
import { findActor, isShipActor, signedFinanceAmount } from "../actors.mjs";
import { assertId, createId } from "../ids.mjs";
import { assertPositiveAmount, roundMoney } from "../money.mjs";
import { isActorAccount, isPlayerAccount } from "../permissions.mjs";
import { SHIP_OPERATING_KEYS, shipOperatingAmounts, shipOperatingDescription } from "../operating-costs.mjs";
import { recurringChat } from "./chat.mjs";
import { postSigned } from "./transactions.mjs";
import { assertIntervalType, assertIntervalValue, assertPaymentCount, assertText, operatingLabel,
  playerFieldLabel, requireAccount, requireCost, requireGM } from "./validation.mjs";

/**
 * @param {ChronicleState} state
 * @param {User} user
 * @param {object} data
 * @returns {Promise<MutationResult>}
 */
export async function createRecurring(state, user, data) {
  requireGM(user);
  const source = requireAccount(state, data.sourceAccountId ?? data.accountId);
  const intervalType = assertIntervalType(data.intervalType);
  const intervalValue = assertIntervalValue(
    data.intervalValue === undefined || data.intervalValue === "" ? 1 : data.intervalValue
  );
  const totalPayments = assertPaymentCount(data.totalPayments, "Number of payments");
  const paymentsMade = assertPaymentCount(data.paymentsMade, "Payments made");
  if (totalPayments > 0 && paymentsMade >= totalPayments) {
    throw new Error("Payments made must be less than the number of payments.");
  }
  const direction = data.direction === "income" ? 1 : -1;
  const amount = roundMoney(direction * assertPositiveAmount(data.amount));
  const anchor = buildAnchor({
    intervalType,
    intervalValue,
    dueDay: data.dueDay === "" || data.dueDay === undefined ? null : Number(data.dueDay),
    chargeNow: Boolean(data.chargeNow)
  });
  const cost = {
    id: data.id ? assertId(data.id, "Recurring cost id") : createId("cost"),
    description: assertText(data.description, "Description", 200),
    amount,
    intervalValue,
    intervalType,
    anchorDay: anchor.anchorDay,
    anchorTimestamp: anchor.anchorTimestamp,
    lastTriggeredDate: "",
    lastTriggeredTimestamp: null,
    sourceAccountId: source.id,
    enabled: data.enabled !== false && data.enabled !== "false",
    actorField: "",
    operatingKey: "",
    shipActorId: "",
    totalPayments,
    paymentsMade
  };
  if (state.recurringCosts.some((existing) => existing.id === cost.id)) {
    throw new Error(`Recurring cost ${cost.id} already exists.`);
  }
  state.recurringCosts.push(cost);
  const processed = await processRecurring(state, user, { manual: false, onlyId: cost.id });
  return {
    transactions: processed.transactions,
    recurringBatches: processed.recurringBatches,
    chatHtml: processed.chatHtml,
    cost
  };
}

/**
 * Create or update the four monthly ship operating withdrawals for one ship on an account.
 * A later run replaces the calculator costs for that ship on that account and leaves other costs alone.
 * @param {ChronicleState} state
 * @param {User} user
 * @param {object} data
 * @returns {Promise<MutationResult>}
 */
export async function createShipOperatingCosts(state, user, data) {
  requireGM(user);
  const source = requireAccount(state, data.sourceAccountId);
  const shipActorId = assertId(data.shipActorId, "Ship");
  const ship = findActor(shipActorId);
  if (!isShipActor(ship)) throw new Error("Choose a spacecraft or blueprint ship.");
  const amounts = shipOperatingAmounts(data);
  const lines = [];
  const createdIds = [];
  let touched = false;
  for (const key of SHIP_OPERATING_KEYS) {
    const magnitude = amounts[key];
    const matches = state.recurringCosts.filter(
      (cost) => cost.sourceAccountId === source.id && cost.operatingKey === key && cost.shipActorId === ship.id
    );
    if (!(magnitude > 0)) {
      if (matches.length) {
        const drop = new Set(matches);
        state.recurringCosts = state.recurringCosts.filter((cost) => !drop.has(cost));
        touched = true;
      }
      continue;
    }
    const description = shipOperatingDescription(ship.name, operatingLabel(key));
    const amount = roundMoney(-magnitude);
    const [existing, ...extra] = matches;
    if (extra.length) {
      const drop = new Set(extra);
      state.recurringCosts = state.recurringCosts.filter((cost) => !drop.has(cost));
      touched = true;
    }
    if (existing) {
      existing.description = description;
      existing.amount = amount;
      touched = true;
      lines.push({ key, description, amount: magnitude });
      continue;
    }
    const anchor = buildAnchor({
      intervalType: "month",
      intervalValue: 1,
      dueDay: 28,
      chargeNow: false
    });
    const cost = {
      id: createId("cost"),
      description,
      amount,
      intervalValue: 1,
      intervalType: "month",
      anchorDay: anchor.anchorDay,
      anchorTimestamp: anchor.anchorTimestamp,
      lastTriggeredDate: "",
      lastTriggeredTimestamp: null,
      sourceAccountId: source.id,
      enabled: true,
      actorField: "",
      operatingKey: key,
      shipActorId: ship.id,
      totalPayments: 0,
      paymentsMade: 0
    };
    state.recurringCosts.push(cost);
    createdIds.push(cost.id);
    touched = true;
    lines.push({ key, description, amount: magnitude });
  }
  if (!touched) throw new Error("These inputs produce no charges.");
  const transactions = [];
  const recurringBatches = [];
  const warnings = [];
  let chatHtml = "";
  for (const id of createdIds) {
    const processed = await processRecurring(state, user, { manual: false, onlyId: id });
    transactions.push(...processed.transactions);
    recurringBatches.push(...processed.recurringBatches);
    warnings.push(...processed.warnings);
    if (processed.chatHtml) chatHtml += processed.chatHtml;
  }
  return { transactions, recurringBatches, warnings, chatHtml, accountName: source.name, shipName: ship.name, lines };
}

/**
 * @param {ChronicleState} state
 * @param {User} user
 * @param {object} data
 * @returns {MutationResult}
 */
export function updateRecurring(state, user, data) {
  requireGM(user);
  const cost = requireCost(state, data.costId ?? data.id);
  if (cost.actorField) throw new Error(`${cost.description} follows the Traveller.`);
  if (data.description !== undefined) cost.description = assertText(data.description, "Description", 200);
  if (data.amount !== undefined || data.direction !== undefined) {
    const direction = data.direction === "income" || (data.direction === undefined && cost.amount > 0) ? 1 : -1;
    const magnitude = data.amount === undefined ? Math.abs(cost.amount) : assertPositiveAmount(data.amount);
    cost.amount = roundMoney(direction * magnitude);
  }
  if (data.intervalValue !== undefined) cost.intervalValue = assertIntervalValue(data.intervalValue);
  if (data.intervalType !== undefined) cost.intervalType = assertIntervalType(data.intervalType);
  const nextAccountId = data.sourceAccountId ?? data.accountId;
  if (nextAccountId !== undefined) {
    cost.sourceAccountId = requireAccount(state, nextAccountId).id;
  }
  if (data.enabled !== undefined) cost.enabled = Boolean(data.enabled) && data.enabled !== "false";
  if (data.totalPayments !== undefined) cost.totalPayments = assertPaymentCount(data.totalPayments, "Number of payments");
  if (data.paymentsMade !== undefined) cost.paymentsMade = assertPaymentCount(data.paymentsMade, "Payments made");
  if (data.dueDay !== undefined && data.dueDay !== "") {
    cost.anchorDay = Math.min(27, Math.max(0, Math.trunc(Number(data.dueDay)) - 1));
  }
  if (data.resetSchedule) {
    const anchor = buildAnchor({
      intervalType: cost.intervalType,
      intervalValue: cost.intervalValue,
      dueDay: cost.anchorDay + 1,
      chargeNow: false
    });
    cost.anchorDay = anchor.anchorDay;
    cost.anchorTimestamp = anchor.anchorTimestamp;
    cost.lastTriggeredDate = "";
    cost.lastTriggeredTimestamp = null;
  }
  if (cost.totalPayments > 0 && cost.paymentsMade >= cost.totalPayments) {
    state.recurringCosts = state.recurringCosts.filter((candidate) => candidate.id !== cost.id);
    return { transactions: [], cost, removed: true };
  }
  return { transactions: [], cost };
}

/**
 * @param {ChronicleState} state
 * @param {User} user
 * @param {object} data
 * @returns {MutationResult}
 */
export function deleteRecurring(state, user, data) {
  requireGM(user);
  const cost = requireCost(state, data.costId);
  if (cost.actorField) throw new Error(`${cost.description} follows the Traveller.`);
  state.recurringCosts = state.recurringCosts.filter((candidate) => candidate.id !== cost.id);
  return { transactions: [], cost };
}

/**
 * @param {ChronicleState} state
 * @param {User} user
 * @param {{ manual?: boolean, onlyId?: string }} options
 * @returns {Promise<MutationResult>}
 */
export async function processRecurring(state, user, options) {
  const now = currentTimestamp();
  const transactions = [];
  const recurringBatches = [];
  const warnings = [];
  let truncated = false;
  let scheduleChanged = syncActorAccountNames(state);
  const completedIds = new Set();

  for (const cost of state.recurringCosts) {
    if (!cost.enabled) continue;
    if (options.onlyId && cost.id !== options.onlyId) continue;
    if (!Number.isFinite(cost.anchorTimestamp)) continue;
    const account = state.accounts.find((candidate) => candidate.id === cost.sourceAccountId);
    if (!account) {
      warnings.push(`${cost.description} has no account.`);
      continue;
    }

    try {
      const outcome = await processSingleCost(state, user, cost, account, now);
      if (outcome.warning) warnings.push(outcome.warning);
      if (outcome.scheduleChanged) scheduleChanged = true;
      if (outcome.completed) completedIds.add(cost.id);
      if (outcome.truncated) truncated = true;
      if (outcome.posted.length) {
        transactions.push(...outcome.posted);
        recurringBatches.push({ cost: { ...cost }, transactions: outcome.posted });
      }
    } catch (error) {
      warnings.push(`${cost.description}: ${error.message}`);
    }
  }

  if (completedIds.size) {
    state.recurringCosts = state.recurringCosts.filter((cost) => !completedIds.has(cost.id));
  }

  return {
    changed: transactions.length > 0 || scheduleChanged,
    transactions,
    recurringBatches,
    truncated,
    warnings,
    chatHtml: transactions.length ? recurringChat(transactions, state, truncated) : ""
  };
}

/**
 * @param {ChronicleState} state
 * @returns {boolean}
 */
function syncActorAccountNames(state) {
  let changed = false;
  for (const account of state.accounts) {
    if (!isActorAccount(account)) continue;
    const actor = findActor(account.actorId);
    if (actor && actor.name && actor.name !== account.name) {
      account.name = actor.name;
      changed = true;
    }
  }
  return changed;
}

/**
 * @param {ChronicleState} state
 * @param {User} user
 * @param {RecurringCost} cost
 * @param {Account} account
 * @param {number} now
 */
async function processSingleCost(state, user, cost, account, now) {
  let scheduleChanged = false;
  let skipAmount = false;
  if (cost.actorField) {
    const actor = isPlayerAccount(account) ? findActor(account.actorId) : null;
    if (!actor) {
      return { posted: [], scheduleChanged: false, completed: false, truncated: false, warning: `${cost.description} has no Traveller.` };
    }
    cost.description = playerFieldLabel(cost.actorField);
    cost.amount = signedFinanceAmount(actor.system?.finance, cost.actorField);
    skipAmount = cost.amount === 0;
  }
  if (!(cost.lastTriggeredTimestamp >= cost.anchorTimestamp)) {
    if (cost.lastTriggeredTimestamp) {
      cost.lastTriggeredTimestamp = null;
      cost.lastTriggeredDate = "";
      scheduleChanged = true;
    }
  }
  if (skipAmount) {
    const latest = latestDueTimestamp(cost.anchorTimestamp, now, cost);
    if (latest && latest !== cost.lastTriggeredTimestamp) {
      cost.lastTriggeredTimestamp = latest;
      cost.lastTriggeredDate = formatTimestamp(latest);
      scheduleChanged = true;
    }
    return { posted: [], scheduleChanged, completed: false, truncated: false };
  }
  if (isPaymentLimitReached(cost)) {
    return { posted: [], scheduleChanged: true, completed: true, truncated: false };
  }

  const posted = [];
  let cursor = cost.lastTriggeredTimestamp;
  let guard = 0;
  while (guard < MAX_OCCURRENCES_PER_COST) {
    if (isPaymentLimitReached(cost)) break;
    const dueTimestamp = cursor === null || cursor === undefined
      ? cost.anchorTimestamp
      : nextOccurrence(cursor, cost).timestamp;
    if (!(dueTimestamp <= now)) break;
    if (cursor !== null && cursor !== undefined && !(dueTimestamp > cursor)) {
      throw new Error("the next due date did not move forward");
    }
    const dateDisplay = formatTimestamp(dueTimestamp);
    const entry = await postSigned(state, user, {
      accountId: account.id,
      description: cost.description,
      signedAmount: roundMoney(cost.amount),
      rejectOverdraft: false,
      recurringCostId: cost.id,
      timestamp: dueTimestamp,
      dateDisplay
    });
    posted.push(entry);
    cost.paymentsMade = (cost.paymentsMade || 0) + 1;
    cost.lastTriggeredTimestamp = dueTimestamp;
    cost.lastTriggeredDate = dateDisplay;
    cursor = dueTimestamp;
    guard += 1;
    if (isPaymentLimitReached(cost)) break;
  }

  const completed = isPaymentLimitReached(cost);
  if (completed) scheduleChanged = true;
  let truncated = false;
  if (!completed && guard >= MAX_OCCURRENCES_PER_COST) {
    const overdue = cursor === null
      ? cost.anchorTimestamp <= now
      : nextOccurrence(cursor, cost).timestamp <= now;
    if (overdue) truncated = true;
  }
  return { posted, scheduleChanged, completed, truncated };
}

/**
 * @param {RecurringCost} cost
 * @returns {boolean}
 */
function isPaymentLimitReached(cost) {
  return cost.totalPayments > 0 && (cost.paymentsMade || 0) >= cost.totalPayments;
}
