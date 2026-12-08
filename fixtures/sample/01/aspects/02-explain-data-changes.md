# Explain data changes

| Field | Was | Now | Existing data |
|---|---|---|---|
| `orders.status` | absent | text, not null, default `'pending'`, indexed | every order becomes `pending`, also the ones already paid |
| `status` in the `listOrders` payload | absent | always present | nothing stored |

No backfill is needed for the migration to run, but orders that were paid in reality show up as `pending` until something sets their status.

---

The migration is a single additive step, safe to run on a live table of moderate size (adding a column with a constant default is a metadata change in Postgres 11+; the index build still takes a lock proportional to table size).

@diff db/migrations/20240501_add_order_status.sql

The column is free text at the database level. The allowed values exist only in the TypeScript union `OrderStatus`; nothing stops another writer from inserting `"shipped"`. The reader side tolerates a missing value by defaulting to `pending` in `toOrder`, which is harmless now but hides bad data.

@diff src/api/orders.ts:28-30

The API payload of `listOrders` gains the `status` field. Clients that construct `Order` objects themselves will fail to type-check until they add it.
