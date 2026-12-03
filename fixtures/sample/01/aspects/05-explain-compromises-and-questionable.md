# Explain compromises and questionable decisions

- [The orders query is built from string pieces](#the-orders-query-is-built-from-string-pieces): The order list query is glued together with numbered placeholders written by hand, so every new optional filter has to know the numbers of the ones before it.

  Likely: filters on an order list are an ordinary next feature, and the second one added either needs a counter or breaks the query, but only for that combination of filters.

- [Cancel skips the payments service](#cancel-skips-the-payments-service): Cancelling only marks the order as cancelled, so a paid order is never refunded, and the user gets no feedback when the cancel does nothing.

  Likely: any user who cancels an order they already paid for hits it; there is no unusual input involved, only normal use of the Cancel button.

- [Leftover fallback for orders without a status](#leftover-fallback-for-orders-without-a-status): After the migration every order has a status, but the code still handles a missing one, which tells the next reader that orders without a status still exist.

  Unlikely: it changes no behavior; it only costs a moment of confusion for someone reading the code, and needs no fix unless the migration is rolled back.

---

## The orders query is built from string pieces

Parameters are still bound, so there is no injection risk. The problem is the hardcoded `$2`: the next optional condition has to know it is `$3`, and the one after has to know both. Two more filters and someone writes a counter, or gets a number wrong and the query fails only for that filter combination.

@diff src/api/orders.ts:13-19

## Cancel skips the payments service

The cancel path does not refund or notify anybody; it changes a column. The TODO is honest about it, but a user who clicks Cancel on a paid order gets nothing (the `status = 'pending'` guard makes the update a no-op) and no feedback either: the endpoint returns success either way.

@diff src/api/orders.ts:23-26

## Leftover fallback for orders without a status

The fallback papers over rows with a null status. After the migration there cannot be any (the column is `not null`), so it is dead code. It costs nothing at runtime, but it tells the next reader that null statuses are possible, and they will keep handling a case that does not exist.

@diff src/api/orders.ts:28-30
