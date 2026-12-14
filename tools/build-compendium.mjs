/**
 * Write the journal source files and pack them for Foundry v14.
 * Installs @foundryvtt/foundryvtt-cli into this repo when it is not already there.
 */
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourceDir = path.join(root, "packs/src/documentation");
const outIndex = process.argv.indexOf("--out");
const packDir = outIndex >= 0 && process.argv[outIndex + 1]
  ? path.resolve(process.argv[outIndex + 1])
  : path.join(root, "packs/documentation");
const stamped = 1764028800000;
const sourcesOnly = process.argv.includes("--sources-only");

const introMacros = `const bank = game.kokosTravellerBank;

await bank.deposit("acct_party_fund", "Cargo run payout", 5000);
await bank.withdraw("acct_party_fund", "Berthing fee", 1200);
await bank.transfer("acct_party_fund", "acct_person_a", "Captain's cut", 300);`;

const setupMacros = `await bank.createAccount({
  id: "acct_party_fund",
  name: "Ship Operating Account",
  balance: 50000,
  currencyName: "Credits",
  access: "view"
});

await bank.createRecurringCost({
  description: "Ship Mortgage",
  amount: 313333,
  direction: "expense",
  intervalValue: 1,
  intervalType: "month",
  dueDay: 28,
  sourceAccountId: "acct_party_fund"
});`;

const hookSample = `Hooks.on("kokosTravellerBankTransaction", (transaction) => {
  if (transaction.type === "withdraw" && transaction.amount > 100000) {
    ChatMessage.create({ content: \`Large transaction detected: \${transaction.description}\` });
  }
});`;

const apiMoveFundsSample = `const bank = game.modules.get("kokos-traveller-bank")?.api;

// Deposit or withdraw (accepts accountId or sourceAccountId)
await bank.moveFunds({
  direction: "withdraw", // "deposit" | "withdraw" | "transfer"
  accountId: "acct_party_fund",
  description: "Fuel purchase",
  amount: 500,
  rejectOverdraft: true // optional; always enforced for non-GMs
});

// Transfer between two accounts with the same currency
await bank.moveFunds({
  direction: "transfer",
  sourceAccountId: "acct_party_fund", // or accountId
  targetAccountId: "sacct_beowulf",
  description: "Cargo bay float",
  amount: 1000
});`;

const apiCreateRecurringSample = `const { cost, transactions } = await bank.createRecurringCost({
  sourceAccountId: "acct_party_fund", // or accountId
  description: "Beowulf — Mortgage",
  direction: "expense", // "expense" | "income"
  amount: 50000,
  intervalValue: 1, // optional, defaults to 1
  intervalType: "month", // "day" | "week" | "month" | "year"
  dueDay: 28, // 1–28 for monthly schedules
  totalPayments: 480, // optional, 0 = indefinite
  paymentsMade: 0, // optional, defaults to 0
  chargeNow: false,
  enabled: true
});`;

const apiFindRecurringSample = `// Search visible recurring costs by account and/or description
const matches = bank.findRecurringCosts({
  account: "Operating Fund", // account id, linked actorId, or account name
  description: "Mortgage", // case-insensitive substring, RegExp, or exact with exact: true
  exact: false,
  enabled: true // optional boolean
});

// Read one recurring cost by id (returns cloned RecurringCost or null)
const cost = bank.getRecurringCost(matches[0]?.id);

// List all accounts visible to the current user (with live cash on player and ship accounts)
const accounts = bank.getAccounts();`;

const apiUpdateRecurringSample = `const updated = await bank.updateRecurringCost({
  costId: cost.id, // or id
  description: "Beowulf — Refinanced Mortgage",
  amount: 45000,
  direction: "expense",
  paymentsMade: 12,
  totalPayments: 480,
  enabled: true
});`;

