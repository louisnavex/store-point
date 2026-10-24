# Finance & treasury ledger

Store Point keeps a **per-store, append-only treasury ledger** so owners can answer three
questions at any time:

1. **Where is the money right now?** — cash drawer, bank, mobile-money/online POS, reserve.
2. **Where did it come from and where did it go?** — sales, refunds, expenses, owner draws,
   restocking, transfers, corrections.
3. **Is the store growing?** — cash plus inventory at cost, against month-to-date inflow and
   outflow.

The root admin also gets a **platform-wide consolidation** across every store.

---

## Core rules

| Rule | Why |
|---|---|
| Balances are derived from `finance_entries`, never stored in a mutable column. | A balance cannot silently drift from its history. |
| Every money movement is a `finance_transactions` header plus signed `finance_entries` lines. | A transfer needs two lines (out of one account, into another); every posting is auditable. |
| Transactions, entries, and reconciliations are **append-only** (SQLite triggers reject UPDATE/DELETE). | Corrections can never erase the audit trail. |
| Corrections are **reversals** that point at the original via `reversalOfId`. | The original and its correction remain visible forever. |
| Sale, refund, and purge postings run **inside the same SQLite transaction** as the sale. | A sale can never exist without its cash movement, and vice versa. |
| Automatic postings are **idempotent per source** (`sourceType` + `sourceId` + `type` unique index). | Retries and backfills cannot double-post money. |
| All reads and writes are `storeId`-scoped. | Tenant isolation is enforced in the repository, not just the UI. |

The ledger schema is migration **`0014_finance_ledger`** in `src/lib/db/schema.ts`.

---

## Accounts

Accounts live in `finance_accounts` and represent a place money is held:

| Kind | Typical use |
|---|---|
| `cash` | Cash drawer / till |
| `bank` | Business bank account |
| `mobile` | Mobile-money wallet or online POS processor |
| `card` | Card acquirer / terminal settlement |
| `savings` | Reserve set aside for restocking or emergencies |
| `other` | Anything else |

Each store is provisioned with **Cash Drawer**, **Bank Account**, and
**Mobile Money / Online POS** the first time it needs them (first checkout or first visit to
`/finance`; a user permitted to pay suppliers also provisions them when opening a purchase order).
Provisioning is idempotent.

Accounts are never hard-deleted. They are archived only when their balance is zero and no
payment method still routes to them.

### Payment routing

`finance_payment_accounts` maps each checkout method (`cash`, `mobile`, `card`, `other`) to an
account. Every sale credits the mapped account; every refund debits the account that received
the original sale. Managers can re-route methods from the Finance page.

---

## Money flows

### Automatic

| Event | Ledger effect |
|---|---|
| Checkout | Credit the account mapped to the sale's payment method for the sale total. |
| Refund | Debit the account that received the original sale for the refund total. |
| Sale purge (root only) | Reverse whatever net cash from the sale has not already been refunded. Stock is restocked by the existing purge flow. |

A fully refunded + purged sale therefore nets to **zero** across its sale, refund, and purge
postings.

### Manual

| Action | Ledger effect | Required permission |
|---|---|---|
| Expense (rent, utilities, wages, transport, tax, fees, …) | Debit the chosen account. | `finance:transaction-write` |
| Owner withdrawal / draw | Debit the chosen account as `owner_draw`. | `finance:transaction-write` |
| Restock purchase | Debit the account **and** atomically add stock, recompute weighted-average cost, and write an inventory audit row. Money-out must equal the line total. | `finance:transaction-write` + `stock:adjust` |
| Money in (capital, loan, supplier refund, other income) | Credit the chosen account. | `finance:transaction-write` |
| Transfer | Debit source and credit destination in one transaction. Total cash is unchanged. | `finance:transfer` |
| Physical reconciliation | Record expected vs counted balance and the variance. Root/admin with `finance:adjust` may post the variance as a ledger adjustment; other managers leave it as an unresolved discrepancy. | `finance:reconcile` (+ `finance:adjust` to auto-correct) |
| Reversal | Post the exact opposite of every line of a manual transaction. | `finance:adjust` |
| Opening balance | Post an `opening` transaction when creating an account. | `finance:accounts-manage` + `finance:adjust` |

