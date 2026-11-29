import { buildAnchor } from "../calendar.mjs";
import {
  ACTOR_CURRENCY,
  PLAYER_ACCOUNT_FIELDS,
  assertCanMoveActor,
  findActor,
  isShipActor,
  signedFinanceAmount
} from "../actors.mjs";
import { assertId, createId } from "../ids.mjs";
import { assertFiniteMoney } from "../money.mjs";
import { canManageActorAccount, isActorAccount } from "../permissions.mjs";
import { postSigned } from "./transactions.mjs";
import { assertAccess, assertText, playerFieldLabel, requireAccount, requireGM } from "./validation.mjs";

/**
 * @param {ChronicleState} state
 * @param {User} user
 * @param {object} data
 * @returns {Promise<MutationResult>}
 */
export async function createAccount(state, user, data) {
  requireGM(user);
  const id = data.id ? assertId(data.id, "Account id") : createId("acct");
  if (state.accounts.some((account) => account.id === id)) {
    throw new Error(`Account ${id} already exists.`);
  }
  const account = {
    id,
    name: assertText(data.name, "Account name", 80),
    balance: data.balance === undefined || data.balance === "" ? 0 : assertFiniteMoney(data.balance),
    currencyName: assertText(data.currencyName || "Credits", "Currency", 40),
    access: assertAccess(data.access),
    kind: "bank",
    actorId: ""
  };
  state.accounts.push(account);
  const transactions = [];
  if (account.balance !== 0) {
    const opening = account.balance;
    account.balance = 0;
    transactions.push(await postSigned(state, user, {
      accountId: account.id,
      description: "Opening balance",
      signedAmount: opening,
      rejectOverdraft: false
    }));
  }
  return { transactions, account };
}

/**
 * Link a Traveller. Cash stays on the actor. Pension and other income deposit at year end.
 * Mortgage and living costs withdraw at the end of each 28-day period.
 * @param {ChronicleState} state
 * @param {User} user
 * @param {object} data
 * @returns {MutationResult}
 */
export function createPlayerAccount(state, user, data) {
  const actorId = assertId(data.actorId, "Traveller");
  const actor = findActor(actorId);
  if (!actor || actor.type !== "traveller") throw new Error("Choose a Traveller.");
  assertCanMoveActor(user, actor);
  if (state.accounts.some((account) => account.kind === "player" && account.actorId === actorId)) {
    throw new Error(`${actor.name} already has a player account.`);
  }
  const account = {
    id: data.id ? assertId(data.id, "Account id") : createId("pacct"),
    name: actor.name,
    balance: 0,
    currencyName: ACTOR_CURRENCY,
    access: "player",
    kind: "player",
    actorId
  };
  if (state.accounts.some((existing) => existing.id === account.id)) {
    throw new Error(`Account ${account.id} already exists.`);
  }
  state.accounts.push(account);
  for (const spec of PLAYER_ACCOUNT_FIELDS) {
    const anchor = buildAnchor({
      intervalType: spec.intervalType,
      intervalValue: 1,
      dueDay: spec.intervalType === "month" ? 28 : null,
      chargeNow: false
    });
    state.recurringCosts.push({
      id: createId("cost"),
      description: playerFieldLabel(spec.field),
      amount: signedFinanceAmount(actor.system?.finance, spec.field),
      intervalValue: 1,
      intervalType: spec.intervalType,
      anchorDay: anchor.anchorDay,
      anchorTimestamp: anchor.anchorTimestamp,
      lastTriggeredDate: "",
      lastTriggeredTimestamp: null,
      sourceAccountId: account.id,
      enabled: true,
      actorField: spec.field,
      operatingKey: "",
      shipActorId: "",
      totalPayments: 0,
      paymentsMade: 0
    });
  }
  return { transactions: [], account };
}

/**
 * Link a spacecraft or blueprint ship. The balance is the cargo bay cash.
 * @param {ChronicleState} state
 * @param {User} user
 * @param {object} data
 * @returns {MutationResult}
 */
export function createShipAccount(state, user, data) {
  const actorId = assertId(data.actorId, "Ship");
  const actor = findActor(actorId);
  if (!isShipActor(actor)) throw new Error("Choose a spacecraft or blueprint ship.");
  assertCanMoveActor(user, actor);
  if (state.accounts.some((account) => account.kind === "ship" && account.actorId === actorId)) {
    throw new Error(`${actor.name} already has a ship account.`);
  }
  const account = {
    id: data.id ? assertId(data.id, "Account id") : createId("sacct"),
    name: actor.name,
    balance: 0,
    currencyName: ACTOR_CURRENCY,
    access: "ship",
    kind: "ship",
    actorId
  };
  if (state.accounts.some((existing) => existing.id === account.id)) {
    throw new Error(`Account ${account.id} already exists.`);
  }
  state.accounts.push(account);
  return { transactions: [], account };
}

/**
 * @param {ChronicleState} state
 * @param {User} user
 * @param {object} data
 * @returns {MutationResult}
 */
export function updateAccount(state, user, data) {
  const account = requireAccount(state, data.accountId);
  if (isActorAccount(account)) {
    if (!canManageActorAccount(user, account)) throw new Error("You cannot change that account.");
    if (data.name !== undefined) account.name = assertText(data.name, "Account name", 80);
    return { transactions: [], account };
  }
  requireGM(user);
  if (data.name !== undefined) account.name = assertText(data.name, "Account name", 80);
  if (data.currencyName !== undefined) account.currencyName = assertText(data.currencyName, "Currency", 40);
  if (data.access !== undefined) account.access = assertAccess(data.access);
  return { transactions: [], account };
}

/**
 * @param {ChronicleState} state
 * @param {User} user
 * @param {object} data
 * @returns {Promise<MutationResult>}
 */
export async function deleteAccount(state, user, data) {
  const account = requireAccount(state, data.accountId);
  if (isActorAccount(account)) {
    if (!canManageActorAccount(user, account)) throw new Error("You cannot change that account.");
    state.recurringCosts = state.recurringCosts.filter((cost) => !(cost.sourceAccountId === account.id && cost.actorField));
  } else {
    requireGM(user);
  }
  if (state.recurringCosts.some((cost) => cost.sourceAccountId === account.id)) {
    throw new Error("Remove the recurring costs that use this account first.");
  }
  const transactions = [];
  if (!isActorAccount(account) && account.balance !== 0) {
    transactions.push(await postSigned(state, user, {
      accountId: account.id,
      description: `Closed ${account.name}`,
      signedAmount: -account.balance,
      rejectOverdraft: false
    }));
  }
  state.accounts = state.accounts.filter((candidate) => candidate.id !== account.id);
  return { transactions, account };
}
