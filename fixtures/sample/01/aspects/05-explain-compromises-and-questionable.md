# Explain compromises and questionable decisions

- [`listOrders` builds SQL from string pieces](#listorders-builds-sql-from-string-pieces): values are still bound, but the `$2` placeholder is hardcoded, so the next optional filter has to know its number and the query starts needing a counter.
- [Cancel skips the payments service](#cancel-skips-the-payments-service): cancelling only flips a column, so a paid order is never refunded, and the user gets no feedback when nothing happens.
- [Dead `?? "pending"` fallback in `toOrder`](#dead-pending-fallback-in-toorder): after the migration the column cannot be null, so the fallback never runs and suggests to the next reader that null statuses still exist.

---

## `listOrders` builds SQL from string pieces

Parameters are still bound, so there is no injection risk. The problem is the hardcoded `$2`: the next optional condition has to know it is `$3`, and the one after has to know both. Two more filters and someone writes a counter, or gets a number wrong and the query fails only for that filter combination.

@diff src/api/orders.ts:13-19

## Cancel skips the payments service

The cancel path does not refund or notify anybody; it changes a column. The TODO is honest about it, but a user who clicks Cancel on a paid order gets nothing (the `status = 'pending'` guard makes the update a no-op) and no feedback either: the endpoint returns success either way.

@diff src/api/orders.ts:23-26

## Dead `?? "pending"` fallback in `toOrder`

The fallback papers over rows with a null status. After the migration there cannot be any (the column is `not null`), so it is dead code. It costs nothing at runtime, but it tells the next reader that null statuses are possible, and they will keep handling a case that does not exist.

@diff src/api/orders.ts:28-30
