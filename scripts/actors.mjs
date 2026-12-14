import { roundMoney } from "./money.mjs";

/** Party ids for Traveller actors, distinct from bank account ids. */
export const ACTOR_ID_PREFIX = "actor_";

/** Mongoose Traveller actor type whose cash is system.finance.cash. */
export const TRAVELLER_ACTOR_TYPE = "traveller";

/** Official Mongoose spacecraft. Cargo bay cash is system.finance.cash. */
export const SHIP_ACTOR_TYPES = ["spacecraft"];

/**
 * @param {{ type?: string } | null | undefined} actor
 * @returns {boolean}
 */
export function isShipActor(actor) {
  return SHIP_ACTOR_TYPES.includes(actor?.type);
}

/**
 * World actor id for a ship or Traveller.
 * An unlinked token has its own actor id; the ship account is stored on the base actor.
 * @param {string | { id?: string, isToken?: boolean, token?: { actorId?: string } } | null | undefined} actorOrId
 * @returns {string}
 */
export function canonicalActorId(actorOrId) {
  if (actorOrId && typeof actorOrId === "object") {
    if (actorOrId.isToken && actorOrId.token?.actorId) return String(actorOrId.token.actorId);
    return String(actorOrId.id ?? "");
  }
  const id = String(actorOrId ?? "");
  const actor = findActor(id);
  if (actor?.isToken && actor.token?.actorId) return String(actor.token.actorId);
  const tokens = globalThis.canvas?.tokens?.placeables ?? [];
  for (const token of tokens) {
    if (token?.actor?.id === id && token.actorId) return String(token.actorId);
  }
  return id;
}

export const ACTOR_CURRENCY = "Credits";

/** Finance fields a player account bills from the Traveller. */
export const PLAYER_ACCOUNT_FIELDS = [
  { field: "pension", income: true, intervalType: "year" },
  { field: "otherIncome", income: true, intervalType: "year" },
  { field: "mortgage", income: false, intervalType: "month" },
  { field: "livingCosts", income: false, intervalType: "month" }
];

/**
 * @param {unknown} finance
 * @param {string} field
 * @returns {number}
 */
export function financeMagnitude(finance, field) {
  const value = Number(finance?.[field]);
  if (!Number.isFinite(value) || value <= 0) return 0;
  return roundMoney(value);
}

/**
 * Signed charge for a player-account field. Income is positive. Zero means skip.
 * @param {unknown} finance
 * @param {string} field
 * @returns {number}
 */
export function signedFinanceAmount(finance, field) {
  const spec = PLAYER_ACCOUNT_FIELDS.find((item) => item.field === field);
  if (!spec) return 0;
  const magnitude = financeMagnitude(finance, field);
  return spec.income ? magnitude : roundMoney(-magnitude);
}

/**
 * @param {unknown} id
 * @returns {boolean}
 */
export function isActorPartyId(id) {
  return String(id ?? "").startsWith(ACTOR_ID_PREFIX);
}

/**
 * @param {string} partyId
 * @returns {string}
 */
export function actorIdFromParty(partyId) {
  return String(partyId).slice(ACTOR_ID_PREFIX.length);
}

/**
 * @param {string} actorId
 * @returns {string}
 */
export function partyIdForActor(actorId) {
  return `${ACTOR_ID_PREFIX}${actorId}`;
}

/**
 * @param {unknown} current
 * @param {number} signedAmount
 * @param {{ rejectOverdraft?: boolean, name: string }} options
 * @returns {number}
 */
export function nextCash(current, signedAmount, options) {
  const next = roundMoney((Number(current) || 0) + signedAmount);
  if (signedAmount < 0 && options.rejectOverdraft && next < 0) {
    throw new Error(`${options.name} does not have enough Credits.`);
  }
  return next;
}

/**
 * Travellers this user owns. A GM owns every Traveller for this check.
 * @param {{ isGM?: boolean, id?: string }} user
 * @returns {{ id: string, name: string }[]}
 */
export function listOwnedTravellers(user) {
  const collection = globalThis.game?.actors;
  const actors = collection?.contents ?? collection ?? [];
  return [...actors]
    .filter((actor) => actor?.type === TRAVELLER_ACTOR_TYPE && userOwnsActor(user, actor))
    .map((actor) => ({ id: actor.id, name: actor.name }))
    .sort((left, right) => left.name.localeCompare(right.name));
}

/**
 * Spacecraft this user owns. A GM owns every ship for this check.
 * @param {{ isGM?: boolean, id?: string }} user
 * @returns {{ id: string, name: string }[]}
 */