Sales, refunds, and purges **cannot** be reversed manually — they are corrected through the
sales workflow so stock and money stay consistent.

---

## Reporting

`financeRepo.summary(storeId)` returns:

- every active account with its derived balance;
- **cash** = sum of account balances;
- **inventory at cost** = `Σ(costCents × stockQty)` for active, stock-tracked products;
- **total finance** = cash + inventory at cost;
- month-to-date inflow, outflow, expenses, sales, and refunds (transfers excluded);
- last ledger activity timestamp.

Expense totals and the category breakdown **net out reversals**, so reversing a rent payment
removes it from the month's expense figure while retaining both ledger rows for audit.

`financeRepo.dailySeries(storeId, days)` powers the 30-day growth chart. Transfers are excluded
from inflow/outflow bars because they only move money between accounts.

`financeRepo.platformSummary()` is root-only and rolls every store up into platform cash,
platform inventory, total platform finance, and month expenses. Per-store rows keep their own
currency; aggregate totals assume a common currency and are **not** converted, so the UI warns
when stores use more than one currency.

The Finance page also shows an expense breakdown by category for the current month.
The Finance page and each account statement can export ledger entries to CSV for a selected
date range. The export is permission-gated, scoped to the active store (and account when
requested), includes both sides of transfers, and escapes spreadsheet-formula input.

---

## RBAC

| Permission | Root | Manager | Inventory | Sales agent | Viewer |
|---|:---:|:---:|:---:|:---:|:---:|
| `finance:read` | ✓ | ✓ | — | — | — |
| `finance:accounts-manage` | ✓ | ✓ | — | — | — |
| `finance:transaction-write` | ✓ | ✓ | — | — | — |
| `finance:transfer` | ✓ | ✓ | — | — | — |
| `finance:reconcile` | ✓ | ✓ | — | — | — |
| `finance:adjust` | ✓ | — | — | — | — |
| `finance:platform-read` | ✓ | — | — | — | — |

Defence in depth: server actions re-check the authoritative database membership, and the
repository re-checks the actor's roles inside the same transaction before writing. A stale
session claim cannot grant finance access.

The navigation item and Finance pages are gated by `finance:read`; the platform panel is only
rendered for `finance:platform-read`.

---

## Historical data / backfill

Stores that sold before the finance module existed may have sales with no ledger postings.
When that is the case, the Finance page shows a banner to root users. **Post historical sales**
runs an idempotent backfill:

- every live sale (including fully/partially refunded sales) is posted if missing;
- every refund is posted against its original sale account;
- already-posted sources are skipped;
- the whole run is one SQLite transaction with an audit record.

Managers can see that history is missing but cannot run the backfill.

---

## Audit and sync

Every finance mutation records an append-only `audit_events` row, for example:

- `finance.account_create`, `finance.account_update`, `finance.account_archive`
- `finance.payment_map`
- `finance.expense`, `finance.stock_purchase`, `finance.money_in`
- `finance.transfer`, `finance.adjustment`, `finance.reversal`
- `finance.reconcile`, `finance.backfill`

Finance rows are queued through the existing Mongo outbox as `FinanceAccount`,
`FinancePaymentAccount`, `FinanceTransaction`, `FinanceEntry`, and `FinanceReconciliation`
documents. The local SQLite ledger is the source of truth; Mongo is the cloud view.

---

## Tests

Run the isolated finance smoke test:

```bash
npm run test:finance
```

It covers checkout, refund and purge netting, expenses, owner draws, money in, transfers,
restock stock/cost updates, rollback on a mismatched restock, reconciliation variance
permissions, tenant isolation, mobile payment routing, platform consolidation, append-only
triggers, audit actions, outbox collections, backfill idempotency, and RBAC rejection.

Also run:

```bash
npm run typecheck
npm run typecheck:scripts
```
