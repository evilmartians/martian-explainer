# Explain on high level

Orders get a lifecycle. Until now an order was just a row with a total; this change adds a `status` column (`pending`, `paid`, `cancelled`), lets the API filter orders by status, and lets a customer cancel an order that is still pending from the orders table in the UI.

The cancel path is deliberately minimal: it flips the status in the database and does not talk to payments yet. That is the main thing to decide on in review.

---

Start with the data: a migration adds the column with a default of `pending`, so every existing order becomes a pending one without a backfill, and an index on the column because the list endpoint now filters by it.

@diff db/migrations/20240501_add_order_status.sql

The `Order` type grows a `status` field and `listOrders` accepts an optional status filter. The query is now assembled from a `where` array instead of a fixed string; with one optional condition that is still readable, but it is the kind of code that grows badly.

@diff src/api/orders.ts:3-21

`cancelOrder` is new. It only updates rows that are still `pending`, which makes it idempotent and safe against double clicks, and it has a TODO about the payments service that is discussed in the "non-beautiful" aspect.

@diff src/api/orders.ts:23-26

Finally the orders table shows the status and a Cancel button on pending rows. The row now needs an `onChange` callback from its parent to reload the list after a cancel.

@diff src/ui/OrderRow.tsx

A leftover stylesheet that nothing imported anymore was removed along the way.
