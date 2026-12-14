import { calendarModuleActive, currentDateLabel, formatDueTimestamp, nextOccurrence, stripClock, stripYearPrefix } from "../calendar.mjs";
import { actorIdFromParty, canSeeActorParty, findActor, isActorPartyId, isShipActor, listOwnedShips, listOwnedTravellers, readTravellerFinance, shipOperatingDefaults, signedFinanceAmount, TRAVELLER_ACTOR_TYPE } from "../actors.mjs";
import { HOOK_REFRESH, MODULE_ID } from "../constants.mjs";
import { call } from "../gateway.mjs";
import { isResponsibleGM } from "../authority.mjs";
import { formatMoney } from "../money.mjs";
import { CREATE_SHIP_ACCOUNT, SHIP_OPERATING_KEYS, operatingAccountChoice, previewShipOperatingAmounts } from "../operating-costs.mjs";
import { canViewAccount, isPlayerAccount, isShipAccount, presentAccount } from "../permissions.mjs";
import { readState } from "../store.mjs";

const { ApplicationV2, DialogV2, HandlebarsApplicationMixin } = foundry.applications.api;

export class LedgerApp extends HandlebarsApplicationMixin(ApplicationV2) {
  static DEFAULT_OPTIONS = {
    id: "kokos-traveller-bank-ledger",
    classes: ["kokos-traveller-bank"],
    tag: "div",
    window: {
      title: "KOKOS_TRAVELLER_BANK.Title",
      icon: "fa-solid fa-coins",
      resizable: true
    },
    position: {
      width: 900,
      height: 740
    },
    actions: {
      openCreateAccount: onOpenCreateAccount,
      openCreatePlayerAccount: onOpenCreatePlayerAccount,
      openCreateShipAccount: onOpenCreateShipAccount,
      openEditAccount: onOpenEditAccount,
      transact: onTransact,
      createRecurring: onCreateRecurring,
      saveRecurring: onSaveRecurring,
      openEditRecurring: onOpenEditRecurring,
      deleteRecurring: onDeleteRecurring,
      resetRecurring: onResetRecurring,
      processRecurring: onProcessRecurring,
      openShipOperating: onOpenShipOperating
    }
  };

  static TABS = {
    primary: {
      tabs: [
        { id: "accounts", icon: "fa-solid fa-landmark" },
        { id: "recurring", icon: "fa-solid fa-rotate" },
        { id: "ledger", icon: "fa-solid fa-book" }
      ],
      initial: "accounts",
      labelPrefix: "KOKOS_TRAVELLER_BANK.Tabs"
    }
  };

  static PARTS = {
    header: {
      template: "modules/kokos-traveller-bank/templates/header.hbs"
    },
    tabs: {
      template: "modules/kokos-traveller-bank/templates/tabs.hbs"
    },
    accounts: {
      template: "modules/kokos-traveller-bank/templates/accounts.hbs",
      scrollable: [""]
    },
    recurring: {
      template: "modules/kokos-traveller-bank/templates/recurring.hbs",
      scrollable: [""]
    },
    ledger: {
      template: "modules/kokos-traveller-bank/templates/ledger.hbs",
      scrollable: [""]
    }
  };

  /** @type {LedgerApp | null} */
  static _instance = null;

  static open() {
    this._instance ??= new LedgerApp();
    this._instance.render({ force: true });
    return this._instance;
  }

  static refresh() {
    if (this._instance?.rendered) this._instance.render();
  }

  constructor(options) {
    super(options);
    this.accountFilter = "all";
    this.recurringFilter = "all";
    this.tabGroups ??= {};
    this.tabGroups.primary ||= "accounts";
  }

  async _prepareContext(options) {
    const context = await super._prepareContext(options);
    const state = readState();
    const isGM = Boolean(game.user.isGM);
    const playerTransactions = Boolean(game.settings.get(MODULE_ID, "playerTransactions"));
    const visibleAccounts = state.accounts
      .filter((account) => canViewAccount(game.user, account))
      .map((account) => presentAccount(account, game.user));
    const filter = this.accountFilter;
    const accounts = visibleAccounts.map((account) => ({
      ...account,
      balanceLabel: formatMoney(account.balance ?? 0),
      accessLabel: game.i18n.localize(`KOKOS_TRAVELLER_BANK.Access.${account.access}`),
      canEdit: isGM || isPlayerAccount(account) || isShipAccount(account),
      player: isPlayerAccount(account),
      ship: isShipAccount(account)
    }));
    const ledger = state.ledger
      .filter((entry) => visibleLedgerEntry(entry, visibleAccounts, game.user))
      .filter((entry) => filter === "all" || entry.targetAccountId === filter)
      .slice(-200)
      .reverse()
      .map((entry) => ({
        ...entry,
        dateDisplay: presentDate(entry.dateDisplay),
        amountLabel: `${entry.type === "withdraw" ? "−" : "+"}${formatMoney(entry.amount)}`,
        balanceLabel: formatMoney(entry.postTransactionBalance),
        accountName: accountName(state, entry.targetAccountId),
        currencyName: accountCurrency(state, entry.targetAccountId)
      }));

    let calendarLabel = game.i18n.localize("KOKOS_TRAVELLER_BANK.Calendar.unavailable");
    if (calendarModuleActive()) {
      try {
        calendarLabel = currentDateLabel();
      } catch (error) {
        calendarLabel = error.message || calendarLabel;
        console.error(error);
      }
    }

    const sourceBank = accounts.filter((account) => !account.player && !account.ship).map((account) => moveOption(account, true));
    const sourcePlayers = accounts.filter((account) => account.player).map((account) => moveOption(account, true));
    const sourceShips = accounts.filter((account) => account.ship).map((account) => moveOption(account, true));
    const hiddenBalance = (account) => {
      const presented = presentAccount(account, game.user);
      return moveOption(presented, presented.balance !== null);
    };
    const destinationPlayers = state.accounts.filter((account) => isPlayerAccount(account)).map(hiddenBalance);
    const destinationShips = state.accounts.filter((account) => isShipAccount(account)).map(hiddenBalance);
    const takenActors = new Set(state.accounts.filter((account) => isPlayerAccount(account)).map((account) => account.actorId));
    const takenShips = new Set(state.accounts.filter((account) => isShipAccount(account)).map((account) => account.actorId));
    const canCreatePlayerAccount = listOwnedTravellers(game.user).some((actor) => !takenActors.has(actor.id));
    const canCreateShipAccount = listOwnedShips(game.user).some((actor) => !takenShips.has(actor.id));
    const canMoveFunds = sourceBank.length + sourcePlayers.length + sourceShips.length > 0;
    const recurringFilter = accounts.some((account) => account.id === this.recurringFilter)
      ? this.recurringFilter
      : "all";
    this.recurringFilter = recurringFilter;
    const recurring = state.recurringCosts
      .filter((cost) => visibleAccounts.some((account) => account.id === cost.sourceAccountId))
      .filter((cost) => recurringFilter === "all" || cost.sourceAccountId === recurringFilter)
      .map((cost) => describeCost(state, cost))
      .filter((cost) => !cost.managed || cost.amount !== 0);
    return {
      ...context,
      tabs: this._prepareTabs("primary"),
      isGM,
      isPrimary: isResponsibleGM(),
      playerTransactions,
      calendarLabel,
      accounts,
      ledger,
      hasAccounts: accounts.length > 0,
      showToolbar: isGM || canCreatePlayerAccount || canCreateShipAccount,
      canCreatePlayerAccount,
      canCreateShipAccount,
      showRowActions: isGM || accounts.some((account) => account.canEdit),
      showAccess: isGM || accounts.some((account) => account.player || account.ship),
      canMoveFunds,
      sourceBank,
      sourcePlayers,
      sourceShips,
      destinationBank: sourceBank,
      destinationPlayers,
      destinationShips,
      accountFilter: filter,
      recurring,
      recurringFilters: [
        { id: "all", name: game.i18n.localize("KOKOS_TRAVELLER_BANK.Filter.all"), selected: recurringFilter === "all" },
        ...[...accounts]
          .sort((left, right) => left.name.localeCompare(right.name))
          .map((account) => ({
            id: account.id,
            name: account.name,
            selected: recurringFilter === account.id
          }))
      ],
      filters: [
        { id: "all", name: game.i18n.localize("KOKOS_TRAVELLER_BANK.Filter.all"), selected: filter === "all" },
        ...accounts.map((account) => ({
          id: account.id,
          name: account.name,
          selected: filter === account.id
        }))
      ]
    };
  }

