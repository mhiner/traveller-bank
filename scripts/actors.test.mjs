import { assertEquals, assertThrows } from "@std/assert";
import {
  actorIdFromParty,
  financeMagnitude,
  canonicalActorId,
  isActorPartyId,
  isShipActor,
  nextCash,
  partyIdForActor,
  shipOperatingDefaults,
  signedFinanceAmount
} from "./actors.mjs";

Deno.test("actor party ids round-trip and stay distinct from bank ids", () => {
  const partyId = partyIdForActor("AbCdEfGhIjKlMnOp");
  assertEquals(isActorPartyId(partyId), true);
  assertEquals(isActorPartyId("acct_party_fund"), false);
  assertEquals(actorIdFromParty(partyId), "AbCdEfGhIjKlMnOp");
});

Deno.test("traveller cash is the balance deposits and withdrawals change", () => {
  assertEquals(nextCash(1200, -200, { rejectOverdraft: true, name: "Ada" }), 1000);
  assertEquals(nextCash(50, 25.5, { name: "Ada" }), 75.5);
  assertThrows(
    () => nextCash(40, -50, { rejectOverdraft: true, name: "Ada" }),
    Error,
    "Ada does not have enough Credits"
  );
  assertEquals(nextCash(40, -50, { rejectOverdraft: false, name: "Ada" }), -10);
});

Deno.test("player account charges follow pension, other income, mortgage, and living costs", () => {
  const finance = { pension: 8000, otherIncome: 0, mortgage: 1200, livingCosts: -40, cash: 50 };
  assertEquals(financeMagnitude(finance, "pension"), 8000);
  assertEquals(financeMagnitude(finance, "otherIncome"), 0);
  assertEquals(financeMagnitude(finance, "livingCosts"), 0);
  assertEquals(signedFinanceAmount(finance, "pension"), 8000);
  assertEquals(signedFinanceAmount(finance, "otherIncome"), 0);
  assertEquals(signedFinanceAmount(finance, "mortgage"), -1200);
});

Deno.test("a token actor resolves to the ship the bank account is stored on", () => {
  assertEquals(canonicalActorId("ship_beowulf"), "ship_beowulf");
  assertEquals(canonicalActorId({
    id: "tokenActor",
    isToken: true,
    token: { actorId: "ship_beowulf" }
  }), "ship_beowulf");
});

Deno.test("ship operating defaults use the purchase price and stateroom count", () => {
  const beowulf = {
    id: "beowulf",
    type: "spacecraft",
    system: { spacecraft: { cost: 46.242 } },
    items: [
      { type: "hardware", system: { quantity: 1, hardware: { system: "stateroom", rating: 10 } } },
      { type: "hardware", system: { quantity: 1, hardware: { system: "common", rating: 4 } } }
    ]
  };
  assertEquals(shipOperatingDefaults(beowulf, () => null), { shipCost: 46_242_000, staterooms: 10 });

  const trader = {
    id: "trader",
    type: "spacecraft",
    system: { spacecraft: { cost: "5" } },
    items: [
      { type: "hardware", system: { quantity: 4, hardware: { system: "stateroom", rating: 1 } } }
    ]
  };
  assertEquals(shipOperatingDefaults(trader, () => null), { shipCost: 5_000_000, staterooms: 4 });
  assertEquals(shipOperatingDefaults(null, () => null), { shipCost: 0, staterooms: 0 });
});


Deno.test("ship accounts use official spacecraft actors", () => {
  assertEquals(isShipActor({ type: "spacecraft" }), true);
  assertEquals(isShipActor({ type: "traveller-blueprint.ship" }), false);
  assertEquals(isShipActor({ type: "traveller" }), false);
  assertEquals(isShipActor(null), false);
});
