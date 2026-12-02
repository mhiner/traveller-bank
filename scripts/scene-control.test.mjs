import { assertEquals } from "@std/assert";
import { MODULE_ID } from "./constants.mjs";
import { placeBankSceneControl } from "./scene-control.mjs";

const bankTool = {
  name: MODULE_ID,
  title: "Koko's Traveller Bank",
  icon: "fa-solid fa-coins",
  button: true,
  order: 10,
  visible: true
};

Deno.test("array scene controls gain a Traveller group at the end", () => {
  const journal = { name: "journal", title: "Journal" };
  const shipyard = { name: "blueprint", title: "Shipyard" };
  const controls = [
    { name: "tokens", tools: [] },
    { name: "notes", tools: [journal, { name: MODULE_ID, title: "Bank" }, shipyard] }
  ];

  placeBankSceneControl(controls, bankTool);

  assertEquals(controls.map((entry) => entry.name), ["tokens", "notes", "traveller"]);
  assertEquals(controls[1].tools, [journal, shipyard]);
  const group = controls[2];
  assertEquals(group.title, "Traveller");
  assertEquals(group.icon, "fa-solid fa-shuttle-space");
  assertEquals(group.order, 1000);
  assertEquals(group.tools, [bankTool]);
});

Deno.test("array scene controls append the bank tool once and move an existing Traveller group last", () => {
  const shipyard = { name: "blueprint", title: "Shipyard" };
  const traveller = {
    name: "traveller",
    title: "Traveller",
    icon: "fa-solid fa-shuttle-space",
    tools: [shipyard]
  };
  const controls = [
    traveller,
    { name: "tokens", tools: [{ name: MODULE_ID, title: "left alone" }] },
    { name: "notes", tools: [{ name: "journal" }] }
  ];

  placeBankSceneControl(controls, bankTool);
  placeBankSceneControl(controls, bankTool);

  assertEquals(controls.map((entry) => entry.name), ["tokens", "notes", "traveller"]);
  assertEquals(controls[0].tools, [{ name: MODULE_ID, title: "left alone" }]);
  assertEquals(controls[2].tools, [shipyard, bankTool]);
  assertEquals(controls[2].order, 1000);
  assertEquals(controls[2].title, "Traveller");
});

Deno.test("object scene controls create the Traveller group with order 1000", () => {
  const journal = { name: "journal", title: "Journal" };
  const map = { name: "map-window", title: "Map" };
  const controls = {
    tokens: { name: "tokens", order: 0, tools: {} },
    notes: {
      name: "notes",
      order: 70,
      tools: {
        journal,
        [MODULE_ID]: { name: MODULE_ID, title: "Bank" },
        "bank-alias": { name: MODULE_ID, title: "Bank alias" },
        map
      }
    }
  };

  placeBankSceneControl(controls, bankTool);

  assertEquals(Object.keys(controls.notes.tools), ["journal", "map"]);
  assertEquals(controls.notes.tools.journal, journal);
  assertEquals(controls.notes.tools.map, map);
  assertEquals(controls.traveller.name, "traveller");
  assertEquals(controls.traveller.title, "Traveller");
  assertEquals(controls.traveller.icon, "fa-solid fa-shuttle-space");
  assertEquals(controls.traveller.order, 1000);
  assertEquals(controls.traveller.visible, true);
  assertEquals(controls.traveller.tools[MODULE_ID], bankTool);
  assertEquals(controls.tokens.order, 0);
});

Deno.test("an existing Traveller group without tools receives this module's tool in the controls' shape", () => {
  const arrayControls = [
    { name: "notes", tools: [] },
    { name: "traveller", title: "Traveller", icon: "fa-solid fa-shuttle-space" },
    { name: "tokens", tools: [] }
  ];
  placeBankSceneControl(arrayControls, bankTool);
  assertEquals(arrayControls.at(-1).name, "traveller");
  assertEquals(arrayControls.at(-1).tools, [bankTool]);

  const objectControls = {
    traveller: { name: "traveller", title: "Traveller", icon: "fa-solid fa-shuttle-space", order: 1 }
  };
  placeBankSceneControl(objectControls, bankTool);
  assertEquals(objectControls.traveller.tools[MODULE_ID], bankTool);
  assertEquals(objectControls.traveller.order, 1000);
  assertEquals(Array.isArray(objectControls.traveller.tools), false);
});

Deno.test("object scene controls append the bank tool once onto an existing Traveller group", () => {
  const shipyard = { name: "blueprint", title: "Shipyard", order: 20 };
  const controls = {
    notes: { name: "notes", tools: { journal: { name: "journal" } } },
    traveller: {
      name: "traveller",
      title: "Traveller",
      icon: "fa-solid fa-shuttle-space",
      order: 40,
      tools: { blueprint: shipyard }
    }
  };

  placeBankSceneControl(controls, bankTool);
  placeBankSceneControl(controls, bankTool);

  assertEquals(Object.keys(controls.traveller.tools), ["blueprint", MODULE_ID]);
  assertEquals(controls.traveller.tools.blueprint, shipyard);
  assertEquals(controls.traveller.tools[MODULE_ID], bankTool);
  assertEquals(controls.traveller.order, 1000);
  assertEquals(controls.traveller.title, "Traveller");
  assertEquals(Object.keys(controls.notes.tools), ["journal"]);
});