  async _preparePartContext(partId, context, options) {
    const partContext = await super._preparePartContext(partId, context, options);
    if (partContext.tabs?.[partId]) partContext.tab = partContext.tabs[partId];
    return partContext;
  }

  async _onRender() {
    for (const select of this.element.querySelectorAll("[data-filter]")) {
      select.addEventListener("change", () => {
        this.accountFilter = select.value;
        this.render();
      });
    }
    for (const select of this.element.querySelectorAll("[data-recurring-filter]")) {
      select.addEventListener("change", () => {
        this.recurringFilter = select.value;
        this.render();
      });
    }
    const direction = this.element.querySelector("[data-direction]");
    const destination = this.element.querySelector("[data-destination]");
    const syncDestination = () => {
      if (!destination) return;
      destination.hidden = direction?.value !== "transfer";
    };
    direction?.addEventListener("change", syncDestination);
    syncDestination();
  }

  async close(options) {
    const result = await super.close(options);
    if (LedgerApp._instance === this) LedgerApp._instance = null;
    return result;
  }
}

async function onOpenCreatePlayerAccount() {
  let actorId = "";
  while (true) {
    const taken = new Set(
      readState().accounts.filter((account) => isPlayerAccount(account)).map((account) => account.actorId)
    );
    const choices = listOwnedTravellers(game.user).filter((actor) => !taken.has(actor.id));
    if (!choices.length) {
      ui.notifications.warn(game.i18n.localize("KOKOS_TRAVELLER_BANK.Player.none"));
      return;
    }
    const result = await playerAccountDialog(choices, actorId);
    if (!result || result === "cancel") return;
    try {
      await call("createPlayerAccount", { actorId: result.data.actorId });
      return;
    } catch (error) {
      ui.notifications.error(error.message || String(error));
      actorId = result.data.actorId;
    }
  }
}

async function onOpenCreateShipAccount() {
  let actorId = "";
  while (true) {
    const taken = new Set(
      readState().accounts.filter((account) => isShipAccount(account)).map((account) => account.actorId)
    );
    const choices = listOwnedShips(game.user).filter((actor) => !taken.has(actor.id));
    if (!choices.length) {
      ui.notifications.warn(game.i18n.localize("KOKOS_TRAVELLER_BANK.Ship.none"));
      return;
    }
    const result = await shipAccountDialog(choices, actorId);
    if (!result || result === "cancel") return;
    try {
      await call("createShipAccount", { actorId: result.data.actorId });
      return;
    } catch (error) {
      ui.notifications.error(error.message || String(error));
      actorId = result.data.actorId;
    }
  }
}

async function onOpenCreateAccount() {
  let draft = { name: "", balance: "0", currencyName: "Credits", access: "view" };
  while (true) {
    const result = await accountDialog({ mode: "create", draft });
    if (!result || result === "cancel") return;
    try {
      await call("createAccount", result.data);
      return;
    } catch (error) {
      ui.notifications.error(error.message || String(error));
      draft = result.data;
    }
  }
}

