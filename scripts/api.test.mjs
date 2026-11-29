import { assertEquals, assertRejects } from "@std/assert";
import { kokosTravellerBank, queryRecurringCosts } from "./api.mjs";
import { partyIdForActor } from "./actors.mjs";
import { fromImperial, toImperial } from "./calendar-math.mjs";
import { execute } from "./manager.mjs";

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

function setupWorld(initialTimestamp) {
  let now = initialTimestamp;
  const settings = new Map([
    ["kokos-traveller-bank.data", ""],
    ["kokos-traveller-bank.playerTransactions", false],
    ["kokos-traveller-bank.recurringChat", "none"],
    ["kokos-traveller-bank.ledgerLimit", 500]
  ]);
  const shipActor = {
    id: "ship_beowulf",
    name: "Beowulf",
    type: "spacecraft",
    system: { finance: { cash: 5000 } },
    testUserPermission: (user, role) => user?.id === "owner1" && (role === "OWNER" || role === 3),
    async update(patch) {
      if ("system.finance.cash" in patch) this.system.finance.cash = patch["system.finance.cash"];
    }
  };
  const actorsById = new Map([[shipActor.id, shipActor]]);
  const actors = {
    contents: [shipActor],
    get: (id) => actorsById.get(id) ?? null,
    [Symbol.iterator]: () => actorsById.values()
  };

  const gmUser = { id: "gm1", name: "GM", isGM: true };
  globalThis.Hooks = { callAll() {} };
  globalThis.game = {
    user: gmUser,
    users: { activeGM: gmUser, filter: () => [gmUser] },
    actors,
    modules: new Map([["foundryvtt-simple-calendar-reborn", { active: true }]]),
    settings: {
      get: (mod, key) => settings.get(`${mod}.${key}`),
      set: async (mod, key, value) => { settings.set(`${mod}.${key}`, value); }
    },
    i18n: { localize: (key) => key }
  };
  globalThis.SimpleCalendar = {
    api: {
      isPrimaryGM: () => Boolean(globalThis.game.user?.isGM),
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
    shipActor,
    addActor(actor) { actorsById.set(actor.id, actor); },
    setUser: (user) => { globalThis.game.user = user; },
    setNow: (ts) => { now = ts; }
  };
}

Deno.test("moveFunds supports deposit, withdraw, and transfer through the public API", async () => {
  const { shipActor } = setupWorld(imperialToTimestamp(fromImperial(1000, 1)));
  const ops = await kokosTravellerBank.createAccount({
    name: "Operating Fund",
    balance: 10_000,
    currencyName: "Credits",
    access: "transact"
  });
  const ship = await kokosTravellerBank.createShipAccount(shipActor.id);

  const dep = await kokosTravellerBank.moveFunds({
    direction: "deposit",
    accountId: ops.id,
    description: "Freight payment",
    amount: 2500
  });
  assertEquals(dep.length, 1);
  assertEquals(dep[0].type, "deposit");
  assertEquals(kokosTravellerBank.getAccount(ops.id).balance, 12_500);

  const wd = await kokosTravellerBank.moveFunds({
    direction: "withdraw",
    sourceAccountId: ops.id,
    description: "Fuel purchase",
    amount: 500
  });
  assertEquals(wd.length, 1);
  assertEquals(wd[0].type, "withdraw");
  assertEquals(kokosTravellerBank.getAccount(ops.id).balance, 12_000);

  const xfer = await kokosTravellerBank.moveFunds({
    direction: "transfer",
    accountId: ops.id,
    targetAccountId: ship.id,
    description: "Cargo bay float",
    amount: 1000
  });
  assertEquals(xfer.length, 2);
  assertEquals(kokosTravellerBank.getAccount(ops.id).balance, 11_000);
  assertEquals(kokosTravellerBank.getAccount(ship.id).balance, 6000);
  assertEquals(shipActor.system.finance.cash, 6000);
});

Deno.test("ship bank transactions use the ship account, and only an owner can withdraw", async () => {
  const { shipActor, addActor } = setupWorld(imperialToTimestamp(fromImperial(1000, 1)));
  const traveller = {
    id: "ada",
    name: "Ada",
    type: "traveller",
    system: { finance: { cash: 800 } },
    testUserPermission: () => true,
    async update(patch) {
      if ("system.finance.cash" in patch) this.system.finance.cash = patch["system.finance.cash"];
    }
  };
  addActor(traveller);
  const bank = await kokosTravellerBank.createAccount({
    name: "Operating Fund",
    balance: 10_000,
    currencyName: "Credits",
    access: "transact"
  });
  const character = await kokosTravellerBank.createPlayerAccount(traveller.id);
  await kokosTravellerBank.createShipAccount(shipActor.id);
  const owner = { id: "owner1", name: "Captain", isGM: false };
  const stranger = { id: "stranger", name: "Stranger", isGM: false };

  const posted = await execute("withdraw", {
    shipActorId: shipActor.id,
    accountId: character.id,
    description: "Fuel",
    amount: 100,
    rejectOverdraft: true
  }, owner);
  assertEquals(posted.transactions[0].targetAccountId.startsWith("sacct"), true);
  assertEquals(shipActor.system.finance.cash, 4900);
  assertEquals(traveller.system.finance.cash, 800);
  assertEquals(kokosTravellerBank.getAccount(bank.id).balance, 10_000);

  const byShip = await execute("withdraw", {
    accountId: partyIdForActor(shipActor.id),
    description: "Berthing",
    amount: 50,
    rejectOverdraft: true
  }, owner);
  assertEquals(byShip.transactions[0].targetAccountId, posted.transactions[0].targetAccountId);
  assertEquals(shipActor.system.finance.cash, 4850);
  assertEquals(traveller.system.finance.cash, 800);

  await assertRejects(
    () => execute("withdraw", {
      accountId: partyIdForActor(shipActor.id),
      description: "Fuel",
      amount: 25,
      rejectOverdraft: true
    }, stranger),
    Error,
    "Only an owner of Beowulf can withdraw"
  );
  assertEquals(shipActor.system.finance.cash, 4850);
  assertEquals(traveller.system.finance.cash, 800);
});

Deno.test("external modules can create, find, read, and update recurring costs", async () => {
  const { shipActor, setUser } = setupWorld(imperialToTimestamp(fromImperial(1000, 1)));
  const ops = await kokosTravellerBank.createAccount({
    name: "Operating Fund",
    balance: 20_000,
    currencyName: "Credits",
    access: "view"
  });
  const secret = await kokosTravellerBank.createAccount({
    name: "GM Vault",
    balance: 50_000,
    currencyName: "Credits",
    access: "gm"
  });
  const ship = await kokosTravellerBank.createShipAccount(shipActor.id);

  const { cost: mortgage } = await kokosTravellerBank.createRecurringCost({
    accountId: ops.id,
    description: "Beowulf — Mortgage",
    direction: "expense",
    amount: 50_000,
    intervalType: "month",
    dueDay: 28,
    totalPayments: 480
  });
  const { cost: supplies } = await kokosTravellerBank.createRecurringCost({
    sourceAccountId: ship.id,
    description: "Beowulf — Crew supplies",
    direction: "expense",
    amount: 3000,
    intervalValue: 1,
    intervalType: "month",
    dueDay: 28
  });
  const { cost: hidden } = await kokosTravellerBank.createRecurringCost({
    sourceAccountId: secret.id,
    description: "Secret Retainer",
    direction: "expense",
    amount: 1000,
    intervalType: "month",
    dueDay: 28,
    enabled: false
  });

  // Lookup by account id + partial description
  const byIdAndDesc = kokosTravellerBank.findRecurringCosts({
    accountId: ops.id,
    description: "mortgage"
  });
  assertEquals(byIdAndDesc.length, 1);
  assertEquals(byIdAndDesc[0].id, mortgage.id);

  // Lookup by account name + exact description
  assertEquals(
    kokosTravellerBank.findRecurringCosts({ account: "Operating Fund", description: "Mortgage", exact: true }).length,
    0
  );
  assertEquals(
    kokosTravellerBank.findRecurringCosts({ account: "Operating Fund", description: "Beowulf — Mortgage", exact: true }).length,
    1
  );

  // Lookup by linked ship actorId
  const byActor = kokosTravellerBank.findRecurringCosts({ actorId: shipActor.id, description: /crew/i });
  assertEquals(byActor.length, 1);
  assertEquals(byActor[0].id, supplies.id);

  // Read by costId
  const readBack = kokosTravellerBank.getRecurringCost(mortgage.id);
  assertEquals(readBack.amount, -50_000);
  assertEquals(readBack.totalPayments, 480);

  // Enabled filter
  assertEquals(kokosTravellerBank.findRecurringCosts({ enabled: false }).length, 1);
  assertEquals(kokosTravellerBank.findRecurringCosts({ enabled: true }).length, 2);

  // Update using `id` or `costId`
  const updated = await kokosTravellerBank.updateRecurringCost({
    id: mortgage.id,
    amount: 45_000,
    paymentsMade: 10
  });
  assertEquals(updated.amount, -45_000);
  assertEquals(updated.paymentsMade, 10);
  assertEquals(kokosTravellerBank.getRecurringCost(mortgage.id).amount, -45_000);

  // Visibility check for a non-GM player who does not own the ship or see GM Vault
  const otherPlayer = { id: "player2", name: "Player 2", isGM: false };
  setUser(otherPlayer);
  assertEquals(kokosTravellerBank.getAccounts().map((a) => a.id).join(","), ops.id);
  assertEquals(kokosTravellerBank.getRecurringCost(hidden.id), null);
  assertEquals(kokosTravellerBank.getRecurringCost(supplies.id), null);
  assertEquals(kokosTravellerBank.getRecurringCost(mortgage.id).id, mortgage.id);
  assertEquals(kokosTravellerBank.findRecurringCosts({}).length, 1);

  // Ship owner can see both the public view account and their ship's recurring cost
  const owner = { id: "owner1", name: "Captain", isGM: false };
  const ownerCosts = queryRecurringCosts(kokosTravellerBank.getData(), owner, { account: "Beowulf" });
  assertEquals(ownerCosts.length, 1);
  assertEquals(ownerCosts[0].id, supplies.id);
});
