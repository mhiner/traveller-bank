import { kokosTravellerBank, registerUi } from "./api.mjs";
import { LedgerApp } from "./apps/ledger-app.mjs";
import { isResponsibleGM } from "./authority.mjs";
import { registerCalendar, registerSceneControl, registerSettings, warnIfCalendarMissing } from "./automation.mjs";
import { MODULE_ID, logError, logInfo } from "./constants.mjs";
import { registerSocket } from "./gateway.mjs";

registerUi(() => LedgerApp.open());

Hooks.once("init", () => {
  Handlebars.registerHelper("ccEq", (left, right) => left === right);
  Handlebars.registerHelper("ccNegative", (value) => Number(value) < 0);
  Handlebars.registerHelper("ccAbs", (value) => Math.abs(Number(value)));
  registerSettings();
  registerSceneControl();
  try {
    game.keybindings.register(MODULE_ID, "openLedger", {
      name: "KOKOS_TRAVELLER_BANK.Keybindings.open",
      editable: [{ key: "KeyL", modifiers: ["Control", "Shift"] }],
      onDown: () => {
        kokosTravellerBank.open();
        return true;
      }
    });
  } catch (error) {
    logError("Could not register the keybinding.", error);
  }
  game.kokosTravellerBank = kokosTravellerBank;
  const module = game.modules.get(MODULE_ID);
  if (module) module.api = kokosTravellerBank;
  logInfo("Initialized");
});

Hooks.once("ready", () => {
  registerSocket();
  registerCalendar();
  warnIfCalendarMissing();
  logInfo(isResponsibleGM() ? "Ready (primary GM)" : "Ready");
});