async function onOpenEditAccount(_event, target) {
  const accountId = target.dataset.accountId;
  const existing = readState().accounts.find((entry) => entry.id === accountId);
  if (!existing) return;
  if (isPlayerAccount(existing)) return editPlayerAccount(accountId);
  if (isShipAccount(existing)) return editShipAccount(accountId);
  let draft = null;
  while (accountId) {
    const account = readState().accounts.find((entry) => entry.id === accountId);
    if (!account) return;
    const result = await accountDialog({ mode: "edit", account, draft });
    if (!result || result === "cancel") return;
    if (result.intent === "delete") {
      const confirmed = await DialogV2.confirm({
        window: { title: game.i18n.localize("KOKOS_TRAVELLER_BANK.Account.deleteTitle") },
        content: `<p>${game.i18n.localize("KOKOS_TRAVELLER_BANK.Account.deleteBody")}</p>`
      });
      if (!confirmed) continue;
      try {
        await call("deleteAccount", { accountId });
      } catch (error) {
        ui.notifications.error(error.message || String(error));
        continue;
      }
      return;
    }
    try {
      if (result.intent === "balance") await call("setBalance", { ...result.data, accountId });
      else await call("updateAccount", { ...result.data, accountId });
      return;
    } catch (error) {
      ui.notifications.error(error.message || String(error));
      draft = result.data;
    }
  }
}

/**
 * @param {string} accountId
 */
async function editPlayerAccount(accountId) {
  let draft = null;
  while (accountId) {
    const account = readState().accounts.find((entry) => entry.id === accountId);
    if (!account || !isPlayerAccount(account)) return;
    const result = await playerEditDialog(account, draft);
    if (!result || result === "cancel") return;
    if (result.intent === "delete") {
      const confirmed = await DialogV2.confirm({
        window: { title: game.i18n.localize("KOKOS_TRAVELLER_BANK.Account.deleteTitle") },
        content: `<p>${game.i18n.localize("KOKOS_TRAVELLER_BANK.Player.deleteBody")}</p>`
      });
      if (!confirmed) continue;
      try {
        await call("deleteAccount", { accountId });
      } catch (error) {
        ui.notifications.error(error.message || String(error));
        continue;
      }
      return;
    }
    try {
      await call("setBalance", { ...result.data, accountId });
      return;
    } catch (error) {
      ui.notifications.error(error.message || String(error));
      draft = result.data;
    }
  }
}

/**
 * @param {string} accountId
 */
async function editShipAccount(accountId) {
  let draft = null;
  while (accountId) {
    const account = readState().accounts.find((entry) => entry.id === accountId);
    if (!account || !isShipAccount(account)) return;
    const result = await shipEditDialog(account, draft);
    if (!result || result === "cancel") return;
    if (result.intent === "delete") {
      const confirmed = await DialogV2.confirm({
        window: { title: game.i18n.localize("KOKOS_TRAVELLER_BANK.Account.deleteTitle") },
        content: `<p>${game.i18n.localize("KOKOS_TRAVELLER_BANK.Ship.deleteBody")}</p>`
      });
      if (!confirmed) continue;
      try {
        await call("deleteAccount", { accountId });
      } catch (error) {
        ui.notifications.error(error.message || String(error));
        continue;
      }
      return;
    }
    try {
      await call("setBalance", { ...result.data, accountId });
      return;
    } catch (error) {
      ui.notifications.error(error.message || String(error));
      draft = result.data;
    }
  }
}

/**
 * @param {{ id: string, name: string }[]} choices
 * @param {string} selectedId
 */
function playerAccountDialog(choices, selectedId) {
  const options = choices.map((actor) => {
    const selected = actor.id === selectedId ? " selected" : "";
    return `<option value="${escapeHtml(actor.id)}"${selected}>${escapeHtml(actor.name)}</option>`;
  }).join("");
  return DialogV2.wait({
    window: { title: game.i18n.localize("KOKOS_TRAVELLER_BANK.Player.new") },
    classes: ["kokos-traveller-bank"],
    position: { width: 460 },
    content: `<div class="cc-dialog-fields">
      <label>${localize("KOKOS_TRAVELLER_BANK.Player.actor")}
        <select name="actorId">${options}</select>
      </label>
      <p class="cc-hint">${localize("KOKOS_TRAVELLER_BANK.Player.hint")}</p>
    </div>`,
    buttons: [
      { action: "cancel", label: "KOKOS_TRAVELLER_BANK.Account.cancel" },
      {
        action: "create",
        label: "KOKOS_TRAVELLER_BANK.Player.create",
        default: true,
        callback: (_event, button) => ({ intent: "create", data: formValues(button.form) })
      }
    ],
    rejectClose: false
  });
}

/**
 * @param {{ id: string, name: string }[]} choices
 * @param {string} selectedId
 */
function shipAccountDialog(choices, selectedId) {
  const options = choices.map((actor) => {
    const selected = actor.id === selectedId ? " selected" : "";
    return `<option value="${escapeHtml(actor.id)}"${selected}>${escapeHtml(actor.name)}</option>`;
  }).join("");
  return DialogV2.wait({
    window: { title: game.i18n.localize("KOKOS_TRAVELLER_BANK.Ship.new") },
    classes: ["kokos-traveller-bank"],
    position: { width: 460 },
    content: `<div class="cc-dialog-fields">
      <label>${localize("KOKOS_TRAVELLER_BANK.Ship.actor")}
        <select name="actorId">${options}</select>
      </label>
      <p class="cc-hint">${localize("KOKOS_TRAVELLER_BANK.Ship.hint")}</p>
    </div>`,
    buttons: [
      { action: "cancel", label: "KOKOS_TRAVELLER_BANK.Account.cancel" },
      {
        action: "create",
        label: "KOKOS_TRAVELLER_BANK.Ship.create",
        default: true,
        callback: (_event, button) => ({ intent: "create", data: formValues(button.form) })
      }
    ],
    rejectClose: false
  });
}

/**
 * @param {Account} account
 * @param {Record<string, string> | null} draft
 */
