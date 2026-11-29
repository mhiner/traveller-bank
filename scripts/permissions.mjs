import { findActor, readTravellerFinance, userOwnsActor } from "./actors.mjs";

/**
 * @param {{ kind?: string } | null | undefined} account
 * @returns {boolean}
 */
export function isPlayerAccount(account) {
  return account?.kind === "player";
}

/**
 * @param {{ kind?: string } | null | undefined} account
 * @returns {boolean}
 */
export function isShipAccount(account) {
  return account?.kind === "ship";
}

/**
 * Player and ship accounts keep their balance on an actor.
 * @param {{ kind?: string } | null | undefined} account
 * @returns {boolean}
 */
export function isActorAccount(account) {
  return isPlayerAccount(account) || isShipAccount(account);
}

/**
 * @param {{ isGM?: boolean }} user
 * @param {{ access?: string, kind?: string, actorId?: string }} account
 * @param {{ playerTransactions?: boolean }} options
 * @returns {boolean}
 */
export function canTransact(user, account, options) {
  if (isActorAccount(account)) return canManageActorAccount(user, account);
  if (user?.isGM) return true;
  if (!options?.playerTransactions) return false;
  return account?.access === "transact";
}

/**
 * Owners and the GM can see a player account. Other players only meet it as a transfer destination.
 * @param {{ isGM?: boolean }} user
 * @param {{ access?: string, kind?: string, actorId?: string }} account
 * @returns {boolean}
 */
export function canViewAccount(user, account) {
  if (isActorAccount(account)) return canManageActorAccount(user, account);
  if (user?.isGM) return true;
  return account?.access === "view" || account?.access === "transact";
}

/**
 * @param {{ isGM?: boolean }} user
 * @param {{ kind?: string, actorId?: string }} account
 * @returns {boolean}
 */
export function canManagePlayerAccount(user, account) {
  return isPlayerAccount(account) && canManageActorAccount(user, account);
}

/**
 * Owners and the GM can see and withdraw. Access follows ownership of the actor.
 * @param {{ isGM?: boolean }} user
 * @param {{ kind?: string, actorId?: string }} account
 * @returns {boolean}
 */
export function canManageActorAccount(user, account) {
  if (!isActorAccount(account)) return false;
  if (user?.isGM) return true;
  return userOwnsActor(user, findActor(account.actorId));
}

/**
 * Withdrawals and direct deposits stay with the owner. A transfer may land on any player account.
 * @param {{ isGM?: boolean }} user
 * @param {{ kind?: string, actorId?: string, access?: string }} account
 * @param {"source" | "destination"} role
 * @param {{ playerTransactions?: boolean }} options
 * @returns {boolean}
 */
export function canMoveParty(user, account, role, options) {
  if (isActorAccount(account) && role === "destination") return true;
  if (isActorAccount(account)) return canManageActorAccount(user, account);
  return canTransact(user, account, options);
}

/**
 * Live cash for someone allowed to see the Traveller. Everyone else gets the stored name and no balance.
 * @param {object | null | undefined} account
 * @param {{ isGM?: boolean }} user
 * @returns {object | null}
 */
export function presentAccount(account, user) {
  if (!account) return null;
  if (!isActorAccount(account)) return { ...account };
  if (!canViewAccount(user, account)) return { ...account, balance: null };
  const live = readTravellerFinance(account.actorId);
  return {
    ...account,
    name: live.name || account.name,
    balance: live.cash
  };
}
