# Koko's Traveller Bank

Financial ledger for Foundry VTT 14. Accounts, transaction history, and recurring costs live in a world setting. Only the primary GM client writes that setting. In-game dates come from [Simple Calendar Reborn](https://foundryvtt.com/packages/foundryvtt-simple-calendar-reborn).

Install this folder as `Data/modules/kokos-traveller-bank`. The folder name has to match the module id. Enable Simple Calendar Reborn, set its calendar to the **Traveller: Imperial Calendar** preset, then enable Koko's Traveller Bank.

Open the ledger from the Traveller controls at the bottom of the left toolbar, from Module Settings, or with Ctrl+Shift+L.

The journal compendium **Koko's Traveller Bank** holds an Introduction and a Documentation journal. Players can read both from the Compendium tab.

## Accounts

Each account has a balance, a currency name, and an access level:

- **GM only** — hidden from players.
- **Players can view** — the default. Players see the balance and its ledger lines.
- **Players can transact** — players can deposit, withdraw, and transfer only when the world setting “Players can transact” is also on. A withdrawal that would go negative is rejected. Recurring costs can still drive a balance negative, because the bill is due either way.

GMs can always post. Setting a balance writes a ledger line for the difference instead of editing the number in place. Deleting an account with a balance writes a closing line first. An account that still has recurring costs cannot be deleted.

## Recurring costs

Simple Calendar Reborn emits `simple-calendar-date-time-change` whenever its clock moves. Koko's Traveller Bank reads that clock only when the active calendar is the **Traveller: Imperial Calendar** preset: Holiday plus a 364-day Year month, seven weekdays, and no leap years. The primary GM (`SimpleCalendar.api.isPrimaryGM()`) posts every missed occurrence.

The Imperial year is 365 numbered days.

- **001** is Holiday. It is not part of a week and not part of a billing period.
- **002–365** are thirteen periods of 28 days. Weekdays run Wonday, Tuday, Thirday, Forday, Fiday, Sixday, Senday, and the next year starts on Wonday again.

Intervals:

- **Month** — midnight on a chosen day of each 28-day period. Due day 28 is imperial days 029, 057, 085, and so on through 365. The next year begins again at 029.
- **Week** — seven weekdays. Holiday is skipped, so a week that crosses the new year stays on the same weekday.
- **Day** — that many numbered days, and Holiday counts.

Rewinding the clock does not refund or rebill. A jump forward catches up. The first time the primary GM is elected after a load, anything already due is posted.

“Restart schedule” rebuilds the next due date from the current Imperial date. “Also charge the current date now” posts one line immediately; later monthly lines still use the due day.

## Macros

```javascript
const credits = game.kokosTravellerBank;

await credits.deposit("acct_party_fund", "Cargo run payout", 5000);
await credits.withdraw("acct_party_fund", "Berthing fee", 1200);
await credits.transfer("acct_party_fund", "acct_person_a", "Captain's cut", 300);

const account = credits.getAccount("acct_party_fund");
credits.open();
```

`withdraw` takes a positive amount. The ledger entry is `{ type: "withdraw", amount: 1200, postTransactionBalance, targetAccountId, dateDisplay, timestamp }`. `timestamp` is the Simple Calendar Reborn timestamp in seconds, and `dateDisplay` is that calendar’s formatted date.

Player macros use the same functions. The call is sent to the primary GM, who checks access and funds before writing. GM-only setup calls (`createAccount`, `createRecurringCost`, and the rest) are rejected when the sender is not a GM. The sender is the user id Foundry attaches to the socket message, not a field in the payload.

```javascript
await credits.createAccount({
  id: "acct_party_fund",
  name: "Ship Operating Account",
  balance: 50000,
  currencyName: "Credits",
  access: "view"
});

await credits.createRecurringCost({
  description: "Ship Mortgage",
  amount: 313333,
  direction: "expense",
  intervalValue: 1,
  intervalType: "month",
  dueDay: 28,
  sourceAccountId: "acct_party_fund"
});
```

Stored recurring `amount` is negative for an expense and positive for income. Ledger `amount` is always the positive magnitude, with `type` of `deposit` or `withdraw`.

## Hooks

`kokosTravellerBankTransaction` runs after the world setting is saved. Listeners can read the entry. Await an API call from inside the hook only after your own function returns; the write queue is free by the time the hook starts.

```javascript
Hooks.on("kokosTravellerBankTransaction", (transaction) => {
  if (transaction.type === "withdraw" && transaction.amount > 100000) {
    ChatMessage.create({ content: `Large transaction detected: ${transaction.description}` });
  }
});
```

`kokosTravellerBankRecurring` receives `{ cost, transactions }` for each recurring cost that posted something.

World data is the hidden `data` world setting under `kokos-traveller-bank`, saved as a JSON string: `{ meta, accounts, ledger, recurringCosts }`. Players can read a world setting. They cannot write it.
