import { HOOK_RECURRING, HOOK_TRANSACTION, MODULE_ID, SETTING_DATA } from "./constants.mjs";
import { createAccount, createPlayerAccount, createShipAccount, deleteAccount, updateAccount } from "./manager/accounts.mjs";
import { postChat } from "./manager/chat.mjs";
import { createRecurring, createShipOperatingCosts, deleteRecurring, processRecurring, updateRecurring } from "./manager/recurring.mjs";
import { moveFunds, setBalance } from "./manager/transactions.mjs";
import { readState, readStored, writeState } from "./store.mjs";

let queue = Promise.resolve();

/**
 * Serialize every balance mutation. Hook listeners run after the write so a
 * listener that awaits the public API cannot deadlock this queue.
 * @template T
 * @param {() => Promise<T>} task
 * @returns {Promise<T>}
 */
function enqueue(task) {
  const run = queue.then(task, task);
  queue = run.then(() => undefined, () => undefined);
  return run;
}

/**
 * @param {string} action
 * @param {object} data
 * @param {User} user
 * @returns {Promise<MutationResult>}
 */
export function execute(action, data, user) {
  switch (action) {
    case "deposit":
    case "withdraw":
    case "transfer":
    case "transact":
      return commit((state) => moveFunds(state, user, action === "transact" ? data : { ...data, direction: action }));
    case "setBalance":
      return commit((state) => setBalance(state, user, data));
    case "createAccount":
      return commit((state) => createAccount(state, user, data));
    case "createPlayerAccount":
      return commit((state) => createPlayerAccount(state, user, data));
    case "createShipAccount":
      return commit((state) => createShipAccount(state, user, data));
    case "updateAccount":
      return commit((state) => updateAccount(state, user, data));
    case "deleteAccount":
      return commit((state) => deleteAccount(state, user, data));
    case "createRecurring":
      return commit((state) => createRecurring(state, user, data));
    case "createShipOperatingCosts":
      return commit((state) => createShipOperatingCosts(state, user, data));
    case "updateRecurring":
      return commit((state) => updateRecurring(state, user, data));
    case "deleteRecurring":
      return commit((state) => deleteRecurring(state, user, data));
    case "processRecurring":
      return commit((state) => processRecurring(state, user, { manual: true }));
    default:
      return Promise.reject(new Error("Unknown Koko's Traveller Bank action."));
  }
}

/**
 * Called from the calendar hook. Posts every cost whose due date is now in the past.
 * @returns {Promise<MutationResult>}
 */
export function processRecurringForClock() {
  return commit((state) => processRecurring(state, game.user, { manual: false }));
}

/**
 * Persist normalization once the primary GM is ready, without posting charges.
 * @returns {Promise<void>}
 */
export function repairState() {
  return enqueue(async () => {
    const { state, changed } = readStored(game.settings.get(MODULE_ID, SETTING_DATA));
    if (changed) await writeState(state);
  });
}

/**
 * @param {(state: ChronicleState) => MutationResult | Promise<MutationResult>} mutator
 * @returns {Promise<MutationResult>}
 */
async function commit(mutator) {
  const outcome = await enqueue(async () => {
    const state = readState();
    const result = await mutator(state);
    if (result.changed !== false) await writeState(state);
    return result;
  });
  for (const entry of outcome.transactions ?? []) {
    Hooks.callAll(HOOK_TRANSACTION, { ...entry });
  }
  for (const batch of outcome.recurringBatches ?? []) {
    Hooks.callAll(HOOK_RECURRING, {
      cost: { ...batch.cost },
      transactions: batch.transactions.map((entry) => ({ ...entry }))
    });
  }
  reportWarnings(outcome.warnings);
  if (outcome.chatHtml) await postChat(outcome.chatHtml);
  return outcome;
}

const seenWarnings = new Set();

/**
 * @param {string[] | undefined} warnings
 */
function reportWarnings(warnings) {
  if (!warnings?.length || !game.user?.isGM) return;
  const fresh = warnings.filter((warning) => !seenWarnings.has(warning));
  for (const warning of fresh) seenWarnings.add(warning);
  if (fresh.length) ui.notifications.warn(fresh.join(" "));
}
