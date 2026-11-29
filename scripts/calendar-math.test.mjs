import { assertEquals, assertThrows } from "@std/assert";
import {
  advanceParts,
  compareParts,
  fromImperial,
  initialMonthlyParts,
  initialYearEndParts,
  latestDueParts,
  listDue,
  toImperial
} from "./calendar-math.mjs";
import { assertPositiveAmount, roundMoney } from "./money.mjs";
import { canMoveParty, canTransact, canViewAccount } from "./permissions.mjs";
import { stripClock, stripYearPrefix } from "./calendar.mjs";
import { normalizeState, readStored } from "./store.mjs";

/** Imperial day 001 is Holiday. Days 002–365 are the Year month in Simple Calendar. */
function imperial(year, dayOfYear, time = {}) {
  return fromImperial(year, dayOfYear, { hour: 0, minute: 0, seconds: 0, ...time });
}

Deno.test("Holiday is day 001 and the next day is 002", () => {
  const holiday = imperial(1105, 1);
  assertEquals(toImperial(holiday), { year: 1105, dayOfYear: 1 });
  assertEquals(holiday, { year: 1105, month: 0, day: 0, hour: 0, minute: 0, seconds: 0 });
  const next = advanceParts(holiday, { intervalType: "day", intervalValue: 1 });
  assertEquals(toImperial(next), { year: 1105, dayOfYear: 2 });
  assertEquals(next.month, 1);
  assertEquals(next.day, 0);
});

Deno.test("day 365 rolls to next year's Holiday, and 365 days later is the same day", () => {
  const last = advanceParts(imperial(1105, 365), { intervalType: "day", intervalValue: 1 });
  assertEquals(toImperial(last), { year: 1106, dayOfYear: 1 });
  const same = advanceParts(imperial(1105, 154, { hour: 8, minute: 15, seconds: 0 }), {
    intervalType: "day",
    intervalValue: 365
  });
  assertEquals(toImperial(same), { year: 1106, dayOfYear: 154 });
  assertEquals(same.hour, 8);
  assertEquals(same.minute, 15);
});

Deno.test("a week skips Holiday and keeps the weekday", () => {
  const wonday = advanceParts(imperial(1105, 2, { hour: 12, minute: 0, seconds: 0 }), {
    intervalType: "week",
    intervalValue: 1
  });
  assertEquals(toImperial(wonday), { year: 1105, dayOfYear: 9 });

  const senday = advanceParts(imperial(1105, 365), { intervalType: "week", intervalValue: 1 });
  assertEquals(toImperial(senday), { year: 1106, dayOfYear: 8 });
});

Deno.test("due day 28 is the last day of each 28-day period, then 029 next year", () => {
  const first = imperial(1105, 29);
  const second = advanceParts(first, { intervalType: "month", intervalValue: 1, anchorDay: 27 });
  assertEquals(toImperial(second), { year: 1105, dayOfYear: 57 });
  const last = advanceParts(imperial(1105, 365), { intervalType: "month", intervalValue: 1, anchorDay: 27 });
  assertEquals(toImperial(last), { year: 1106, dayOfYear: 29 });
  const nextYear = advanceParts(first, { intervalType: "month", intervalValue: 13, anchorDay: 27 });
  assertEquals(toImperial(nextYear), { year: 1106, dayOfYear: 29 });
});

Deno.test("a monthly cost waits for day 28 of the period and catches skipped periods", () => {
  const anchor = imperial(1105, 29);
  const spec = {
    anchorParts: anchor,
    lastParts: null,
    intervalType: "month",
    intervalValue: 1,
    anchorDay: 27
  };
  assertEquals(listDue(spec, imperial(1105, 28, { hour: 23, minute: 0, seconds: 0 })).dates.length, 0);
  assertEquals(listDue(spec, anchor).dates.length, 1);

  const caughtUp = listDue({ ...spec, lastParts: anchor }, imperial(1105, 60), 5000);
  assertEquals(caughtUp.dates.map((date) => toImperial(date).dayOfYear), [57]);

  const throughYearEnd = listDue(spec, imperial(1105, 365), 5000);
  assertEquals(throughYearEnd.dates.length, 13);
  assertEquals(toImperial(throughYearEnd.dates.at(-1)).dayOfYear, 365);
});

