import { currentTimestamp, formatTimestamp } from "../calendar.mjs";
import {
  ACTOR_CURRENCY,
  TRAVELLER_ACTOR_TYPE,
  actorIdFromParty,
  adjustActorCash,
  canonicalActorId,
  findActor,
  isActorPartyId,
  isShipActor
} from "../actors.mjs";
import { createId } from "../ids.mjs";
import { assertFiniteMoney, assertPositiveAmount, roundMoney } from "../money.mjs";
import { canManageActorAccount, canMoveParty, canTransact, isActorAccount, isShipAccount } from "../permissions.mjs";
import { trimLedger } from "../store.mjs";
import { assertText, ledgerLimit, playerTransactionsEnabled, requireAccount, requireGM } from "./validation.mjs";

/**
 * @param {ChronicleState} state
 * @param {User} user
 * @param {{ accountId: string, description: string, signedAmount: number, rejectOverdraft?: boolean, recurringCostId?: string, counterpartyAccountId?: string, timestamp?: number, dateDisplay?: string, actorChanges?: { actor: Actor, previous: number }[], allowUnownedDeposit?: boolean }} request
 * @returns {Promise<LedgerEntry>}
 */
export async function postSigned(state, user, request) {
  const account = requireAccount(state, request.accountId);
  if (isActorAccount(account)) return postPlayerSigned(state, user, account, request);
  if (!canTransact(user, account, { playerTransactions: playerTransactionsEnabled() })) {
    throw new Error(`You cannot move funds in ${account.name}.`);
  }
  const signedAmount = roundMoney(request.signedAmount);
  if (signedAmount === 0) throw new Error("Amount must be greater than zero.");
  if (signedAmount < 0 && request.rejectOverdraft && roundMoney(account.balance + signedAmount) < 0) {
    throw new Error(`${account.name} does not have enough ${account.currencyName}.`);
  }
  account.balance = roundMoney(account.balance + signedAmount);
  const timestamp = request.timestamp ?? currentTimestamp();
  const entry = {
    id: createId("trans"),
    timestamp,
    dateDisplay: request.dateDisplay ?? formatTimestamp(timestamp),
    description: assertText(request.description, "Description", 200),
    amount: Math.abs(signedAmount),
    type: signedAmount >= 0 ? "deposit" : "withdraw",
    targetAccountId: account.id,
    postTransactionBalance: account.balance,
    userId: user.id,
    userName: user.name
  };
  if (request.recurringCostId) entry.recurringCostId = request.recurringCostId;
  if (request.counterpartyAccountId) entry.counterpartyAccountId = request.counterpartyAccountId;
  state.ledger.push(entry);
  trimLedger(state, ledgerLimit());
  return entry;
}

/**
 * Deposit, withdraw, or transfer. A party is a bank, player, or ship account.
 * Actor cash is system.finance.cash.
 * @param {ChronicleState} state
 * @param {User} user
 * @param {object} data
 * @returns {Promise<MutationResult>}
 */
export async function moveFunds(state, user, data) {
  const direction = data.direction;
  const amount = assertPositiveAmount(data.amount);
  const description = assertText(data.description, "Description", 200);
  const request = applyShipTarget(state, { ...data, direction, amount, description });
  if (direction === "transfer") return transfer(state, user, request);
  if (direction !== "deposit" && direction !== "withdraw") {
    throw new Error("Choose a direction.");
  }
  const party = describeParty(state, request.accountId || request.sourceAccountId, "Account");
  assertPartyAccess(user, party, "source", direction);
  const actorChanges = [];
  try {
    const entry = await applyParty(state, user, {
      party,
      description,
      signedAmount: direction === "deposit" ? amount : -amount,
      rejectOverdraft: direction === "withdraw" && (!user.isGM || data.rejectOverdraft === true),
      actorChanges
    });
    return { transactions: [entry] };
  } catch (error) {
    await revertActorCash(actorChanges);
    throw error;
  }
}

/**
 * @param {ChronicleState} state
 * @param {User} user
 * @param {object} data
 * @returns {Promise<MutationResult>}
 */
export async function setBalance(state, user, data) {
  requireGM(user);
  const account = requireAccount(state, data.accountId);
  const nextBalance = assertFiniteMoney(data.balance);
  const current = isActorAccount(account)
    ? Number(findActor(account.actorId)?.system?.finance?.cash) || 0
    : account.balance;
  const delta = roundMoney(nextBalance - current);
  if (delta === 0) throw new Error("The balance is already that amount.");
  const entry = await postSigned(state, user, {
    accountId: account.id,
    description: assertText(data.description || "Balance adjustment", "Description", 200),
    signedAmount: delta,
    rejectOverdraft: false
  });
  return { transactions: [entry] };
}