function shipEditDialog(account, draft) {
  const live = readTravellerFinance(account.actorId);
  const name = live.name || account.name;
  const balance = draft?.balance ?? String(live.cash);
  const description = draft?.description ?? "Balance adjustment";
  const balanceFields = game.user.isGM
    ? `<div class="cc-grid">
        <label>${localize("KOKOS_TRAVELLER_BANK.Account.balance")}
          <input type="number" name="balance" step="0.01" value="${escapeHtml(balance)}">
        </label>
        <label>${localize("KOKOS_TRAVELLER_BANK.Account.adjustment")}
          <input type="text" name="description" maxlength="200" value="${escapeHtml(description)}">
        </label>
      </div>`
    : "";
  const buttons = [
    { action: "cancel", label: "KOKOS_TRAVELLER_BANK.Account.cancel", default: !game.user.isGM },
    { action: "delete", label: "KOKOS_TRAVELLER_BANK.Account.delete", callback: () => ({ intent: "delete" }) }
  ];
  if (game.user.isGM) {
    buttons.push({
      action: "balance",
      label: "KOKOS_TRAVELLER_BANK.Account.setBalance",
      default: true,
      callback: (_event, button) => ({ intent: "balance", data: formValues(button.form) })
    });
  }
  return DialogV2.wait({
    window: { title: `${localize("KOKOS_TRAVELLER_BANK.Account.edit")}: ${name}` },
    classes: ["kokos-traveller-bank"],
    position: { width: 460 },
    content: `<div class="cc-dialog-fields">
      <p><strong>${escapeHtml(name)}</strong> — ${escapeHtml(formatMoney(live.cash))} ${escapeHtml(localize("KOKOS_TRAVELLER_BANK.Player.credits"))}</p>
      <p class="cc-hint">${localize("KOKOS_TRAVELLER_BANK.Ship.follows")}</p>
      ${balanceFields}
    </div>`,
    buttons,
    rejectClose: false
  });
}

/**
 * @param {Account} account
 * @param {Record<string, string> | null} draft
 */
function playerEditDialog(account, draft) {
  const live = readTravellerFinance(account.actorId);
  const name = live.name || account.name;
  const lines = ["pension", "otherIncome", "mortgage", "livingCosts"].map((field) => {
    const amount = Math.abs(signedFinanceAmount(live.finance, field));
    const when = field === "mortgage" || field === "livingCosts"
      ? localize("KOKOS_TRAVELLER_BANK.Player.eachMonth")
      : localize("KOKOS_TRAVELLER_BANK.Player.eachYear");
    return `<li>${escapeHtml(localize(`KOKOS_TRAVELLER_BANK.Player.${field}`))}: ${escapeHtml(formatMoney(amount))} ${when}</li>`;
  }).join("");
  const balance = draft?.balance ?? String(live.cash);
  const description = draft?.description ?? "Balance adjustment";
  const balanceFields = game.user.isGM
    ? `<div class="cc-grid">
        <label>${localize("KOKOS_TRAVELLER_BANK.Account.balance")}
          <input type="number" name="balance" step="0.01" value="${escapeHtml(balance)}">
        </label>
        <label>${localize("KOKOS_TRAVELLER_BANK.Account.adjustment")}
          <input type="text" name="description" maxlength="200" value="${escapeHtml(description)}">
        </label>
      </div>`
    : "";
  const buttons = [
    { action: "cancel", label: "KOKOS_TRAVELLER_BANK.Account.cancel", default: !game.user.isGM },
    { action: "delete", label: "KOKOS_TRAVELLER_BANK.Account.delete", callback: () => ({ intent: "delete" }) }
  ];
  if (game.user.isGM) {
    buttons.push({
      action: "balance",
      label: "KOKOS_TRAVELLER_BANK.Account.setBalance",
      default: true,
      callback: (_event, button) => ({ intent: "balance", data: formValues(button.form) })
    });
  }
  return DialogV2.wait({
    window: { title: `${localize("KOKOS_TRAVELLER_BANK.Account.edit")}: ${name}` },
    classes: ["kokos-traveller-bank"],
    position: { width: 460 },
    content: `<div class="cc-dialog-fields">
      <p><strong>${escapeHtml(name)}</strong> — ${escapeHtml(formatMoney(live.cash))} ${escapeHtml(localize("KOKOS_TRAVELLER_BANK.Player.credits"))}</p>
      <ul>${lines}</ul>
      <p class="cc-hint">${localize("KOKOS_TRAVELLER_BANK.Player.follows")}</p>
      ${balanceFields}
    </div>`,
    buttons,
    rejectClose: false
  });
}

/**
 * @param {{ mode: "create" | "edit", draft?: Record<string, string>, account?: Account }} options
 * @returns {Promise<{ intent: string, data: Record<string, string> } | string | null>}
 */
function accountDialog({ mode, draft, account }) {
  const editing = mode === "edit";
  const title = editing
    ? `${game.i18n.localize("KOKOS_TRAVELLER_BANK.Account.edit")}: ${account.name}`
    : game.i18n.localize("KOKOS_TRAVELLER_BANK.Account.new");
  const buttons = [
    { action: "cancel", label: "KOKOS_TRAVELLER_BANK.Account.cancel" }
  ];
  if (editing) {
    buttons.push(
      { action: "delete", label: "KOKOS_TRAVELLER_BANK.Account.delete", callback: () => ({ intent: "delete" }) },
      {
        action: "balance",
        label: "KOKOS_TRAVELLER_BANK.Account.setBalance",
        callback: (_event, button) => ({ intent: "balance", data: formValues(button.form) })
      }
    );
  }
  buttons.push({
    action: editing ? "save" : "create",
    label: editing ? "KOKOS_TRAVELLER_BANK.Account.save" : "KOKOS_TRAVELLER_BANK.Account.create",
    default: true,
    callback: (_event, button) => ({ intent: editing ? "save" : "create", data: formValues(button.form) })
  });
  return DialogV2.wait({
    window: { title },
    classes: ["kokos-traveller-bank"],
    position: { width: 460 },
    content: accountDialogContent({ mode, draft, account }),
    buttons,
    rejectClose: false
  });
}

/**
 * @param {{ mode: "create" | "edit", draft?: Record<string, string> | null, account?: Account }} options
 * @returns {string}
 */