const introduction = journal({
  id: "KtBankIntro00001",
  name: "Introduction",
  sort: 0,
  pages: [
    page({
      journalId: "KtBankIntro00001",
      id: "KtBankIntroPage01",
      name: "Introduction",
      sort: 0,
      html: `
        <p>Koko's Traveller Bank is the ledger for a Traveller campaign. It keeps accounts, a history of every credit that moves, and bills that come due on the Imperial calendar.</p>
        <p>Enable <strong>Simple Calendar Reborn</strong> and set its calendar to the <strong>Traveller: Imperial Calendar</strong> preset. Holiday is day 001. Days 002 through 365 are the year the bank bills against. Charges are refused while any other calendar is active.</p>
        <h2>Open the ledger</h2>
        <ul>
          <li>The coin button on the Traveller controls at the bottom of the left toolbar.</li>
          <li>Configure Settings, then Module Settings, then Koko's Traveller Bank, then Open ledger.</li>
          <li>Ctrl+Shift+L.</li>
        </ul>
        <p>One client keeps the books: the primary GM chosen by Simple Calendar Reborn. Other clients send their requests to that GM, who checks access and funds before writing. Players can move money only when the account and the world setting both allow it.</p>
        <p>Open <strong>Documentation</strong> in this compendium for accounts, Imperial billing, macros, and hooks.</p>
      `
    })
  ]
});