Deno.test("the same due instant is not billed twice", () => {
  const anchor = imperial(1105, 29);
  const dates = listDue({
    anchorParts: anchor,
    lastParts: anchor,
    intervalType: "month",
    intervalValue: 1,
    anchorDay: 27
  }, anchor);
  assertEquals(dates.dates.length, 0);
});

Deno.test("a year stays on imperial day 365, and the first year end is still ahead", () => {
  const next = advanceParts(imperial(1105, 365), { intervalType: "year", intervalValue: 1 });
  assertEquals(toImperial(next), { year: 1106, dayOfYear: 365 });

  const upcoming = initialYearEndParts(imperial(1105, 100, { hour: 15, minute: 0, seconds: 0 }));
  assertEquals(toImperial(upcoming), { year: 1105, dayOfYear: 365 });
  assertEquals(upcoming.hour, 0);

  const onTheDay = initialYearEndParts(imperial(1105, 365));
  assertEquals(toImperial(onTheDay), { year: 1106, dayOfYear: 365 });

  const fromHoliday = initialYearEndParts(imperial(1105, 1, { hour: 8, minute: 0, seconds: 0 }));
  assertEquals(toImperial(fromHoliday), { year: 1105, dayOfYear: 365 });
});

Deno.test("the latest due date jumps to the most recent occurrence without walking every one", () => {
  const month = { intervalType: "month", intervalValue: 1, anchorDay: 27 };
  assertEquals(latestDueParts(imperial(1105, 29), imperial(1105, 20), month), null);
  assertEquals(toImperial(latestDueParts(imperial(1105, 29), imperial(1105, 60), month)), {
    year: 1105,
    dayOfYear: 57
  });
  assertEquals(toImperial(latestDueParts(imperial(1105, 29), imperial(1108, 10), month)), {
    year: 1107,
    dayOfYear: 365
  });

  const year = { intervalType: "year", intervalValue: 1, anchorDay: 0 };
  assertEquals(toImperial(latestDueParts(imperial(1105, 365), imperial(1108, 10), year)), {
    year: 1107,
    dayOfYear: 365
  });
  assertEquals(latestDueParts(imperial(1105, 365), imperial(1105, 100), year), null);
});

Deno.test("the first monthly due date is the next period day, at midnight", () => {
  const upcoming = initialMonthlyParts(imperial(1105, 10, { hour: 15, minute: 0, seconds: 0 }), 28, 1);
  assertEquals(toImperial(upcoming), { year: 1105, dayOfYear: 29 });
  assertEquals(upcoming.hour, 0);

  const afterTheDueDay = initialMonthlyParts(imperial(1105, 29, { hour: 9, minute: 0, seconds: 0 }), 28, 1);
  assertEquals(toImperial(afterTheDueDay), { year: 1105, dayOfYear: 57 });

  const fromHoliday = initialMonthlyParts(imperial(1105, 1, { hour: 12, minute: 0, seconds: 0 }), 1, 1);
  assertEquals(toImperial(fromHoliday), { year: 1105, dayOfYear: 2 });
});

Deno.test("a huge jump reports that more charges remain", () => {
  const result = listDue({
    anchorParts: imperial(1000, 1),
    lastParts: null,
    intervalType: "day",
    intervalValue: 1,
    anchorDay: 0
  }, imperial(1002, 1), 10);
  assertEquals(result.dates.length, 10);
  assertEquals(result.truncated, true);
  assertEquals(compareParts(result.dates[0], result.dates[1]) < 0, true);
});

Deno.test("next due formatting drops a leading Year month name", () => {
  assertEquals(stripYearPrefix("Year 29, 1000 00:00:00"), "29, 1000 00:00:00");
  assertEquals(stripYearPrefix("Year 365, 1105 00:00:00"), "365, 1105 00:00:00");
  assertEquals(stripYearPrefix("Holiday 01, 1000 00:00:00"), "Holiday 01, 1000 00:00:00");
});

Deno.test("clock stripping removes a trailing time and leaves the date", () => {
  assertEquals(stripClock("29, 1000 00:00:00"), "29, 1000");
  assertEquals(stripClock("Holiday 01, 1000 00:00:00"), "Holiday 01, 1000");
  assertEquals(stripClock("365, 1105 23:59"), "365, 1105");
  assertEquals(stripClock("29, 1000"), "29, 1000");
});

