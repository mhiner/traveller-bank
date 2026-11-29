import { CALENDAR_MODULE_ID } from "./constants.mjs";

/**
 * The client allowed to write world settings and to post recurring charges.
 * Simple Calendar Reborn elects one primary GM; everyone else asks that client.
 * @returns {boolean}
 */
export function isResponsibleGM() {
  if (!game.user?.isGM) return false;
  const calendar = globalThis.SimpleCalendar;
  if (game.modules.get(CALENDAR_MODULE_ID)?.active && typeof calendar?.api?.isPrimaryGM === "function") {
    return calendar.api.isPrimaryGM();
  }
  return game.users.activeGM?.id === game.user.id;
}