const documentation = journal({
  id: "KtBankDocs000001",
  name: "Documentation",
  sort: 100000,
  pages: [
    page({
      journalId: "KtBankDocs000001",
      id: "KtBankDocsAcct01",
      name: "Accounts",
      sort: 0,
      html: `
        <p>Each account has a name, a balance, a currency name, and an access level.</p>
        <ul>
          <li><strong>GM only.</strong> Players do not see the account or its lines.</li>
          <li><strong>Players can view.</strong> The default. Players see the balance and the ledger lines.</li>
          <li><strong>Players can transact.</strong> Players may deposit, withdraw, and transfer when the world setting Players can transact is also on.</li>
        </ul>
        <p>A player withdrawal that would take the balance below zero is rejected. A GM can post that withdrawal. Recurring bills can drive a balance negative, because the charge is due either way.</p>
        <p>GMs can always post. Setting a balance writes a ledger line for the difference and leaves the earlier lines in place. Deleting an account that still has a balance writes a closing line first. An account that still has recurring costs stays until those costs are removed.</p>
        <p>A transfer uses two different accounts that share a currency. The ledger records a withdrawal on the source and a deposit on the destination.</p>
      `
    }),
    page({
      journalId: "KtBankDocs000001",
      id: "KtBankDocsBill01",
      name: "Recurring costs",
      sort: 100000,
      html: `
        <p>The bank listens for <code>simple-calendar-date-time-change</code>. When the clock moves forward, the primary GM posts every missed due date. Rewinding the clock leaves the ledger as it stands. The first time that GM is elected after the world loads, anything already due is posted.</p>
        <p>The Imperial year is 365 numbered days, with no leap day.</p>
        <ul>
          <li><strong>001</strong> is Holiday. It sits outside the week and outside the billing periods.</li>
          <li><strong>002–365</strong> are thirteen periods of 28 days. The weekdays are Wonday, Tuday, Thirday, Forday, Fiday, Sixday, and Senday. The next year starts on Wonday again.</li>
        </ul>
        <h2>Intervals</h2>
        <ul>
          <li><strong>Month.</strong> Midnight on a chosen day of each 28-day period. Due day 28 falls on imperial days 029, 057, 085, and so on through 365. The next year begins again at 029. Holiday is never a monthly due date.</li>
          <li><strong>Week.</strong> Seven weekdays. Holiday is skipped, so a week that crosses the new year stays on the same weekday. Senday of day 365 plus one week is Senday of day 008 in the next year.</li>
          <li><strong>Day.</strong> That many numbered days. Holiday counts, so 365 days later is the same numbered day next year.</li>
        </ul>
        <p>The interval length is a whole number from 1 to 10000. A new monthly cost waits for the next future midnight of its due day. Creating it on that midnight waits a full interval, unless <strong>Also charge the current date now</strong> is checked. That option posts one line immediately. Later monthly lines still use the due day.</p>
        <p><strong>Restart schedule</strong> rebuilds the next due date from the current Imperial date. A jump of many years posts each missed charge, up to 5000 per cost. If more remain, use <strong>Post due charges</strong> again.</p>
        <h2>World settings</h2>
        <ul>
          <li><strong>Players can transact.</strong> Off by default.</li>
          <li><strong>Recurring charge messages.</strong> Public chat, a GM whisper, or no message. More than 12 lines are summarized.</li>
          <li><strong>Ledger length.</strong> Oldest lines are dropped after this many transactions. The default is 500, and the range is 50 to 5000.</li>
        </ul>
      `
    }),
    page({
      journalId: "KtBankDocs000001",
      id: "KtBankDocsMacro1",
      name: "Macros",
      sort: 200000,
      html: `
        <p>Scripts use <code>game.kokosTravellerBank</code>. The same object is <code>game.modules.get("kokos-traveller-bank").api</code>.</p>
        ${code(introMacros)}
        <p><code>withdraw</code> takes a positive amount. The ledger entry stores <code>type: "withdraw"</code> and that positive amount, along with <code>postTransactionBalance</code>, <code>targetAccountId</code>, <code>dateDisplay</code>, and <code>timestamp</code>. <code>timestamp</code> is the Simple Calendar Reborn time in seconds, and <code>dateDisplay</code> is that calendar's formatted date.</p>
        <p>Player macros call the same functions. The primary GM checks access and funds before writing. <code>createAccount</code>, <code>updateAccount</code>, <code>deleteAccount</code>, <code>createRecurringCost</code>, <code>updateRecurringCost</code>, and <code>deleteRecurringCost</code> are rejected unless the sender is a GM. Foundry's socket user id is the sender. A user id placed in the payload is ignored.</p>
        ${code(setupMacros)}
        <p>Pass a positive <code>amount</code> and a <code>direction</code> of <code>expense</code> or <code>income</code>. The stored recurring amount is negative for an expense and positive for income. The ledger amount stays the positive magnitude, with a type of <code>deposit</code> or <code>withdraw</code>.</p>
        <p><code>getAccount(id)</code> returns the account, or null. <code>getData()</code> returns a copy of <code>{ meta, accounts, ledger, recurringCosts }</code>. <code>processRecurringCosts()</code> posts every cost that is already due. <code>open()</code> opens the ledger.</p>
        <p>See <strong>Module API</strong> for cross-module calls (<code>moveFunds</code>, <code>createRecurringCost</code>, <code>findRecurringCosts</code>, <code>getRecurringCost</code>, and <code>updateRecurringCost</code>).</p>
      `
    }),
    page({
      journalId: "KtBankDocs000001",
      id: "KtBankDocsApi001",
      name: "Module API",
      sort: 250000,
      html: `
        <p>Other Foundry modules can integrate with Koko's Traveller Bank through <code>game.modules.get("kokos-traveller-bank")?.api</code> (also exposed as <code>game.kokosTravellerBank</code>). Player calls are automatically forwarded over the module socket to the primary GM for validation and persistence.</p>
        <h2>Move funds</h2>
        <p><code>moveFunds(data)</code> handles deposits, withdrawals, and transfers in a single call and returns <code>Promise&lt;LedgerEntry[]&gt;</code> (one entry for deposit or withdraw, two entries <code>[withdrawal, deposit]</code> for transfer).</p>
        ${code(apiMoveFundsSample)}
        <ul>
          <li><strong>direction:</strong> <code>"deposit"</code>, <code>"withdraw"</code>, or <code>"transfer"</code>.</li>
          <li><strong>accountId / sourceAccountId:</strong> Account id for deposit/withdraw or the transfer source.</li>
          <li><strong>targetAccountId:</strong> Destination account id (required for transfers; must share currency with the source).</li>
          <li><strong>description:</strong> Non-empty ledger description (up to 200 characters).</li>
          <li><strong>amount:</strong> Positive number.</li>
          <li><strong>rejectOverdraft:</strong> Optional boolean. Overdraft is always rejected for non-GM users; passing <code>true</code> enforces it for GMs as well.</li>
        </ul>
        <h2>Create a recurring cost</h2>
        <p><code>createRecurringCost(data)</code> creates a recurring charge and returns <code>Promise&lt;{ cost, transactions }&gt;</code>. Only a GM can create recurring costs.</p>
        ${code(apiCreateRecurringSample)}
        <ul>
          <li><strong>sourceAccountId / accountId:</strong> Account to debit or credit.</li>
          <li><strong>description:</strong> Description shown on the recurring list and written to each ledger entry (up to 200 characters).</li>
          <li><strong>direction:</strong> <code>"expense"</code> (default) or <code>"income"</code>.</li>
          <li><strong>amount:</strong> Positive magnitude. Stored negative for expenses and positive for income.</li>
          <li><strong>intervalValue:</strong> Whole number from 1 to 10000 (defaults to <code>1</code>).</li>
          <li><strong>intervalType:</strong> <code>"day"</code>, <code>"week"</code>, <code>"month"</code>, or <code>"year"</code>.</li>
          <li><strong>dueDay:</strong> Day <code>1</code>–<code>28</code> of each four-week Imperial period (optional for monthly schedules).</li>
          <li><strong>totalPayments:</strong> Whole number <code>&gt;= 0</code> (defaults to <code>0</code>, meaning indefinite). Once <code>paymentsMade</code> reaches <code>totalPayments</code>, the recurring cost is automatically removed.</li>
          <li><strong>paymentsMade:</strong> Whole number <code>&gt;= 0</code> (defaults to <code>0</code>; must be less than <code>totalPayments</code> when <code>totalPayments &gt; 0</code>).</li>
          <li><strong>chargeNow / enabled:</strong> Optional booleans (defaults: <code>chargeNow: false</code>, <code>enabled: true</code>).</li>
        </ul>
        <h2>Look up and read recurring costs</h2>
        <p><code>findRecurringCosts(query)</code>, <code>getRecurringCost(costId)</code>, and <code>getAccounts()</code> are synchronous reads filtered by the current user's account visibility.</p>
        ${code(apiFindRecurringSample)}
        <ul>
          <li><strong>account:</strong> Flexible account filter matching an account id, linked actor id, or account name (case-insensitive).</li>
          <li><strong>accountId / sourceAccountId:</strong> Match an exact account id.</li>
          <li><strong>actorId:</strong> Match a player or ship account by its linked Foundry actor id.</li>
          <li><strong>description:</strong> String (case-insensitive substring by default, or exact match with <code>exact: true</code>) or <code>RegExp</code>.</li>
          <li><strong>enabled:</strong> Optional boolean to return only enabled or only disabled recurring costs.</li>
          <li><strong>Return value:</strong> Cloned <code>RecurringCost</code> objects containing <code>id</code>, <code>description</code>, <code>amount</code>, <code>intervalValue</code>, <code>intervalType</code>, <code>anchorDay</code>, <code>anchorTimestamp</code>, <code>lastTriggeredDate</code>, <code>lastTriggeredTimestamp</code>, <code>sourceAccountId</code>, <code>enabled</code>, <code>actorField</code>, <code>operatingKey</code>, <code>shipActorId</code>, <code>totalPayments</code>, and <code>paymentsMade</code>.</li>
        </ul>
        <h2>Update a recurring cost</h2>
        <p><code>updateRecurringCost(data)</code> modifies an existing non-managed recurring cost and returns <code>Promise&lt;RecurringCost&gt;</code>. Only a GM can update recurring costs.</p>
        ${code(apiUpdateRecurringSample)}
        <p>Pass <code>costId</code> (or <code>id</code>) along with any fields to change: <code>description</code>, <code>amount</code>, <code>direction</code>, <code>sourceAccountId</code> (or <code>accountId</code>), <code>intervalValue</code>, <code>intervalType</code>, <code>dueDay</code>, <code>totalPayments</code>, <code>paymentsMade</code>, <code>enabled</code>, or <code>resetSchedule: true</code>. If <code>totalPayments &gt; 0</code> and <code>paymentsMade &gt;= totalPayments</code> after the update, the recurring cost is removed automatically.</p>
      `
    }),
    page({
      journalId: "KtBankDocs000001",
      id: "KtBankDocsHook01",
      name: "Hooks",
      sort: 300000,
      html: `
        <p><code>kokosTravellerBankTransaction</code> runs after the world setting is saved. The argument is a copy of the ledger entry.</p>
        ${code(hookSample)}
        <p>Await a bank call from inside the hook only after your own function returns. The write queue is free when the hook starts.</p>
        <p><code>kokosTravellerBankRecurring</code> receives <code>{ cost, transactions }</code> for each recurring cost that posted something.</p>
        <p>The books are the hidden world setting <code>data</code> on <code>kokos-traveller-bank</code>, saved as a JSON string. Players can read a world setting. They cannot write it.</p>
      `
    })
  ]
});