Deno.test("money and permissions reject player overreach", () => {
  assertEquals(roundMoney(1.005), 1.01);
  assertThrows(() => assertPositiveAmount(-20), Error, "greater than zero");
  const account = { access: "view" };
  const player = { isGM: false };
  const gm = { isGM: true };
  assertEquals(canViewAccount(player, account), true);
  assertEquals(canTransact(player, account, { playerTransactions: true }), false);
  assertEquals(canTransact(player, { access: "transact" }, { playerTransactions: false }), false);
  assertEquals(canTransact(player, { access: "transact" }, { playerTransactions: true }), true);
  assertEquals(canTransact(gm, { access: "gm" }, { playerTransactions: false }), true);
  assertEquals(canViewAccount(player, { access: "gm" }), false);
  assertEquals(canViewAccount(gm, { kind: "player", actorId: "missing", access: "player" }), true);
  assertEquals(canViewAccount(player, { kind: "player", actorId: "missing", access: "player" }), false);
  const ship = { kind: "ship", actorId: "missing", access: "ship" };
  assertEquals(canViewAccount(gm, ship), true);
  assertEquals(canViewAccount(player, ship), false);
  assertEquals(canMoveParty(player, ship, "destination"), true);
  assertEquals(canMoveParty(player, ship, "source"), false);
});

Deno.test("stored data gains the fields the ledger expects", () => {
  const { state, changed } = normalizeState({
    accounts: [{ id: "acct_party_fund", name: "Ship Operating Account", balance: 50000 }]
  });
  assertEquals(changed, true);
  assertEquals(state.meta.schemaVersion, 1);
  assertEquals(state.accounts[0].access, "view");
  assertEquals(state.accounts[0].currencyName, "Credits");
  assertEquals(state.ledger, []);
  assertEquals(state.recurringCosts, []);
  const shipAccount = normalizeState({
    accounts: [{ id: "sacct_beowulf", name: "Beowulf", kind: "ship", actorId: "ship1", balance: 2500 }]
  });
  assertEquals(shipAccount.state.accounts[0].kind, "ship");
  assertEquals(shipAccount.state.accounts[0].access, "ship");
  assertEquals(shipAccount.state.accounts[0].actorId, "ship1");
  assertEquals(shipAccount.state.accounts[0].currencyName, "Credits");
  assertEquals(shipAccount.state.accounts[0].balance, 2500);
});

Deno.test("a JSON setting string round-trips without dropping accounts", () => {
  const saved = JSON.stringify({
    meta: { lastUpdated: 10, schemaVersion: 1 },
    accounts: [{
      id: "acct_party_fund",
      name: "Ship Operating Account",
      balance: 50000,
      currencyName: "Credits",
      access: "view",
      kind: "bank",
      actorId: ""
    }],
    ledger: [],
    recurringCosts: []
  });
  const { state, changed } = readStored(saved);
  assertEquals(changed, false);
  assertEquals(state.accounts[0].balance, 50000);
  const broken = readStored("{");
  assertEquals(broken.changed, true);
  assertEquals(broken.state.accounts.length, 0);

  const missingTrigger = normalizeState({
    meta: { lastUpdated: 10, schemaVersion: 1 },
    accounts: [],
    ledger: [],
    recurringCosts: [{
      id: "cost_pension",
      description: "Pension",
      amount: 0,
      intervalValue: 1,
      intervalType: "year",
      anchorDay: 0,
      anchorTimestamp: 31567449600,
      lastTriggeredDate: "",
      lastTriggeredTimestamp: null,
      sourceAccountId: "pacct_connor",
      enabled: true,
      actorField: "pension"
    }]
  });
  assertEquals(missingTrigger.state.recurringCosts[0].lastTriggeredTimestamp, null);
  const zeroTrigger = normalizeState({
    ...missingTrigger.state,
    recurringCosts: [{ ...missingTrigger.state.recurringCosts[0], lastTriggeredTimestamp: 0 }]
  });
  assertEquals(zeroTrigger.changed, true);
  assertEquals(zeroTrigger.state.recurringCosts[0].lastTriggeredTimestamp, null);
});