/**
 * Actor-backed account cash lives on the actor. Owners can withdraw. Any transfer may deposit.
 * @param {ChronicleState} state
 * @param {User} user
 * @param {Account} account
 * @param {object} request
 * @returns {Promise<LedgerEntry>}
 */
async function postPlayerSigned(state, user, account, request) {
  const actor = findActor(account.actorId);
  const linked = isShipAccount(account) ? isShipActor(actor) : actor?.type === "traveller";
  if (!actor || !linked) {
    throw new Error(isShipAccount(account) ? "That ship could not be found." : "That Traveller could not be found.");
  }
  const signedAmount = roundMoney(request.signedAmount);
  const depositing = signedAmount > 0;
  const allowed = (depositing && request.allowUnownedDeposit) || canManageActorAccount(user, account);
  if (!allowed) {
    if (isShipAccount(account) && !depositing && !user?.isGM) {
      throw new Error(`Only an owner of ${actor.name} can withdraw from that ship.`);
    }
    throw new Error(`You cannot move funds in ${actor.name}.`);
  }
  if (signedAmount === 0) throw new Error("Amount must be greater than zero.");
  const previous = Number(actor.system?.finance?.cash) || 0;
  const updated = await adjustActorCash(account.actorId, signedAmount, {
    rejectOverdraft: request.rejectOverdraft,
    name: actor.name
  });
  request.actorChanges?.push({ actor, previous });
  account.name = updated.name;
  return pushLedger(state, user, {
    description: request.description,
    signedAmount,
    targetAccountId: account.id,
    postTransactionBalance: updated.balance,
    counterpartyAccountId: request.counterpartyAccountId,
    timestamp: request.timestamp,
    dateDisplay: request.dateDisplay,
    recurringCostId: request.recurringCostId
  });
}

/**
 * @param {ChronicleState} state
 * @param {User} user
 * @param {object} data
 * @returns {Promise<MutationResult>}
 */
async function transfer(state, user, data) {
  const amount = data.amount ?? assertPositiveAmount(data.amount);
  const description = data.description ?? assertText(data.description, "Description", 200);
  const sourceId = String(data.sourceAccountId || data.accountId || "").trim();
  const targetId = String(data.targetAccountId || "").trim();
  if (!targetId) throw new Error("Choose a destination account.");
  if (sourceId === targetId) throw new Error("Choose two different accounts.");
  const source = describeParty(state, sourceId, "Account");
  const target = describeParty(state, targetId, "Destination account");
  if (source.currencyName !== target.currencyName) {
    throw new Error("Transfers have to use the same currency.");
  }
  assertPartyAccess(user, source, "source", "transfer");
  assertPartyAccess(user, target, "destination", "transfer");
  const timestamp = currentTimestamp();
  const dateDisplay = formatTimestamp(timestamp);
  /** @type {{ actor: Actor, previous: number }[]} */
  const actorChanges = [];
  try {
    const withdrawal = await applyParty(state, user, {
      party: source,
      description,
      signedAmount: -amount,
      rejectOverdraft: !user.isGM || data.rejectOverdraft === true,
      counterpartyAccountId: target.id,
      timestamp,
      dateDisplay,
      actorChanges
    });
    const deposit = await applyParty(state, user, {
      party: target,
      description,
      signedAmount: amount,
      counterpartyAccountId: source.id,
      timestamp,
      dateDisplay,
      actorChanges,
      allowUnownedDeposit: target.kind === "player" || target.kind === "ship"
    });
    return { transactions: [withdrawal, deposit] };
  } catch (error) {
    await revertActorCash(actorChanges);
    throw error;
  }
}

/**
 * @param {{ actor: Actor, previous: number }[]} actorChanges
 */
async function revertActorCash(actorChanges) {
  for (const change of [...actorChanges].reverse()) {
    await change.actor.update({ "system.finance.cash": change.previous });
  }
}

/**
 * A ship actor id, including an unlinked token, is the ship's account.
 * It is never the player's current character.
 * @param {ChronicleState} state
 * @param {object} data
 * @returns {object}
 */
function applyShipTarget(state, data) {
  const shipActorId = String(data.shipActorId ?? "").trim();
  if (!shipActorId || data.direction === "transfer") return data;
  const actorId = canonicalActorId(shipActorId);
  const actor = findActor(actorId);
  if (!actor || !isShipActor(actor)) throw new Error("Choose a spacecraft or blueprint ship.");
  const ship = state.accounts.find((account) => account.kind === "ship" && account.actorId === actor.id);
  if (!ship) throw new Error(`${actor.name} has no ship account.`);
  return { ...data, accountId: ship.id, sourceAccountId: ship.id };
}