export function listOwnedShips(user) {
  const collection = globalThis.game?.actors;
  const actors = collection?.contents ?? collection ?? [];
  return [...actors]
    .filter((actor) => isShipActor(actor) && userOwnsActor(user, actor))
    .map((actor) => ({ id: actor.id, name: actor.name }))
    .sort((left, right) => left.name.localeCompare(right.name));
}

/**
 * Purchase price and stateroom count used to pre-fill the operating-cost calculator.
 * `system.spacecraft.cost` is megacredits. Attached breakaway hulls, including nested
 * hulls, are added in. A detached hull stays out. The same hull is counted once per copy.
 * @param {object | null | undefined} actor
 * @param {(id: string) => object | null} [lookup]
 * @returns {{ shipCost: number, staterooms: number }}
 */
export function shipOperatingDefaults(actor, lookup = findActor) {
  return {
    shipCost: combinedHullCredits(actor, lookup, new Set()),
    staterooms: combinedStaterooms(actor, lookup, new Set())
  };
}

/**
 * @param {string} actorId
 * @returns {{ actor: Actor | null, name: string, cash: number, finance: object }}
 */
export function readTravellerFinance(actorId) {
  const actor = findActor(actorId);
  const finance = actor?.system?.finance ?? {};
  return {
    actor,
    name: actor?.name || "",
    cash: Number(finance.cash) || 0,
    finance
  };
}

export function canSeeActorParty(user, partyId) {
  if (!isActorPartyId(partyId)) return false;
  const actor = findActor(actorIdFromParty(partyId));
  return canSeeActor(user, actor);
}

/**
 * @param {{ isGM?: boolean, id?: string }} user
 * @param {{ testUserPermission?: Function } | null | undefined} actor
 * @returns {boolean}
 */
export function userOwnsActor(user, actor) {
  return canMoveActor(user, actor);
}

export function assertCanMoveActor(user, actor) {
  if (canMoveActor(user, actor)) return;
  throw new Error(`You cannot move funds for ${actor?.name || "that actor"}.`);
}

/**
 * @param {string} actorId
 * @param {number} signedAmount
 * @param {{ rejectOverdraft?: boolean }} options
 * @returns {Promise<{ name: string, balance: number, currencyName: string }>}
 */
export async function adjustActorCash(actorId, signedAmount, options) {
  const actor = findActor(actorId);
  if (!actor || (actor.type !== TRAVELLER_ACTOR_TYPE && !isShipActor(actor))) {
    throw new Error("That actor could not be found.");
  }
  const next = nextCash(actor.system?.finance?.cash, signedAmount, {
    rejectOverdraft: options.rejectOverdraft,
    name: actor.name
  });
  await actor.update({ "system.finance.cash": next });
  return { name: actor.name, balance: next, currencyName: ACTOR_CURRENCY };
}

/**
 * @param {string} actorId
 * @returns {Actor | null}
 */
export function findActor(actorId) {
  const collection = globalThis.game?.actors;
  if (!collection) return null;
  if (typeof collection.get === "function") return collection.get(actorId) ?? null;
  return [...collection].find((actor) => actor.id === actorId) ?? null;
}

/**
 * @param {{ isGM?: boolean }} user
 * @param {{ isOwner?: boolean, testUserPermission?: Function } | null | undefined} actor
 * @returns {boolean}
 */
function canSeeActor(user, actor) {
  if (!actor) return false;
  if (user?.isGM) return true;
  if (user?.id && user.id === globalThis.game?.user?.id && actor.isOwner) return true;
  return hasPermission(actor, user, "OBSERVER", 2);
}

/**
 * Ownership is checked for the requesting user. On the primary GM client,
 * actor.isOwner describes the GM, so it cannot stand in for the sender.
 * @param {{ isGM?: boolean, id?: string }} user
 * @param {{ testUserPermission?: Function } | null | undefined} actor
 * @returns {boolean}
 */
function canMoveActor(user, actor) {
  if (!actor) return false;
  if (user?.isGM) return true;
  return hasPermission(actor, user, "OWNER", 3);
}

/**
 * Megacredits on this hull, as credits. A missing or negative price is zero.
 * @param {object | null | undefined} actor
 * @returns {number}
 */
function hullCredits(actor) {
  const megacredits = Number(actor?.system?.spacecraft?.cost);
  if (!Number.isFinite(megacredits) || megacredits <= 0) return 0;
  return Math.round(megacredits * 1_000_000);
}