function accountDialogContent({ mode, draft, account }) {
  const values = draft ?? (mode === "edit"
    ? {
      name: account.name,
      currencyName: account.currencyName,
      access: account.access,
      balance: String(account.balance),
      description: "Balance adjustment"
    }
    : { name: "", currencyName: "Credits", access: "view", balance: "0", description: "" });
  const balanceFields = mode === "edit"
    ? `<div class="cc-grid">
        <label>${localize("KOKOS_TRAVELLER_BANK.Account.balance")}
          <input type="number" name="balance" step="0.01" value="${escapeHtml(values.balance)}">
        </label>
        <label>${localize("KOKOS_TRAVELLER_BANK.Account.adjustment")}
          <input type="text" name="description" maxlength="200" value="${escapeHtml(values.description)}">
        </label>
      </div>`
    : `<label>${localize("KOKOS_TRAVELLER_BANK.Account.balance")}
        <input type="number" name="balance" step="0.01" value="${escapeHtml(values.balance)}">
      </label>`;
  return `<div class="cc-dialog-fields">
    <div class="cc-grid">
      <label>${localize("KOKOS_TRAVELLER_BANK.Account.name")}
        <input type="text" name="name" maxlength="80" required autofocus value="${escapeHtml(values.name)}">
      </label>
      <label>${localize("KOKOS_TRAVELLER_BANK.Account.currency")}
        <input type="text" name="currencyName" maxlength="40" value="${escapeHtml(values.currencyName)}">
      </label>
      <label>${localize("KOKOS_TRAVELLER_BANK.Account.access")}
        <select name="access">${accessOptions(values.access)}</select>
      </label>
      ${mode === "create" ? balanceFields : ""}
    </div>
    ${mode === "edit" ? balanceFields : ""}
  </div>`;
}

/**
 * @param {string} selected
 * @returns {string}
 */
function accessOptions(selected) {
  return ["view", "transact", "gm"].map((value) => {
    const picked = value === selected ? " selected" : "";
    return `<option value="${value}"${picked}>${escapeHtml(localize(`KOKOS_TRAVELLER_BANK.Access.${value}`))}</option>`;
  }).join("");
}

/**
 * @param {string} key
 * @returns {string}
 */
function localize(key) {
  return game.i18n.localize(key);
}

/**
 * @param {HTMLFormElement} form
 * @returns {Record<string, string>}
 */
function formValues(form) {
  const data = {};
  for (const field of form.elements) {
    if (!(field instanceof HTMLElement) || !field.name || field instanceof HTMLButtonElement) continue;
    if (field instanceof HTMLInputElement && field.type === "checkbox") data[field.name] = field.checked;
    else data[field.name] = field.value;
  }
  return data;
}

/**
 * @param {unknown} value
 * @returns {string}
 */
