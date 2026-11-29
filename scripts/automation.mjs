import { calendarModuleActive } from "./calendar.mjs";
import { CALENDAR_DATE_HOOK, CALENDAR_PRIMARY_GM_HOOK, CALENDAR_READY_HOOK, HOOK_REFRESH, MODULE_ID, SETTING_DATA, logError } from "./constants.mjs";
import { processRecurringForClock, repairState } from "./manager.mjs";
import { isResponsibleGM } from "./authority.mjs";

let catchUpStarted = false;

/**
 * Bill recurring costs when Simple Calendar Reborn changes the date.
 * Backward clock changes are ignored so rewinding time does not refund or rebill.
 */
export function registerCalendar() {
  const hookName = globalThis.SimpleCalendar?.Hooks?.DateTimeChange ?? CALENDAR_DATE_HOOK;
  Hooks.on(hookName, (data) => {
    if (!isResponsibleGM()) return;
    if (typeof data?.diff === "number" && data.diff <= 0) return;
    processRecurringForClock().catch((error) => logError("Could not post recurring costs.", error));
  });

  Hooks.on(globalThis.SimpleCalendar?.Hooks?.Ready ?? CALENDAR_READY_HOOK, () => {
    becomeBillingClient();
  });
  Hooks.on(globalThis.SimpleCalendar?.Hooks?.PrimaryGM ?? CALENDAR_PRIMARY_GM_HOOK, (data) => {
    if (data?.isPrimaryGM) becomeBillingClient();
  });
  becomeBillingClient();
}

/**
 * The primary GM catches up charges that came due while nobody was billing,
 * including the first election after the world loads.
 */
function becomeBillingClient() {
  if (!isResponsibleGM() || catchUpStarted || !calendarModuleActive()) return;
  catchUpStarted = true;
  repairState()
    .then(() => processRecurringForClock())
    .catch((error) => {
      catchUpStarted = false;
      logError("Could not catch up recurring costs.", error);
    });
}

export function registerSettings() {
  game.settings.register(MODULE_ID, SETTING_DATA, {
    scope: "world",
    config: false,
    type: String,
    default: "",
    onChange: () => Hooks.callAll(HOOK_REFRESH)
  });

  game.settings.register(MODULE_ID, "playerTransactions", {
    name: "KOKOS_TRAVELLER_BANK.Settings.playerTransactions.name",
    hint: "KOKOS_TRAVELLER_BANK.Settings.playerTransactions.hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: false
  });

  game.settings.register(MODULE_ID, "recurringChat", {
    name: "KOKOS_TRAVELLER_BANK.Settings.recurringChat.name",
    hint: "KOKOS_TRAVELLER_BANK.Settings.recurringChat.hint",
    scope: "world",
    config: true,
    type: String,
    choices: {
      public: "KOKOS_TRAVELLER_BANK.Settings.recurringChat.public",
      gm: "KOKOS_TRAVELLER_BANK.Settings.recurringChat.gm",
      none: "KOKOS_TRAVELLER_BANK.Settings.recurringChat.none"
    },
    default: "public"
  });

  game.settings.register(MODULE_ID, "hideTime", {
    name: "KOKOS_TRAVELLER_BANK.Settings.hideTime.name",
    hint: "KOKOS_TRAVELLER_BANK.Settings.hideTime.hint",
    scope: "world",
    config: true,
    type: Boolean,
    default: false,
    onChange: () => Hooks.callAll(HOOK_REFRESH)
  });

  game.settings.register(MODULE_ID, "ledgerLimit", {
    name: "KOKOS_TRAVELLER_BANK.Settings.ledgerLimit.name",
    hint: "KOKOS_TRAVELLER_BANK.Settings.ledgerLimit.hint",
    scope: "world",
    config: true,
    type: Number,
    range: { min: 50, max: 5000, step: 50 },
    default: 500
  });

  game.settings.registerMenu(MODULE_ID, "openLedger", {
    name: "KOKOS_TRAVELLER_BANK.Settings.open.name",
    label: "KOKOS_TRAVELLER_BANK.Settings.open.label",
    hint: "KOKOS_TRAVELLER_BANK.Settings.open.hint",
    icon: "fa-solid fa-coins",
    type: LedgerMenu,
    restricted: false
  });
}

class LedgerMenu extends foundry.applications.api.ApplicationV2 {
  render() {
    game.kokosTravellerBank?.open();
    return this;
  }
}

export function registerSceneControl() {
  Hooks.on("getSceneControlButtons", (controls) => {
    const tool = {
      name: MODULE_ID,
      title: game.i18n.localize("KOKOS_TRAVELLER_BANK.Controls.open"),
      icon: "fa-solid fa-coins",
      button: true,
      order: 100,
      visible: true,
      onChange: () => game.kokosTravellerBank.open(),
      onClick: () => game.kokosTravellerBank.open()
    };
    if (Array.isArray(controls)) {
      const group = controls.find((entry) => entry.name === "notes")
        ?? controls.find((entry) => entry.name === "tokens");
      group?.tools?.push(tool);
      return;
    }
    const group = controls.notes ?? controls.tokens;
    if (group?.tools) group.tools[MODULE_ID] = tool;
  });
}

export function warnIfCalendarMissing() {
  if (calendarModuleActive() || !game.user.isGM) return;
  ui.notifications.error(game.i18n.localize("KOKOS_TRAVELLER_BANK.Calendar.missing"));
  logError("Simple Calendar Reborn is not active.");
}
