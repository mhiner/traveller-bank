import { assertEquals, assertThrows } from "@std/assert";
import { previewShipOperatingAmounts, shipOperatingAmounts, shipOperatingDescription } from "./operating-costs.mjs";
import { normalizeState } from "./store.mjs";

Deno.test("ship operating costs follow the monthly formulas", () => {
  const amounts = shipOperatingAmounts({ shipCost: 12_000_000, staterooms: 4, crew: 3 });
  assertEquals(amounts.mortgage, 50_000);
  assertEquals(amounts.maintenance, 1_000);
  assertEquals(amounts.lifeSupport, 4_000);
  assertEquals(amounts.crewSupplies, 3_000);

  const rounded = shipOperatingAmounts({ shipCost: 50_000_000, staterooms: 0, crew: 0 });
  assertEquals(rounded.mortgage, 208_333);
  assertEquals(rounded.maintenance, 4_167);
  assertEquals(rounded.lifeSupport, 0);
  assertEquals(rounded.crewSupplies, 0);

  const preview = previewShipOperatingAmounts({ shipCost: 50_000_000, staterooms: 1, crew: 1 });
  assertEquals(preview.mortgage, 208_333);
  assertEquals(preview.maintenance, 4_167);
});

Deno.test("ship operating inputs must be present and non-negative", () => {
  assertThrows(() => shipOperatingAmounts({ shipCost: "", staterooms: 1, crew: 1 }), Error, "Ship cost is required");
  assertThrows(() => shipOperatingAmounts({ shipCost: -1, staterooms: 1, crew: 1 }), Error, "cannot be negative");
  assertThrows(() => shipOperatingAmounts({ shipCost: 100, staterooms: 1.5, crew: 1 }), Error, "whole number");
  assertEquals(
    previewShipOperatingAmounts({ shipCost: "", staterooms: 2, crew: "" }),
    { mortgage: null, maintenance: null, lifeSupport: 2000, crewSupplies: null }
  );
});

Deno.test("calculator costs keep their operating key and ship actor id", () => {
  assertEquals(shipOperatingDescription("Beowulf", "Mortgage"), "Beowulf — Mortgage");
  const saved = normalizeState({
    recurringCosts: [{
      id: "cost_mortgage",
      description: "Beowulf — Mortgage",
      amount: -1000,
      intervalType: "month",
      intervalValue: 1,
      anchorDay: 27,
      anchorTimestamp: 10,
      sourceAccountId: "acct_ops",
      enabled: true,
      operatingKey: "mortgage",
      shipActorId: "ship1"
    }]
  });
  assertEquals(saved.state.recurringCosts[0].operatingKey, "mortgage");
  assertEquals(saved.state.recurringCosts[0].shipActorId, "ship1");
  const unknown = normalizeState({
    recurringCosts: [{
      id: "cost_other",
      description: "Berthing",
      amount: -40,
      operatingKey: "berthing",
      shipActorId: "ship1",
      sourceAccountId: "acct_ops"
    }]
  });
  assertEquals(unknown.state.recurringCosts[0].operatingKey, "");
  assertEquals(unknown.state.recurringCosts[0].shipActorId, "");
  assertEquals(unknown.changed, true);
});
