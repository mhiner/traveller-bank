import { SOCKET_NAME } from "./constants.mjs";
import { createId } from "./ids.mjs";
import { execute } from "./manager.mjs";
import { isResponsibleGM } from "./authority.mjs";

const pending = new Map();

/**
 * Run a mutation on the primary GM. Other clients send a socket request and
 * wait for that GM to validate it and write the world setting.
 * @param {string} action
 * @param {object} [data]
 * @returns {Promise<MutationResult>}
 */
export async function call(action, data = {}) {
  if (isResponsibleGM()) return execute(action, data, game.user);
  if (!game.users.activeGM) {
    throw new Error("A GM must be connected before Koko's Traveller Bank can record that.");
  }
  return callRemote(action, data);
}

/**
 * @param {string} action
 * @param {object} data
 * @returns {Promise<MutationResult>}
 */
function callRemote(action, data) {
  const requestId = createId("req");
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      pending.delete(requestId);
      reject(new Error("The primary GM did not answer. Wait a moment after loading, then try again."));
    }, 12000);
    pending.set(requestId, { resolve, reject, timer });
    game.socket.emit(SOCKET_NAME, { requestId, action, data });
  });
}

/**
 * Register the listener that every client uses. Requests are handled only by
 * the primary GM. The sender id is the one Foundry's server appends; the payload
 * is not trusted for identity.
 */
export function registerSocket() {
  game.socket.on(SOCKET_NAME, (...args) => {
    const payload = args[0];
    if (!payload || typeof payload !== "object") return;
    const senderId = extractSenderId(args);
    if (payload.response) {
      resolvePending(payload, senderId);
      return;
    }
    if (!isResponsibleGM()) return;
    handleRequest(payload, senderId);
  });
}

/**
 * @param {unknown[]} args
 * @returns {string | null}
 */
function extractSenderId(args) {
  for (let index = args.length - 1; index >= 1; index -= 1) {
    const value = args[index];
    if (typeof value === "string" && game.users.get(value)) return value;
  }
  return null;
}

/**
 * @param {object} payload
 * @param {string | null} senderId
 */
function resolvePending(payload, senderId) {
  const waiter = pending.get(payload.requestId);
  if (!waiter) return;
  const sender = senderId ? game.users.get(senderId) : null;
  if (!sender?.isGM) return;
  clearTimeout(waiter.timer);
  pending.delete(payload.requestId);
  if (payload.ok) waiter.resolve(payload.result);
  else waiter.reject(new Error(payload.error || "Koko's Traveller Bank rejected that request."));
}

/**
 * @param {object} payload
 * @param {string | null} senderId
 */
async function handleRequest(payload, senderId) {
  if (typeof payload.requestId !== "string") return;
  const sender = senderId ? game.users.get(senderId) : null;
  let response;
  if (!sender) {
    response = { ok: false, error: "Koko's Traveller Bank could not verify who sent that request." };
  } else {
    try {
      response = { ok: true, result: await execute(payload.action, payload.data ?? {}, sender) };
    } catch (error) {
      response = { ok: false, error: error.message || "Request failed." };
    }
  }
  game.socket.emit(SOCKET_NAME, { response: true, requestId: payload.requestId, ...response });
}
