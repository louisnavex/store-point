# Supplier procurement

Procurement connects suppliers, purchase orders, inventory receiving, payables,
and the finance ledger. The workflow is store-scoped and works offline using
SQLite as the source of truth; successful writes are queued through the Mongo
outbox.

## Workflow

1. Add a supplier in **Suppliers**.
2. Create a purchase order with stock-tracked products and agreed unit costs.
   Orders can be placed immediately or saved as drafts.
3. Receive all or part of an ordered purchase. Each receipt records received
   quantities and increases product stock in the same database transaction.
   Product cost is updated using a weighted average, and an inventory audit
   entry is written for each received product.
4. Received value becomes a supplier payable. Once the order is fully received,
   a manager can pay it from an active finance account. Payment posts an
   immutable `supplier_payment` expense and clears the payable.

The receiving form can also pay a fully received order in the same operation.
Partial supplier payments are not supported. A draft or ordered purchase can
be cancelled only before any receipt has been recorded.

## Records and invariants

- Supplier and purchase-order numbers are unique within a store.
- Order products, suppliers, accounts, and receiving lines must belong to the
  active store.
- Product stock changes only on receipt, never when an order is created or
  placed.
- A receipt cannot exceed the remaining quantity on an order line. Duplicate
  lines in one receipt are rejected.
- Receipt records and receipt lines are append-only. Corrections should be
  made through a future explicit adjustment workflow rather than rewriting
  receipt history.
- Payables equal the received value of non-cancelled, unpaid orders.
- Supplier payments are linked to their source purchase order and finance
  transaction. The payment status and ledger entry are committed atomically.

The SQLite tables and append-only receipt triggers are introduced by migration
`0015_procurement` in `src/lib/db/schema.ts`.

## Permissions

| Permission | Root admin | Manager | Inventory | Sales agent | Viewer |
|---|:---:|:---:|:---:|:---:|:---:|
| `procurement:read` | Yes | Yes | Yes | — | — |
| `procurement:manage` (suppliers and orders) | Yes | Yes | Yes | — | — |
| `procurement:receive` (also requires `stock:adjust`) | Yes | Yes | Yes | — | — |
| `procurement:pay` (also requires `finance:transaction-write`) | Yes | Yes | — | — | — |

Pages and server actions check permissions, and repository writes re-check
active database membership and permissions inside the write transaction.

## Sync and testing

Supplier, order, order-line, receipt, receipt-line, product, inventory-audit,
finance, and audit changes use the shared Mongo outbox. The SQLite write and
its outbox entries are committed together; sync can resume when MongoDB becomes
reachable.

Run the focused end-to-end repository test and type checks:

```bash
npm run test:procurement
npm run test:finance
npm run typecheck
npm run typecheck:scripts
```

The procurement test covers permissions, tenant isolation, weighted-average
stock cost, partial and full receipt, payment on receipt, separate supplier
payment, payable summaries, immutable receipt history, cancellation, reorder
suggestions, and sync collection registration.