function escapeHtml(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

/**
 * Keep a value the user already entered. A blank field takes the fallback.
 * @param {unknown} value
 * @param {unknown} fallback
 * @returns {unknown}
 */
function filled(value, fallback) {
  if (value === undefined || value === null || value === "") return fallback;
  return value;
}


function createShipAccountLabel(shipName) {
  return game.i18n.format("KOKOS_TRAVELLER_BANK.Operating.createShipAccount", { ship: shipName });
}

/**
 * Point the account list at the ship's account, or at the option that creates one.
 * @param {HTMLSelectElement | null | undefined} select
 * @param {HTMLOptionElement | null | undefined} shipOption
 */
function syncOperatingAccount(select, shipOption) {
  if (!select || !shipOption) return;
  const linked = shipOption.dataset.accountId;
  let createOption = select.querySelector(`option[value="${CREATE_SHIP_ACCOUNT}"]`);
  if (linked) {
    createOption?.remove();
    select.value = linked;
    return;
  }
  if (!createOption) {
    createOption = document.createElement("option");
    createOption.value = CREATE_SHIP_ACCOUNT;
    select.prepend(createOption);
  }
  createOption.textContent = createShipAccountLabel(shipOption.textContent ?? "");
  select.value = CREATE_SHIP_ACCOUNT;
}

async function onTransact(_event, target) {
  const data = readForm(target);
  if (data.direction === "transfer") data.sourceAccountId = data.accountId;
  const action = data.direction === "transfer" || data.direction === "deposit" ? data.direction : "withdraw";
  await run(() => call(action, data));
}

async function onCreateRecurring(_event, target) {
  const data = readForm(target);
  await run(async () => {
    const result = await call("createRecurring", data);
    const count = result.transactions?.length ?? 0;
    if (count) {
      ui.notifications.info(game.i18n.format("KOKOS_TRAVELLER_BANK.Notify.recurringPosted", { count }));
    }
  });
}

async function onOpenEditRecurring(_event, target) {
  const costId = target.dataset.costId;
  let draft = null;
  while (costId) {
    const state = readState();
    const cost = state.recurringCosts.find((entry) => entry.id === costId);
    if (!cost || cost.actorField) return;
    const described = describeCost(state, cost);
    const choices = state.accounts
      .filter((account) => canViewAccount(game.user, account))
      .map((account) => presentAccount(account, game.user))
      .sort((left, right) => left.name.localeCompare(right.name));
    const result = await recurringDialog(described, choices, draft);
    if (!result || result === "cancel") return;
    if (result.intent === "delete") {
      const confirmed = await DialogV2.confirm({
        window: { title: game.i18n.localize("KOKOS_TRAVELLER_BANK.Recurring.deleteTitle") },
        content: `<p>${game.i18n.localize("KOKOS_TRAVELLER_BANK.Recurring.deleteBody")}</p>`
      });
      if (!confirmed) continue;
      try {
        await call("deleteRecurring", { costId });
      } catch (error) {
        ui.notifications.error(error.message || String(error));
        continue;
      }
      return;
    }
    const data = { ...result.data, costId };
    if (result.intent === "reset") data.resetSchedule = true;
    try {
      await call("updateRecurring", data);
      return;
    } catch (error) {
      ui.notifications.error(error.message || String(error));
      draft = result.data;
    }
  }
}

/**
 * @param {object} cost
 * @param {{ id: string, name: string }[]} accounts
 * @param {Record<string, string | boolean> | null} draft
 */
function recurringDialog(cost, accounts, draft) {
  const values = draft ?? {
    description: cost.description,
    sourceAccountId: cost.sourceAccountId,
    direction: cost.direction,
    amount: String(Math.abs(cost.amount)),
    intervalValue: String(cost.intervalValue),
    intervalType: cost.intervalType,
    dueDay: String(cost.dueDay),
    totalPayments: String(cost.totalPayments ?? 0),
    paymentsMade: String(cost.paymentsMade ?? 0),
    enabled: cost.enabled
  };
  const accountOptions = accounts.map((account) => {
    const selected = account.id === values.sourceAccountId ? " selected" : "";
    return `<option value="${escapeHtml(account.id)}"${selected}>${escapeHtml(account.name)}</option>`;
  }).join("");
  const intervalOptions = ["day", "week", "month", "year"].map((interval) => {
    const selected = interval === values.intervalType ? " selected" : "";
    return `<option value="${interval}"${selected}>${escapeHtml(localize(`KOKOS_TRAVELLER_BANK.Recurring.${interval}`))}</option>`;
  }).join("");
  const directionOptions = ["expense", "income"].map((direction) => {
    const selected = direction === values.direction ? " selected" : "";
    return `<option value="${direction}"${selected}>${escapeHtml(localize(`KOKOS_TRAVELLER_BANK.Recurring.${direction}`))}</option>`;
  }).join("");
  const enabled = values.enabled === true || values.enabled === "true" ? " checked" : "";
  return DialogV2.wait({
    window: { title: `${localize("KOKOS_TRAVELLER_BANK.Account.edit")}: ${cost.description}` },
    classes: ["kokos-traveller-bank"],
    position: { width: 520 },
    content: `<div class="cc-dialog-fields">
      <p class="cc-hint">${escapeHtml(localize("KOKOS_TRAVELLER_BANK.Recurring.next"))}: ${escapeHtml(cost.nextLabel)}. ${escapeHtml(localize("KOKOS_TRAVELLER_BANK.Recurring.last"))}: ${escapeHtml(cost.lastLabel)}.</p>
      <div class="cc-grid">
        <label>${localize("KOKOS_TRAVELLER_BANK.Recurring.description")}
          <input type="text" name="description" maxlength="200" value="${escapeHtml(values.description)}">
        </label>
        <label>${localize("KOKOS_TRAVELLER_BANK.Recurring.account")}
          <select name="sourceAccountId">${accountOptions}</select>
        </label>
        <label>${localize("KOKOS_TRAVELLER_BANK.Transaction.direction")}
          <select name="direction">${directionOptions}</select>
        </label>
        <label>${localize("KOKOS_TRAVELLER_BANK.Recurring.amount")}
          <input type="number" name="amount" min="0.01" step="0.01" value="${escapeHtml(values.amount)}">
        </label>
        <label>${localize("KOKOS_TRAVELLER_BANK.Recurring.every")}
          <input type="number" name="intervalValue" min="1" step="1" value="${escapeHtml(values.intervalValue)}">
        </label>
        <label>${localize("KOKOS_TRAVELLER_BANK.Recurring.interval")}
          <select name="intervalType">${intervalOptions}</select>
        </label>
        <label>${localize("KOKOS_TRAVELLER_BANK.Recurring.dueDay")}
          <input type="number" name="dueDay" min="1" max="28" step="1" value="${escapeHtml(values.dueDay)}">
        </label>
        <label>${localize("KOKOS_TRAVELLER_BANK.Recurring.totalPayments")}
          <input type="number" name="totalPayments" min="0" step="1" value="${escapeHtml(values.totalPayments)}">
        </label>
        <label>${localize("KOKOS_TRAVELLER_BANK.Recurring.paymentsMade")}
          <input type="number" name="paymentsMade" min="0" step="1" value="${escapeHtml(values.paymentsMade)}">
        </label>
        <label class="cc-check">
          <input type="checkbox" name="enabled"${enabled}>
          ${localize("KOKOS_TRAVELLER_BANK.Recurring.enabled")}
        </label>
      </div>
      <p class="cc-hint">${localize("KOKOS_TRAVELLER_BANK.Recurring.paymentsHint")}</p>
    </div>`,
    buttons: [
      { action: "cancel", label: "KOKOS_TRAVELLER_BANK.Account.cancel" },
      { action: "delete", label: "KOKOS_TRAVELLER_BANK.Recurring.delete", callback: () => ({ intent: "delete" }) },
      {
        action: "reset",
        label: "KOKOS_TRAVELLER_BANK.Recurring.reset",
        callback: (_event, button) => ({ intent: "reset", data: formValues(button.form) })
      },
      {
        action: "save",
        label: "KOKOS_TRAVELLER_BANK.Recurring.save",
        default: true,
        callback: (_event, button) => ({ intent: "save", data: formValues(button.form) })
      }
    ],
    rejectClose: false
  });
}

async function onSaveRecurring(_event, target) {
  await run(() => call("updateRecurring", readForm(target)));
}

async function onDeleteRecurring(_event, target) {
  const data = readForm(target);
  const confirmed = await DialogV2.confirm({
    window: { title: game.i18n.localize("KOKOS_TRAVELLER_BANK.Recurring.deleteTitle") },
    content: `<p>${game.i18n.localize("KOKOS_TRAVELLER_BANK.Recurring.deleteBody")}</p>`
  });
  if (!confirmed) return;
  await run(() => call("deleteRecurring", data));
}

async function onResetRecurring(_event, target) {
  const data = readForm(target);
  data.resetSchedule = true;
  await run(() => call("updateRecurring", data));
}

async function onOpenShipOperating() {
  let draft = {
    sourceAccountId: "",
    shipActorId: "",
    shipCost: "",
    percentPaidOff: "",
    prepaidCredits: "",
    staterooms: "",
    crew: ""
  };
  while (true) {
    const accounts = readState().accounts
      .slice()
      .sort((left, right) => left.name.localeCompare(right.name));
    const ships = listOwnedShips(game.user);
    if (!ships.length) {
      ui.notifications.warn(game.i18n.localize("KOKOS_TRAVELLER_BANK.Operating.noShips"));
      return;
    }
    const result = await shipOperatingDialog(accounts, ships, draft);
    if (!result || result === "cancel") return;
    let data = result.data;
    try {
      if (data.sourceAccountId === CREATE_SHIP_ACCOUNT) {
        const created = await call("createShipAccount", { actorId: data.shipActorId });
        data = { ...data, sourceAccountId: created.account.id };
      }
      const saved = await call("createShipOperatingCosts", data);
      const summary = (saved.lines ?? [])
        .map((line) => `${line.description} ${formatMoney(line.amount)}`)
        .join(", ");
      ui.notifications.info(game.i18n.format("KOKOS_TRAVELLER_BANK.Operating.saved", {
        account: saved.accountName,
        summary: summary || game.i18n.localize("KOKOS_TRAVELLER_BANK.Operating.none")
      }));
      const count = saved.transactions?.length ?? 0;
      if (count) {
        ui.notifications.info(game.i18n.format("KOKOS_TRAVELLER_BANK.Notify.recurringPosted", { count }));
      }
      return;
    } catch (error) {
      ui.notifications.error(error.message || String(error));
      draft = data;
    }
  }
}

/**
 * @param {{ id: string, name: string }[]} accounts
 * @param {{ id: string, name: string }[]} ships
 * @param {Record<string, string>} draft
 */
function shipOperatingDialog(accounts, ships, draft) {
  const chosen = ships.find((ship) => ship.id === draft.shipActorId) ?? ships[0];
  const accountByShip = new Map(
    accounts.filter((account) => account.kind === "ship" && account.actorId).map((account) => [account.actorId, account.id])
  );
  const selectedAccountId = operatingAccountChoice(accounts, chosen.id, draft.sourceAccountId);
  const shipOptions = ships.map((ship) => {
    const defaults = shipOperatingDefaults(findActor(ship.id));
    const selected = ship.id === chosen.id ? " selected" : "";
    const linked = accountByShip.get(ship.id);
    const accountAttr = linked ? ` data-account-id="${escapeHtml(linked)}"` : "";
    return `<option value="${escapeHtml(ship.id)}" data-ship-cost="${defaults.shipCost}" data-staterooms="${defaults.staterooms}"${accountAttr}${selected}>${escapeHtml(ship.name)}</option>`;
  }).join("");
  const accountOptions = accounts.map((account) => {
    const selected = account.id === selectedAccountId ? " selected" : "";
    return `<option value="${escapeHtml(account.id)}"${selected}>${escapeHtml(account.name)}</option>`;
  }).join("");
  const createOption = selectedAccountId === CREATE_SHIP_ACCOUNT
    ? `<option value="${CREATE_SHIP_ACCOUNT}" selected>${escapeHtml(createShipAccountLabel(chosen.name))}</option>`
    : "";
  const chosenDefaults = shipOperatingDefaults(findActor(chosen.id));
  const shipCost = filled(draft.shipCost, chosenDefaults.shipCost);
  const percentPaidOff = filled(draft.percentPaidOff, 0);
  const prepaidCredits = filled(draft.prepaidCredits, 0);
  const staterooms = filled(draft.staterooms, chosenDefaults.staterooms);
  const lines = SHIP_OPERATING_KEYS.map((key) => {
    return `<li data-line="${key}">${escapeHtml(localize(`KOKOS_TRAVELLER_BANK.Operating.${key}`))}: —</li>`;
  }).join("");
  const onRender = (_app, element) => {
    const root = element instanceof Element ? element : element?.[0];
    const box = root?.querySelector("[data-operating]");
    if (!box || box.dataset.bound) return;
    box.dataset.bound = "1";
    const form = box.closest("form") ?? root;
    const refresh = () => {
      const amounts = previewShipOperatingAmounts(formValues(form));
      for (const key of SHIP_OPERATING_KEYS) {
        const line = box.querySelector(`[data-line="${key}"]`);
        if (!line) continue;
        const amount = amounts[key];
        const label = localize(`KOKOS_TRAVELLER_BANK.Operating.${key}`);
        line.textContent = amount === null ? `${label}: —` : `${label}: ${formatMoney(amount)}`;
      }
    };
    form.addEventListener("input", refresh);
    form.addEventListener("change", refresh);
    form.querySelector("[name=shipActorId]")?.addEventListener("change", () => {
      const option = form.querySelector("[name=shipActorId]")?.selectedOptions?.[0];
      const cost = form.querySelector("[name=shipCost]");
      const rooms = form.querySelector("[name=staterooms]");
      if (cost && option?.dataset.shipCost != null) cost.value = option.dataset.shipCost;
      if (rooms && option?.dataset.staterooms != null) rooms.value = option.dataset.staterooms;
      syncOperatingAccount(form.querySelector("[name=sourceAccountId]"), option);
      refresh();
    });
    refresh();
  };
  const hookId = Hooks.on("renderDialogV2", onRender);
  return DialogV2.wait({
    window: { title: game.i18n.localize("KOKOS_TRAVELLER_BANK.Operating.title") },
    classes: ["kokos-traveller-bank"],
    position: { width: 480 },
    content: `<div class="cc-dialog-fields" data-operating>
      <label>${localize("KOKOS_TRAVELLER_BANK.Operating.ship")}
        <select name="shipActorId">${shipOptions}</select>
      </label>
      <label>${localize("KOKOS_TRAVELLER_BANK.Recurring.account")}
        <select name="sourceAccountId">${createOption}${accountOptions}</select>
      </label>
      <label>${localize("KOKOS_TRAVELLER_BANK.Operating.shipCost")}
        <input type="number" name="shipCost" min="0" step="0.01" required value="${escapeHtml(shipCost)}">
      </label>
      <label>${localize("KOKOS_TRAVELLER_BANK.Operating.percentPaidOff")}
        <input type="number" name="percentPaidOff" min="0" max="100" step="1" required value="${escapeHtml(percentPaidOff)}">
      </label>
      <label>${localize("KOKOS_TRAVELLER_BANK.Operating.prepaidCredits")}
        <input type="number" name="prepaidCredits" min="0" step="1" required value="${escapeHtml(prepaidCredits)}">
      </label>
      <label>${localize("KOKOS_TRAVELLER_BANK.Operating.staterooms")}
        <input type="number" name="staterooms" min="0" step="1" required value="${escapeHtml(staterooms)}">
      </label>
      <label>${localize("KOKOS_TRAVELLER_BANK.Operating.crew")}
        <input type="number" name="crew" min="0" step="1" required value="${escapeHtml(draft.crew)}">
      </label>
      <ul>${lines}</ul>
      <p class="cc-hint">${localize("KOKOS_TRAVELLER_BANK.Operating.hint")}</p>
    </div>`,
    buttons: [
      { action: "cancel", label: "KOKOS_TRAVELLER_BANK.Account.cancel" },
      {
        action: "create",
        label: "KOKOS_TRAVELLER_BANK.Operating.create",
        default: true,
        callback: (_event, button) => ({ intent: "create", data: formValues(button.form) })
      }
    ],
    rejectClose: false
  }).finally(() => Hooks.off("renderDialogV2", hookId));
}

async function onProcessRecurring() {
  await run(async () => {
    const result = await call("processRecurring", {});
    const count = result.transactions?.length ?? 0;
    ui.notifications.info(count
      ? game.i18n.format("KOKOS_TRAVELLER_BANK.Notify.recurringPosted", { count })
      : game.i18n.localize("KOKOS_TRAVELLER_BANK.Notify.nothingDue"));
  });
}

/**
 * @param {() => Promise<unknown>} work
 */
async function run(work) {
  try {
    await work();
  } catch (error) {
    ui.notifications.error(error.message || String(error));
  }
}

/**
 * @param {HTMLElement} target
 * @returns {Record<string, string | boolean>}
 */
function readForm(target) {
  const form = target.closest("[data-form]");
  const data = {};
  if (!form) return data;
  for (const field of form.querySelectorAll("[name]")) {
    if (field instanceof HTMLInputElement && field.type === "checkbox") data[field.name] = field.checked;
    else data[field.name] = field.value;
  }
  return data;
}

/**
 * @param {ChronicleState} state
 * @param {string} accountId
 * @returns {string}
 */
function accountName(state, accountId) {
  if (isActorPartyId(accountId)) {
    const actor = game.actors?.get?.(actorIdFromParty(accountId));
    return actor?.name ?? "Traveller";
  }
  const account = state.accounts.find((entry) => entry.id === accountId);
  if (!account) return accountId;
  return presentAccount(account, game.user)?.name || account.name;
}

/**
 * @param {{ id: string, name: string, balance?: number | null, currencyName?: string }} account
 * @param {boolean} showBalance
 */
function moveOption(account, showBalance) {
  const balanceLabel = formatMoney(account.balance ?? 0);
  const label = showBalance && account.balance !== null && account.balance !== undefined
    ? `${account.name} — ${balanceLabel} ${account.currencyName ?? ""}`.trim()
    : account.name;
  return { id: account.id, label };
}

/**
 * @param {ChronicleState} state
 * @param {string} accountId
 * @returns {string}
 */
function accountCurrency(state, accountId) {
  if (isActorPartyId(accountId)) return "Credits";
  return state.accounts.find((account) => account.id === accountId)?.currencyName ?? "";
}

/**
 * @param {LedgerEntry} entry
 * @param {Account[]} visibleAccounts
 * @param {{ isGM?: boolean }} user
 * @returns {boolean}
 */
function visibleLedgerEntry(entry, visibleAccounts, user) {
  if (isActorPartyId(entry.targetAccountId)) return canSeeActorParty(user, entry.targetAccountId);
  return visibleAccounts.some((account) => account.id === entry.targetAccountId);
}

/**
 * Ledger When and Next due labels. The Year month name is always omitted.
 * Hours, minutes, and seconds are omitted when Hide time of day is enabled.
 * @param {string} label
 * @returns {string}
 */
function presentDate(label) {
  const text = stripYearPrefix(label);
  return game.settings.get(MODULE_ID, "hideTime") ? stripClock(text) : text;
}

/**
 * @param {ChronicleState} state
 * @param {RecurringCost} cost
 */
function describeCost(state, cost) {
  const amount = liveRecurringAmount(state, cost);
  const sign = amount < 0 ? "−" : "+";
  let nextLabel = "—";
  if (calendarModuleActive() && Number.isFinite(cost.anchorTimestamp)) {
    try {
      const next = cost.lastTriggeredTimestamp == null
        ? cost.anchorTimestamp
        : nextOccurrence(cost.lastTriggeredTimestamp, cost).timestamp;
      nextLabel = presentDate(formatDueTimestamp(next));
    } catch (error) {
      nextLabel = error.message;
    }
  }
  const intervalName = game.i18n.localize(`KOKOS_TRAVELLER_BANK.Recurring.${cost.intervalType}`);
  const totalPayments = Number(cost.totalPayments) || 0;
  const paymentsMade = Number(cost.paymentsMade) || 0;
  return {
    ...cost,
    amount,
    amountLabel: amount === 0 ? formatMoney(0) : `${sign}${formatMoney(Math.abs(amount))}`,
    intervalLabel: `${cost.intervalValue} ${intervalName}`,
    accountName: accountName(state, cost.sourceAccountId),
    direction: amount < 0 ? "expense" : "income",
    dueDay: cost.anchorDay + 1,
    totalPayments,
    totalPaymentsLabel: totalPayments > 0
      ? String(totalPayments)
      : game.i18n.localize("KOKOS_TRAVELLER_BANK.Recurring.indefinite"),
    paymentsMade,
    enabled: cost.enabled !== false,
    managed: Boolean(cost.actorField),
    nextLabel,
    lastLabel: cost.lastTriggeredDate || "—"
  };
}

/**
 * @param {ChronicleState} state
 * @param {RecurringCost} cost
 * @returns {number}
 */
function liveRecurringAmount(state, cost) {
  if (!cost.actorField) return cost.amount;
  const account = state.accounts.find((entry) => entry.id === cost.sourceAccountId);
  if (!account) return cost.amount;
  return signedFinanceAmount(readTravellerFinance(account.actorId).finance, cost.actorField);
}

Hooks.on(HOOK_REFRESH, () => LedgerApp.refresh());
Hooks.on("updateActor", (actor) => {
  if (actor?.type === TRAVELLER_ACTOR_TYPE || isShipActor(actor)) {
    LedgerApp.refresh();
  }
});
