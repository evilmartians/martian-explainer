# Explain compromises and questionable decisions

Three things: the SQL in `listOrders` is now built from string pieces, `cancelOrder` skips the payments service and leaves a TODO, and the status enum exists only in TypeScript with the database accepting any text. None of them is wrong for today; all three are the kind of debt that is cheap now and expensive later.

---

The query builder in miniature. Parameters are still bound (no injection risk), but the `$2` placeholder is hardcoded, so the next optional condition has to know it is `$3`, and the code starts to need a counter.

@diff src/api/orders.ts:13-19

The cancel path does not refund or notify anybody; it changes a column. The TODO is honest about it, but a user who clicks Cancel on a paid order gets nothing (the `status = 'pending'` guard makes the update a no-op) and no feedback either.

@diff src/api/orders.ts:23-26

The `?? "pending"` fallback in `toOrder` papers over rows with a null status. After the migration there cannot be any (the column is `not null`), so the fallback is dead code that will confuse the next reader.

@diff src/api/orders.ts:28-30