/**
 * Account id, actor party id, or raw actor id. Ship actors resolve to the ship account.
 * @param {ChronicleState} state
 * @param {string} partyId
 * @returns {string}
 */
function resolveLinkedAccount(state, partyId) {
  const id = String(partyId ?? "").trim();
  if (!id) return id;
  if (state.accounts.some((account) => account.id === id)) return id;
  const actorId = canonicalActorId(isActorPartyId(id) ? actorIdFromParty(id) : id);
  const actor = findActor(actorId);
  if (actor && isShipActor(actor)) {
    const ship = state.accounts.find((account) => account.kind === "ship" && account.actorId === actor.id);
    if (!ship) throw new Error(`${actor.name} has no ship account.`);
    return ship.id;
  }
  const ship = state.accounts.find((account) => account.kind === "ship" && account.actorId === actorId);
  if (ship) return ship.id;
  if (isActorPartyId(id) || actor?.type === TRAVELLER_ACTOR_TYPE) {
    const player = state.accounts.find((account) => account.kind === "player" && account.actorId === (actor?.id || actorId));
    if (!player) throw new Error("That Traveller has no player account.");
    return player.id;
  }
  return id;
}

function describeParty(state, partyId, label) {
  let id = String(partyId ?? "").trim();
  if (!id) throw new Error(`Choose an ${label.toLowerCase()}.`);
  id = resolveLinkedAccount(state, id);
  const account = requireAccount(state, id);
  if (isActorAccount(account)) {
    const actor = findActor(account.actorId);
    const ship = isShipAccount(account);
    const linked = ship ? isShipActor(actor) : actor?.type === "traveller";
    if (!actor || !linked) {
      throw new Error(ship ? "That ship could not be found." : "That Traveller could not be found.");
    }
    return {
      id: account.id,
      kind: ship ? "ship" : "player",
      name: actor.name,
      currencyName: ACTOR_CURRENCY,
      actor,
      actorId: account.actorId,
      account
    };
  }
  return {
    id: account.id,
    kind: "account",
    name: account.name,
    currencyName: account.currencyName,
    access: account.access,
    account
  };
}

/**
 * @param {User} user
 * @param {object} party
 * @param {"source" | "destination"} role
 */
function assertPartyAccess(user, party, role, direction) {
  const account = party.account ?? party;
  if (canMoveParty(user, account, role, { playerTransactions: playerTransactionsEnabled() })) return;
  if (isShipAccount(account) && !user?.isGM && direction !== "deposit") {
    throw new Error(`Only an owner of ${party.name} can withdraw from that ship.`);
  }
  throw new Error(`You cannot move funds in ${party.name}.`);
}

/**
 * @param {ChronicleState} state
 * @param {User} user
 * @param {object} request
 * @returns {Promise<LedgerEntry>}
 */
async function applyParty(state, user, request) {
  return postSigned(state, user, {
    accountId: request.party.id,
    description: request.description,
    signedAmount: request.signedAmount,
    rejectOverdraft: request.rejectOverdraft,
    counterpartyAccountId: request.counterpartyAccountId,
    timestamp: request.timestamp,
    dateDisplay: request.dateDisplay,
    actorChanges: request.actorChanges,
    allowUnownedDeposit: request.allowUnownedDeposit
  });
}

/**
 * @param {ChronicleState} state
 * @param {User} user
 * @param {object} request
 * @returns {LedgerEntry}
 */
function pushLedger(state, user, request) {
  const signedAmount = roundMoney(request.signedAmount);
  const timestamp = request.timestamp ?? currentTimestamp();
  const entry = {
    id: createId("trans"),
    timestamp,
    dateDisplay: request.dateDisplay ?? formatTimestamp(timestamp),
    description: request.description,
    amount: Math.abs(signedAmount),
    type: signedAmount >= 0 ? "deposit" : "withdraw",
    targetAccountId: request.targetAccountId,
    postTransactionBalance: request.postTransactionBalance,
    userId: user.id,
    userName: user.name
  };
  if (request.counterpartyAccountId) entry.counterpartyAccountId = request.counterpartyAccountId;
  if (request.recurringCostId) entry.recurringCostId = request.recurringCostId;
  state.ledger.push(entry);
  trimLedger(state, ledgerLimit());
  return entry;
}
