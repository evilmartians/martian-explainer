# Round 01 (whole change): uncommitted changes (sample fixture: order status + cancel button)

The diff of that round is `../01/diff.patch`, its aspects are in `../01/aspects/`.

## Discussion

### Thread 01/1 · src/api/orders.ts:25

**reviewer:** Cancelling a paid order this way leaves the customer without a refund. Make sure only pending orders can be cancelled, and let the UI know when nothing was cancelled.

**agent:** The `status = 'pending'` condition already keeps paid orders out of the update, but `cancelOrder` returns nothing, so the UI cannot tell a cancelled order from one that was already paid. I would return whether a row was updated and show a message in the row when it was not.

### Thread 01/4 · text of aspect 01-explain-on-high-level

> The query is now assembled from a where array instead of a fixed string

**reviewer:** Let's not build SQL from strings here, the query builder handles optional conditions.

**agent:** It would read better with the query builder. The `where` array only joins constant fragments and every value goes through `params`, so it is not an injection risk; moving to the builder would touch every function in `orders.ts`, so I would do it as a separate change.

### Thread 01/7 · src/ui/OrderRow.tsx:14

**reviewer:** Ask for confirmation before cancelling, the button sits right next to the total.

**agent:** Agreed. I would add a confirmation before calling `cancelOrder`.

## Summaries of its aspects

### Explain on high level

Orders get a lifecycle. Until now an order was just a row with a total; this change adds a `status` column (`pending`, `paid`, `cancelled`), lets the API filter orders by status, and lets a customer cancel an order that is still pending from the orders table in the UI.

The cancel path is deliberately minimal: it flips the status in the database and does not talk to payments yet. That is the main thing to decide on in review.

### Explain data changes

One new column: `orders.status`, text, not null, default `'pending'`, plus an index on it. Existing rows become `pending` automatically; no backfill is needed, but note that orders that were already paid in reality will also show up as `pending` until something sets their status.

### Explain UI changes and how to see them

The orders table gets two new columns: the status as plain text and, for pending orders only, a Cancel button. Clicking Cancel flips the order to `cancelled` and reloads the list, so the button disappears and the status text changes.

To see it: open any customer's orders page; every existing order is `pending` after the migration, so every row has the button.

### Explain architecture and API changes

The public surface of `src/api/orders.ts` grows by one type (`OrderStatus`), one optional parameter on `listOrders`, and one new function `cancelOrder`. The UI row now imports a mutating function directly, which is the first place a presentational component calls the API without going through its parent.

### Explain compromises and questionable decisions

Three things: the SQL in `listOrders` is now built from string pieces, `cancelOrder` skips the payments service and leaves a TODO, and the status enum exists only in TypeScript with the database accepting any text. None of them is wrong for today; all three are the kind of debt that is cheap now and expensive later.

### Tell about assumptions and rules which force compromises

The string-built query follows the existing convention in this codebase of writing SQL inline with `db.query` rather than using a query builder, so adding one just for this filter would be the bigger inconsistency. The payments shortcut is forced by the payments service not exposing refunds yet; the TODO names that. The text-typed status column is a guess: it may be a deliberate choice to avoid Postgres enums, which are painful to extend, or just the quickest thing that worked.