fs.mkdirSync(sourceDir, { recursive: true });
for (const entry of [introduction, documentation]) {
  const filename = `${entry.name}_${entry._id}.json`;
  fs.writeFileSync(path.join(sourceDir, filename), `${JSON.stringify(entry, null, 2)}\n`);
}

if (!sourcesOnly) {
  const { compilePack } = await loadFoundryCli();
  fs.mkdirSync(packDir, { recursive: true });
  await compilePack(sourceDir, packDir, { log: true });
  fs.rmSync(path.join(packDir, "LOCK"), { force: true });
}

async function loadFoundryCli() {
  const installed = await importFoundryCli();
  if (installed) return installed;
  installFoundryCli();
  const afterInstall = await importFoundryCli();
  if (afterInstall) return afterInstall;
  throw new Error("Could not load @foundryvtt/foundryvtt-cli after npm install.");
}

/** The package name, or a file path from FOUNDRY_CLI_PATH. */
async function importFoundryCli() {
  const override = process.env.FOUNDRY_CLI_PATH;
  if (override && fs.existsSync(override)) {
    return await import(pathToFileURL(override).href);
  }
  try {
    return await import("@foundryvtt/foundryvtt-cli");
  } catch {
    return null;
  }
}

function installFoundryCli() {
  const result = spawnSync("npm", ["install"], { cwd: root, stdio: "inherit" });
  if (result.error) {
    throw new Error(`npm is not installed, so the journal pack could not be built. ${result.error.message}`);
  }
  if (result.status !== 0) {
    throw new Error("npm install failed, so the journal pack could not be built.");
  }
}

function journal({ id, name, sort, pages }) {
  return {
    _id: id,
    _key: `!journal!${id}`,
    name,
    pages,
    folder: null,
    sort,
    ownership: { default: 2 },
    flags: {},
    categories: [],
    _stats: stats()
  };
}

function page({ journalId, id, name, sort, html }) {
  return {
    _id: id,
    _key: `!journal.pages!${journalId}.${id}`,
    name,
    type: "text",
    title: { show: true, level: 1 },
    image: {},
    text: { format: 1, content: html.trim().replace(/\n {8}/g, "\n") },
    video: { controls: true, volume: 0.5 },
    src: null,
    system: {},
    sort,
    ownership: { default: -1 },
    flags: {},
    category: null,
    _stats: stats()
  };
}

function stats() {
  return {
    coreVersion: "14.0.0",
    systemId: null,
    systemVersion: null,
    createdTime: stamped,
    modifiedTime: stamped,
    lastModifiedBy: null,
    compendiumSource: null,
    duplicateSource: null,
    exportSource: null
  };
}

function code(source) {
  const escaped = source
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;");
  return `<pre><code>${escaped}</code></pre>`;
}
