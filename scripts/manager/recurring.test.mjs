import { assertEquals, assertRejects } from "@std/assert";
import { fromImperial, toImperial } from "../calendar-math.mjs";
import { execute } from "../manager.mjs";
import { normalizeState } from "../store.mjs";

const SECONDS_PER_DAY = 86400;
const DAYS_PER_YEAR = 365;

function imperialToTimestamp(parts) {
  const imp = toImperial(parts);
  const totalDays = (imp.year - 1000) * DAYS_PER_YEAR + (imp.dayOfYear - 1);
  return totalDays * SECONDS_PER_DAY
    + (parts.hour ?? 0) * 3600
    + (parts.minute ?? 0) * 60
    + (parts.seconds ?? 0);
}

function timestampToImperial(timestamp) {
  const totalDays = Math.floor(timestamp / SECONDS_PER_DAY);
  const rem = timestamp - totalDays * SECONDS_PER_DAY;
  const year = 1000 + Math.floor(totalDays / DAYS_PER_YEAR);
  const dayOfYear = (totalDays % DAYS_PER_YEAR) + 1;
  const hour = Math.floor(rem / 3600);
  const minute = Math.floor((rem % 3600) / 60);
  const seconds = rem % 60;
  return fromImperial(year, dayOfYear, { hour, minute, seconds });
}

function setupHarness(initialTimestamp) {
  let now = initialTimestamp;
  const settings = new Map([
    ["kokos-traveller-bank.data", ""],
    ["kokos-traveller-bank.playerTransactions", false],
    ["kokos-traveller-bank.recurringChat", "none"],
    ["kokos-traveller-bank.ledgerLimit", 500]
  ]);
  globalThis.Hooks = { callAll() {} };
  globalThis.game = {
    user: { id: "gm1", name: "GM", isGM: true },
    users: { filter: () => [] },
    actors: [],
    modules: new Map([["foundryvtt-simple-calendar-reborn", { active: true }]]),
    settings: {
      get: (mod, key) => settings.get(`${mod}.${key}`),
      set: async (mod, key, value) => { settings.set(`${mod}.${key}`, value); }
    },
    i18n: { localize: (key) => key }
  };
  globalThis.SimpleCalendar = {
    api: {
      getCurrentCalendar: () => ({
        months: [{ numberOfDays: 1 }, { numberOfDays: 364 }],
        weekdays: new Array(7).fill({}),
        leapYear: { rule: "none" }
      }),
      timestamp: () => now,
      timestampToDate: (ts) => timestampToImperial(ts),
      dateToTimestamp: (parts) => imperialToTimestamp(parts),
      formatDateTime: (parts) => {
        const imp = toImperial(parts);
        return imp.dayOfYear === 1
          ? `Holiday 01, ${imp.year} 00:00:00`
          : `Year ${String(imp.dayOfYear).padStart(3, "0")}, ${imp.year} 00:00:00`;
      }
    }
  };
  return {
    setNow: (ts) => { now = ts; },
    readState: () => JSON.parse(settings.get("kokos-traveller-bank.data") || "{}")
  };
}

Deno.test("normalizeState keeps payment counts and resets invalid values to 0", () => {
  const kept = normalizeState({
    recurringCosts: [{
      id: "c1",
      description: "Loan",
      amount: -500,
      sourceAccountId: "a1",
      totalPayments: 12,
      paymentsMade: 4
    }]
  });
  assertEquals(kept.state.recurringCosts[0].totalPayments, 12);
  assertEquals(kept.state.recurringCosts[0].paymentsMade, 4);

  const repaired = normalizeState({
    recurringCosts: [{
      id: "c2",
      description: "Bad",
      amount: -100,
      sourceAccountId: "a1",
      totalPayments: -3,
      paymentsMade: "abc"
    }]
  });
  assertEquals(repaired.state.recurringCosts[0].totalPayments, 0);
  assertEquals(repaired.state.recurringCosts[0].paymentsMade, 0);
  assertEquals(repaired.changed, true);
});

Deno.test("finite recurring payment posts remaining payments and removes itself", async () => {
  const gm = { id: "gm1", name: "GM", isGM: true };
  const harness = setupHarness(imperialToTimestamp(fromImperial(1000, 1)));
  const { account } = await execute("createAccount", {
    name: "Ship Fund",
    balance: 10_000,
    currencyName: "Credits",
    access: "transact"
  }, gm);

  await assertRejects(
    () => execute("createRecurring", {
      sourceAccountId: account.id,
      description: "Already done",
      direction: "expense",
      amount: 100,
      intervalValue: 1,
      intervalType: "month",
      dueDay: 28,
      totalPayments: 3,
      paymentsMade: 3
    }, gm),
    Error,
    "less than the number of payments"
  );

  await execute("createRecurring", {
    sourceAccountId: account.id,
    description: "Refit loan",
    direction: "expense",
    amount: 500,
    intervalValue: 1,
    intervalType: "month",
    dueDay: 28,
    totalPayments: 3,
    paymentsMade: 1
  }, gm);

  // Jump past 5 periods; only 2 remaining payments should post (1 + 2 = 3), then the cost is removed.
  harness.setNow(imperialToTimestamp(fromImperial(1000, 200)));
  const result = await execute("processRecurring", {}, gm);
  assertEquals(result.transactions.length, 2);

  const state = harness.readState();
  assertEquals(state.accounts[0].balance, 9000);
  assertEquals(state.recurringCosts.length, 0);
});

Deno.test("indefinite recurring payment (0 payments) increments payments made and stays active", async () => {
  const gm = { id: "gm1", name: "GM", isGM: true };
  const harness = setupHarness(imperialToTimestamp(fromImperial(1000, 1)));
  const { account } = await execute("createAccount", {
    name: "Ship Fund",
    balance: 10_000,
    currencyName: "Credits",
    access: "transact"
  }, gm);

  const { cost } = await execute("createRecurring", {
    sourceAccountId: account.id,
    description: "Berthing",
    direction: "expense",
    amount: 200,
    intervalValue: 1,
    intervalType: "month",
    dueDay: 28,
    totalPayments: 0,
    paymentsMade: 0
  }, gm);

  harness.setNow(imperialToTimestamp(fromImperial(1000, 90)));
  const result = await execute("processRecurring", {}, gm);
  assertEquals(result.transactions.length, 3);

  let state = harness.readState();
  assertEquals(state.recurringCosts.length, 1);
  assertEquals(state.recurringCosts[0].totalPayments, 0);
  assertEquals(state.recurringCosts[0].paymentsMade, 3);

  // Updating totalPayments to 3 when paymentsMade is already 3 removes the cost.
  await execute("updateRecurring", { costId: cost.id, totalPayments: 3 }, gm);
  state = harness.readState();
  assertEquals(state.recurringCosts.length, 0);
});
