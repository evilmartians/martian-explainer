# Explain data changes

Orders get a stored status: a new column `orders.status` (text, not null, default `'pending'`, indexed), which `listOrders` now returns for every order.

Every order that already exists becomes `pending`, also the ones already paid, and stays so until something sets its status. The migration needs no backfill to run.

---

The migration is a single additive step, safe to run on a live table of moderate size (adding a column with a constant default is a metadata change in Postgres 11+; the index build still takes a lock proportional to table size).

@diff db/migrations/20240501_add_order_status.sql

The column is free text at the database level. The allowed values exist only in the TypeScript union `OrderStatus`; nothing stops another writer from inserting `"shipped"`. The reader side tolerates a missing value by defaulting to `pending` in `toOrder`, which is harmless now but hides bad data.

@diff src/api/orders.ts:28-30

The API payload of `listOrders` gains the `status` field. Clients that construct `Order` objects themselves will fail to type-check until they add it.