/**
 * @param {unknown} entry
 * @returns {boolean}
 */
function breakawayAttached(entry) {
  if (entry == null || entry === false || entry === 0) return false;
  if (typeof entry !== "object") return true;
  return entry.attached !== false;
}

/**
 * @param {unknown} entry
 * @returns {number}
 */
function breakawayCopies(entry) {
  const quantity = Number(entry && typeof entry === "object" ? entry.quantity : 1);
  if (!Number.isFinite(quantity)) return 1;
  return Math.max(1, Math.round(quantity));
}

/**
 * @param {object | null | undefined} actor
 * @param {(id: string) => object | null} lookup
 * @param {Set<string>} seen
 * @returns {number}
 */
function combinedHullCredits(actor, lookup, seen) {
  const id = String(actor?.id ?? "");
  if (!id || seen.has(id)) return 0;
  seen.add(id);
  let total = hullCredits(actor);
  const bay = actor?.system?.breakawayBay;
  if (!bay || typeof bay !== "object") return total;
  for (const [childId, entry] of Object.entries(bay)) {
    if (!breakawayAttached(entry) || seen.has(childId)) continue;
    const child = lookup(childId);
    if (!isShipActor(child)) continue;
    total += combinedHullCredits(child, lookup, seen) * breakawayCopies(entry);
  }
  return total;
}

/**
 * Staterooms on this hull and its attached breakaway hulls.
 * The rating is the room count. A rating of 0 is a bench or other accommodation, not a room.
 * Pieces copied onto the parent from a joined hull are skipped, because that hull is counted itself.
 * A hand-built ship with no rating stores the count in quantity.
 * @param {object | null | undefined} actor
 * @param {(id: string) => object | null} lookup
 * @param {Set<string>} seen
 * @returns {number}
 */
function combinedStaterooms(actor, lookup, seen) {
  const id = String(actor?.id ?? "");
  if (!id || seen.has(id)) return 0;
  seen.add(id);
  let total = stateroomsOn(actor);
  const bay = actor?.system?.breakawayBay;
  if (!bay || typeof bay !== "object") return total;
  for (const [childId, entry] of Object.entries(bay)) {
    if (!breakawayAttached(entry) || seen.has(childId)) continue;
    const child = lookup(childId);
    if (!isShipActor(child)) continue;
    total += combinedStaterooms(child, lookup, seen) * breakawayCopies(entry);
  }
  return total;
}

/**
 * @param {object | null | undefined} actor
 * @returns {number}
 */
function stateroomsOn(actor) {
  const items = actor?.items;
  const list = Array.isArray(items) ? items : items?.contents ?? (items ? [...items] : []);
  let total = 0;
  for (const item of list) {
    if (item?.type !== "hardware" || item.system?.hardware?.system !== "stateroom") continue;
    if (isBreakawayCopy(item)) continue;
    total += stateroomCopies(item.system.hardware.rating, item.system.quantity);
  }
  return total;
}

/**
 * A joined hull's accommodation, already copied onto the parent.
 * The rooms are counted on the hull actor instead.
 * @param {object} item
 * @returns {boolean}
 */
function isBreakawayCopy(item) {
  const key = String(item?.flags?.["traveller-blueprint"]?.key ?? "");
  return key.startsWith("breakaway:") || key.includes(":breakaway:");
}

/**
 * @param {unknown} rating
 * @param {unknown} quantity
 * @returns {number}
 */
function stateroomCopies(rating, quantity) {
  const rooms = Number(rating);
  if (Number.isInteger(rooms) && rooms <= 0) return 0;
  const copies = wholeCount(quantity);
  const roomCount = wholeCount(rating);
  if (roomCount && copies) return roomCount * copies;
  return roomCount || copies;
}

/**
 * @param {unknown} value
 * @returns {number}
 */
function wholeCount(value) {
  const count = Number(value);
  if (!Number.isInteger(count) || count <= 0) return 0;
  return count;
}

/**
 * @param {{ testUserPermission?: Function }} actor
 * @param {{ id?: string }} user
 * @param {string} role
 * @param {number} level
 * @returns {boolean}
 */
function hasPermission(actor, user, role, level) {
  if (typeof actor.testUserPermission !== "function") return false;
  const numeric = globalThis.CONST?.DOCUMENT_OWNERSHIP_LEVELS?.[role] ?? level;
  try {
    if (actor.testUserPermission(user, role)) return true;
  } catch {
    // Some worlds only accept the numeric ownership level.
  }
  return Boolean(actor.testUserPermission(user, numeric));
}
